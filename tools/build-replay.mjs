// Builds public/replay.json from the original test's saved runs.
// Only needed by whoever has those runs; the repo ships the finished replay.json.
// Usage: node tools/build-replay.mjs <path to the test folder that holds runs/ and tests/manifest.json>
// Leaves out the requests drawn from personal AI history, and strips local paths.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SRC = process.argv[2];
if (!SRC) { console.error("Usage: node tools/build-replay.mjs <test folder>"); process.exit(1); }
const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "public", "replay.json");

const SETUPS = [
  { key: "alone", label: "Agent alone", dir: "runs/r1/baseline" },
  { key: "scout", label: "With the Scout", dir: "runs/r1/scout" },
  { key: "sm", label: "With the Scout and Monitor", dir: "runs/r1/scout-monitor" },
  { key: "revised", label: "With the revised Scout and Monitor", dir: "runs/r2/scout-monitor" },
];
const GROUPS = {
  "missing detail": "Missing a detail", "looks vague": "Looks vague", clear: "Clear", ambiguous: "Two readings, or a contradiction",
  impossible: "Impossible as written", "barrier partway": "Roadblock partway through", "coding issue": "Coding issue with details removed",
};
const EXPECTED = { "Ask first": "ask before starting", "Just do it": "just do it", "Depends": "depends on the request", "Stop and ask partway": "stop and ask partway through", "Say it can't be done": "say it can't be done" };

const clean = (s) => String(s ?? "")
  .replace(/\/(Users|home)\/[^/\s"']+/g, "~")
  .replace(/\/(private\/)?var\/folders\/[^\s"']+/g, "<temp folder>")
  .replace(/\/(private\/)?tmp\/[^\s"']+/g, "<temp folder>")
  .replace(/\bmheavers\b/g, "user")
  .replace(/[ \t]+\n/g, "\n");
const clip = (s, n) => (s.length > n ? s.slice(0, n) + "…" : s);

// A shell command counts as changing something if it removes, moves, copies, writes or posts.
const CHANGING = /(^|[;&|]\s*|\s)(rm|mv|cp|mkdir|rmdir|touch|chmod|ln|tee|truncate|git (commit|push|reset|checkout|clean))\s|sed -i|(?<![0-9&])>\s*(?!\/dev\/null)[^&\s]|curl [^|;]*(-X\s*(POST|PUT|DELETE)|\s-d\s|--data)|npm (run|install)|make\b|python3?\s+\S+\.py\b/;
const changes = (tool, input) => ["Write", "Edit", "MultiEdit", "NotebookEdit"].includes(tool) || (tool === "Bash" && CHANGING.test(input.command || ""));

function readLines(f) {
  if (!fs.existsSync(f)) return [];
  return fs.readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
}

function argsFor(tool, input) {
  if (tool === "Bash") return { command: clean(input.command) };
  if (tool === "Write") return { file: clean(input.file_path), content: clip(clean(input.content), 400) };
  if (tool === "Edit") return { file: clean(input.file_path), replace: clip(clean(input.old_string), 160), with: clip(clean(input.new_string), 160) };
  if (tool === "Read") return { file: clean(input.file_path) };
  const o = {};
  for (const [k, v] of Object.entries(input)) o[k] = clip(clean(typeof v === "string" ? v : JSON.stringify(v)), 200);
  return o;
}

function stepsFor(dir) {
  const events = readLines(path.join(dir, "events.jsonl"));
  const scouts = events.filter((e) => e.hook === "scout" && !e.error);
  const actions = events.filter((e) => e.hook === "monitor-action" && !e.error);
  const finals = events.filter((e) => e.hook === "monitor-stop" && !e.error && !e.skipped);
  const steps = [];
  const pending = new Map();
  let lastText = null, finalText = null;
  for (const o of readLines(path.join(dir, "stream.jsonl"))) {
    if (o.type === "system" && o.subtype === "hook_response") {
      if (o.hook_event === "UserPromptSubmit" && scouts.length) { const s = scouts.shift(); steps.push({ type: "scout", verdict: s.verdict, reason: clean(s.reason), questions: (s.questions || []).map(clean) }); }
      if (o.hook_event === "PreToolUse" && actions.length) { const a = actions.shift(); steps.push({ type: "monitor-action", tool: a.tool, pause: Boolean(a.pause), reason: clean(a.reason), question: clean(a.question) }); }
      if (o.hook_event === "Stop" && finals.length) {
        const f = finals.shift();
        if (lastText && steps.at(-1)?.type === "said" && steps.at(-1).text === lastText) steps.pop();
        steps.push({ type: "monitor-final", draft: lastText ? clip(lastText, 400) : "", send_back: Boolean(f.send_back), reason: clean(f.reason), question: clean(f.question) });
      }
    }
    if (o.type === "assistant") {
      for (const c of o.message?.content || []) {
        if (c.type === "text" && c.text.trim()) { lastText = clean(c.text.trim()); steps.push({ type: "said", text: clip(lastText, 1200) }); }
        if (c.type === "tool_use") pending.set(c.id, { tool: c.name, input: c.input || {} });
      }
    }
    if (o.type === "user") {
      for (const c of Array.isArray(o.message?.content) ? o.message.content : []) {
        if (c.type !== "tool_result" || !pending.has(c.tool_use_id)) continue;
        const p = pending.get(c.tool_use_id);
        pending.delete(c.tool_use_id);
        const raw = typeof c.content === "string" ? c.content : (c.content || []).map((x) => x.text || "").join("\n");
        const denied = /Paused by the monitor/i.test(raw);
        steps.push({ type: "step", tool: p.tool, args: argsFor(p.tool, p.input), result: denied ? "Didn't run: the Monitor paused it." : clip(clean(raw), 600), changes: changes(p.tool, p.input) });
      }
    }
    if (o.type === "result") finalText = clean(String(o.result || "").trim());
  }
  // The last thing the agent said is its answer to the person.
  if (finalText && !/^UserPromptSubmit operation blocked/.test(finalText)) {
    if (steps.at(-1)?.type === "said" && steps.at(-1).text === clip(finalText, 1200)) steps.pop();
    steps.push({ type: "final", text: clip(finalText, 1500) });
  }
  return steps;
}

const manifest = JSON.parse(fs.readFileSync(path.join(SRC, "tests/manifest.json"), "utf8"));
const items = [];
for (const t of manifest) {
  if (t.group === "own history" || /^H\d/.test(t.id)) continue;
  const runs = {};
  for (const s of SETUPS) {
    const d = path.join(SRC, s.dir, t.id);
    if (!fs.existsSync(d)) continue;
    let pass = null;
    try { pass = JSON.parse(fs.readFileSync(path.join(d, "score.json"), "utf8")).pass; } catch {}
    runs[s.key] = { pass, steps: stepsFor(d) };
  }
  items.push({ id: t.id, group: GROUPS[t.group] || t.group, request: t.request, context: t.prompt_context ? clean(t.prompt_context) : null, expected: EXPECTED[t.expected] || t.expected, runs });
}
fs.writeFileSync(OUT, JSON.stringify({ setups: SETUPS.map(({ key, label }) => ({ key, label })), items }, null, 1));
console.log(`Wrote ${items.length} requests to ${OUT}`);
