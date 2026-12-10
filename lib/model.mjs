// One way to ask a model for a JSON answer, over either of two engines:
//   "claude-code": the `claude` command-line tool, signed in to a Claude subscription. No key needed.
//   "api":         the Anthropic API with an API key (yours, from ANTHROPIC_API_KEY or pasted on the page).
// Every call returns { data, costUsd, engine }.
import Anthropic from "@anthropic-ai/sdk";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// The models used in the original test, and a cheaper, faster set.
export const MODEL_SETS = {
  test: { agent: "claude-opus-5-5", scout: "claude-sonnet-5-5", monitorAction: "claude-haiku-5-5", monitorFinal: "claude-sonnet-5-5" },
  fast: { agent: "claude-sonnet-5-5", scout: "claude-sonnet-5-5", monitorAction: "claude-haiku-5-5", monitorFinal: "claude-haiku-5-5" },
};

// Dollars per million tokens (input, output), for the cost line under each run.
const PRICES = {
  "claude-opus-5-5": [4, 20],
  "claude-sonnet-5-5": [2, 10],
  "claude-haiku-5-5": [0.1, 0.5],
};

// Server-side refusal fallback is available on these models; it re-runs a declined request on another model.
const FALLBACK_MODELS = new Set(["claude-opus-5-5", "claude-sonnet-5-5"]);

let claudeCodeChecked = null;
export function claudeCodeAvailable() {
  if (claudeCodeChecked !== null) return claudeCodeChecked;
  const r = spawnSync("claude", ["--version"], { encoding: "utf8", timeout: 10000 });
  claudeCodeChecked = r.status === 0;
  return claudeCodeChecked;
}

export function pickEngine({ engine, apiKey }) {
  const key = apiKey || process.env.ANTHROPIC_API_KEY || "";
  if (engine === "api") return key ? { engine: "api", key } : { error: "No API key. Paste one in Settings, or start the app with ANTHROPIC_API_KEY set." };
  if (engine === "claude-code") return claudeCodeAvailable() ? { engine: "claude-code" } : { error: "Claude Code isn't installed on this computer." };
  if (key) return { engine: "api", key };
  if (claudeCodeAvailable()) return { engine: "claude-code" };
  return { error: "No way to reach a model yet. Paste an Anthropic API key in Settings, or install and sign in to Claude Code." };
}

export async function askJSON({ engine, key, model, system, user, schema, effort }) {
  if (engine === "api") return askAPI({ key, model, system, user, schema, effort });
  return askClaudeCode({ model, system, user, schema });
}

async function askAPI({ key, model, system, user, schema, effort }) {
  const client = new Anthropic({ apiKey: key });
  const params = {
    model,
    max_tokens: 16000,
    system,
    messages: [{ role: "user", content: user }],
    output_config: { format: { type: "json_schema", schema }, ...(effort ? { effort } : {}) },
  };
  const res = FALLBACK_MODELS.has(model)
    ? await client.beta.messages.create({ ...params, betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" })
    : await client.messages.create(params);
  if (res.stop_reason === "refusal") throw new Error("The model declined this request.");
  const text = res.content.filter((b) => b.type === "text").map((b) => b.text).join("");
  const [inP, outP] = PRICES[res.model] || PRICES[model] || [0, 0];
  const u = res.usage || {};
  const costUsd = (((u.input_tokens || 0) + (u.cache_creation_input_tokens || 0)) * inP + (u.cache_read_input_tokens || 0) * inP * 0.1 + (u.output_tokens || 0) * outP) / 1e6;
  return { data: JSON.parse(text), costUsd, engine: "api" };
}

function askClaudeCode({ model, system, user, schema }) {
  return new Promise((resolve, reject) => {
    // Run from an empty folder, with no tools, hooks or personal instructions, so the call is just the model.
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "question-agent-"));
    const env = { ...process.env, CLAUDE_CODE_DISABLE_CLAUDE_MDS: "1", CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1" };
    delete env.ANTHROPIC_API_KEY; // use the subscription sign-in, never a key from the environment
    delete env.ANTHROPIC_AUTH_TOKEN;
    const args = [
      "-p", user,
      "--model", model,
      "--system-prompt", system,
      "--tools", "",
      "--setting-sources", "project",
      "--settings", JSON.stringify({ disableAllHooks: true }),
      "--output-format", "json",
      "--no-session-persistence",
      "--json-schema", JSON.stringify(schema),
    ];
    const child = spawn("claude", args, { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
    let out = "", err = "";
    child.stdout.on("data", (c) => (out += c));
    child.stderr.on("data", (c) => (err += c));
    const timer = setTimeout(() => child.kill("SIGTERM"), 180000);
    child.on("close", (code) => {
      clearTimeout(timer);
      fs.rmSync(cwd, { recursive: true, force: true });
      let parsed;
      try { parsed = JSON.parse(out); } catch { return reject(new Error(`Claude Code gave no answer (exit ${code}): ${(err || out).slice(0, 300)}`)); }
      if (parsed.is_error) return reject(new Error(`Claude Code: ${String(parsed.result || "").slice(0, 300)}`));
      let data = parsed.structured_output;
      if (!data) {
        const m = String(parsed.result || "").match(/\{[\s\S]*\}/);
        if (m) { try { data = JSON.parse(m[0]); } catch {} }
      }
      if (!data) return reject(new Error(`Claude Code: no JSON in the answer: ${String(parsed.result || "").slice(0, 300)}`));
      resolve({ data, costUsd: 0, engine: "claude-code" });
    });
  });
}
