// Question Agent: a small app that runs on your own computer.
// Start it with `npm start`, then open the address it prints.
// It only listens on this computer (127.0.0.1), so nobody else on your network can reach it.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { MODEL_SETS, pickEngine, claudeCodeAvailable } from "./lib/model.mjs";
import { SCENARIOS, OPEN_WORLD, siteTitle } from "./lib/world.mjs";
import { advance, newState } from "./lib/agent.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(HERE, "public");
const PORT = Number(process.env.PORT || 4747);
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png" };

const readBody = (req) => new Promise((resolve, reject) => {
  let b = "";
  req.on("data", (c) => { b += c; if (b.length > 5e6) reject(new Error("too large")); });
  req.on("end", () => { try { resolve(JSON.parse(b || "{}")); } catch (e) { reject(e); } });
});

const json = (res, code, body) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };

async function step(req, res) {
  const body = await readBody(req);
  const chosen = pickEngine({ engine: body.engine, apiKey: body.apiKey });
  if (chosen.error) return json(res, 400, { error: chosen.error });
  const ctx = { engine: chosen, models: MODEL_SETS[body.models] || MODEL_SETS.test };
  const state = body.state || newState({ mode: body.mode === "checked" ? "checked" : "alone", request: String(body.request || "").slice(0, 4000), scenarioId: body.scenarioId });
  if (!state.request) return json(res, 400, { error: "Type a request first." });

  // Stream one JSON line per event, ending with the updated state.
  res.writeHead(200, { "content-type": "application/x-ndjson", "cache-control": "no-store" });
  const emit = (e) => res.write(JSON.stringify(e) + "\n");
  try {
    await advance(ctx, state, emit, body.answer ? String(body.answer).slice(0, 4000) : null);
  } catch (err) {
    state.status = "error";
    const text = err.status === 401 ? "Anthropic didn't accept that API key. Check it in Settings." : err.status === 429 ? "Anthropic says too many requests right now. Wait a minute and try again." : String(err.message || err).slice(0, 600);
    emit({ type: "error", text });
  }
  emit({ type: "state", state });
  res.end();
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  try {
    if (req.method === "POST" && url.pathname === "/api/step") return await step(req, res);
    if (url.pathname === "/api/setup") {
      return json(res, 200, {
        hasEnvKey: Boolean(process.env.ANTHROPIC_API_KEY),
        claudeCode: claudeCodeAvailable(),
        scenarios: SCENARIOS.map(({ id, label, kind, tests, request, files, sites }) => ({ id, label, kind, tests, request, files, sites: sites.map((x) => ({ id: x, title: siteTitle(x) })) })),
        openWorld: { files: OPEN_WORLD.files, sites: OPEN_WORLD.sites.map((x) => ({ id: x, title: siteTitle(x) })) },
        modelSets: MODEL_SETS,
      });
    }
    const file = path.normalize(path.join(PUBLIC, url.pathname === "/" ? "index.html" : url.pathname));
    if (!file.startsWith(PUBLIC) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end("Not found"); }
    res.writeHead(200, { "content-type": TYPES[path.extname(file)] || "application/octet-stream" });
    fs.createReadStream(file).pipe(res);
  } catch (err) {
    if (!res.headersSent) json(res, 500, { error: String(err.message || err) });
    else res.end();
  }
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`\nQuestion Agent is running. Open http://localhost:${PORT} in your browser.`);
  console.log(`Engine: ${process.env.ANTHROPIC_API_KEY ? "Anthropic API key from your environment" : claudeCodeAvailable() ? "Claude Code sign-in (no key found)" : "none yet: paste a key in Settings, or the Replay tab works without one"}`);
  console.log("Press Ctrl+C to stop.\n");
});
