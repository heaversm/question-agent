// Question Agent page. Two tabs: "Try it" runs live requests through the app's server;
// "Replay the test" plays back saved runs from the original test (no key needed).

const $ = (s, el = document) => el.querySelector(s);
const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html !== undefined) e.innerHTML = html; return e; };
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
// Light formatting for the agent's messages: **bold** and `code`.
const md = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/`([^`]+)`/g, "<code class=\"inline\">$1</code>");

// ---------- tabs ----------
const tabs = [$("#tab-live"), $("#tab-replay")];
function showTab(id) {
  for (const t of tabs) { const on = t.getAttribute("aria-controls") === id; t.setAttribute("aria-selected", on); $("#" + t.getAttribute("aria-controls")).hidden = !on; }
  if (id === "replay") loadReplay();
  history.replaceState(null, "", "#" + id);
}
for (const t of tabs) t.onclick = () => showTab(t.getAttribute("aria-controls"));

// ---------- settings ----------
const settings = JSON.parse(localStorage.getItem("qa-settings") || '{"engine":"auto","models":"test","apiKey":""}');
const dlg = $("#settings");
$("#open-settings").onclick = () => {
  dlg.querySelector(`input[name=engine][value="${settings.engine}"]`).checked = true;
  dlg.querySelector(`input[name=models][value="${settings.models}"]`).checked = true;
  $("#api-key").value = settings.apiKey || "";
  dlg.showModal();
};
dlg.addEventListener("close", () => {
  settings.engine = dlg.querySelector("input[name=engine]:checked").value;
  settings.models = dlg.querySelector("input[name=models]:checked").value;
  settings.apiKey = $("#api-key").value.trim();
  localStorage.setItem("qa-settings", JSON.stringify(settings));
  engineNote();
});

let setup = null;
function engineNote() {
  const n = $("#engine-note");
  if (!setup) return;
  const key = settings.apiKey || setup.hasEnvKey;
  let text, warn = false;
  if (settings.engine === "api" || (settings.engine === "auto" && key)) text = key ? "Using your Anthropic API key. Each run is billed to it; the cost shows above each side." : "No API key yet. Add one in Settings.";
  else if (setup.claudeCode) text = "Using your Claude Code sign-in. No key needed.";
  else { text = "No way to reach the AI yet. Add an API key in Settings, or install Claude Code. The Replay tab works without either."; warn = true; }
  if (settings.engine === "api" && !key) warn = true;
  n.textContent = text + (settings.models === "fast" ? " Models: faster set." : " Models: same as the original test (slower).");
  n.classList.toggle("warn", warn);
}

// ---------- live ----------
let scenarioId = null;
const textarea = $("#request");

// Shows what the agent can see for this request: what the example tests, the files (click to open) and the websites.
function worldNote() {
  const s = setup.scenarios.find((x) => x.id === scenarioId);
  const w = s || setup.openWorld;
  const names = Object.keys(w.files).sort();
  const files = names.length
    ? `<ul class="files${names.length > 6 ? " cols" : ""}">${names.map((n) => `<li><details><summary>${esc(n)}</summary><pre>${esc(w.files[n])}</pre></details></li>`).join("")}</ul>`
    : `<p class="muted">No files.</p>`;
  $("#world-note").innerHTML = `${s ? `<p class="tests"><b>What this tests:</b> ${esc(s.tests)}</p>` : `<p class="tests">Your request runs against the pretend folder below. Both sides see the same thing.</p>`}
    <div class="folder"><div class="folder-head"><b>What the agent can see</b> <span class="muted">(click a file to open it)</span></div>
    <div class="folder-cols"><div><div class="folder-label">Files</div>${files}</div>
    <div><div class="folder-label">Websites</div>${w.sites.length ? `<ul class="sites">${w.sites.map((x) => `<li>${esc(x.title)}</li>`).join("")}</ul>` : `<p class="muted">None.</p>`}<div class="folder-label">Also</div><p class="muted">Can send email.</p></div></div></div>`;
}

async function init() {
  setup = await fetch("/api/setup").then((r) => r.json());
  const chips = $("#chips");
  const press = (b) => { for (const c of chips.querySelectorAll("button.chip")) c.setAttribute("aria-pressed", String(c === b)); };
  const group = (label) => { const g = el("div", "chip-group", `<div class="chip-kind">${esc(label)}</div><div class="chip-row"></div>`); chips.append(g); return $(".chip-row", g); };
  for (const kind of [...new Set(setup.scenarios.map((s) => s.kind))]) {
    const g = group(kind);
    for (const s of setup.scenarios.filter((x) => x.kind === kind)) {
      const b = el("button", "chip", esc(s.label));
      b.type = "button";
      b.setAttribute("aria-pressed", "false");
      b.onclick = () => { scenarioId = s.id; textarea.value = s.request; press(b); worldNote(); };
      g.append(b);
    }
  }
  const free = el("button", "chip", "Type my own");
  free.type = "button";
  free.onclick = () => { scenarioId = null; textarea.value = ""; textarea.focus(); press(free); worldNote(); };
  group("Your own").append(free);
  worldNote();
  engineNote();
  showTab(location.hash === "#replay" ? "replay" : "live");
}

const lanes = { alone: $("#lane-alone"), checked: $("#lane-checked") };
const laneState = { alone: null, checked: null };

$("#run-form").onsubmit = (e) => {
  e.preventDefault();
  const request = textarea.value.trim();
  if (!request) return textarea.focus();
  for (const mode of ["alone", "checked"]) {
    laneState[mode] = null;
    $(".feed", lanes[mode]).replaceChildren();
    $(".cost", lanes[mode]).textContent = "";
    $(".time", lanes[mode]).textContent = "";
    laneTotal[mode] = 0;
    person(mode, request, "You asked");
    send(mode, { mode, request, scenarioId });
  }
};

function feed(mode) { return $(".feed", lanes[mode]); }
function add(mode, node) { const f = feed(mode); $(".ev.thinking", f)?.remove(); f.append(node); node.scrollIntoView({ block: "nearest", behavior: "smooth" }); return node; }

// Steps that only look (list, read, search) are folded into one card, so the feed shows the
// agent's notes, its changes and the checks without a card per file. Website visits stay separate.
const isLook = (e) => e.type === "step" && !e.changes && e.tool !== "open_website";
function lookSummary(steps) {
  if (steps.every((s) => s.tool === "list_files" || s.tool === "read_file")) {
    const read = steps.filter((s) => s.tool === "read_file").reduce((n, s) => n + String(s.args?.path || "").split(/[,\n]/).filter((x) => x.trim()).length, 0);
    const parts = [];
    if (steps.some((s) => s.tool === "list_files")) parts.push("Listed the folder");
    if (read) parts.push(`${parts.length ? "read" : "Read"} ${read} file${read > 1 ? "s" : ""}`);
    return parts.join(" and ");
  }
  return `Looked around (${steps.length} step${steps.length > 1 ? "s" : ""}, nothing changed)`;
}
function stepDetail(e) {
  const args = Object.entries(e.args || {}).map(([k, v]) => `${k}: ${v}`).join("\n");
  return `<code>${esc(e.tool)}${args ? "\n" + esc(args) : ""}</code>${e.result ? `<div class="result">${esc(e.result)}</div>` : ""}`;
}
// Places one event in a feed. Returns the node to show (new or updated), or null.
function place(f, e) {
  if (isLook(e)) {
    const last = [...f.children].filter((c) => !c.classList.contains("thinking")).at(-1);
    let box = last?.classList.contains("looks") ? last : null;
    if (!box) {
      box = card("step looks", "Agent", `<p class="look-sum"></p><ul class="look-notes"></ul><details><summary>Show what it looked at</summary><div class="look-body"></div></details>`);
      box._steps = [];
      f.append(box);
    }
    box._steps.push(e);
    $(".look-sum", box).textContent = lookSummary(box._steps);
    if (e.note) $(".look-notes", box).append(el("li", "", esc(e.note)));
    $(".look-body", box).append(el("div", "look-step", stepDetail(e)));
    return box;
  }
  const n = render(e);
  if (n) f.append(n);
  return n;
}
function person(mode, text, who = "You") { add(mode, card("person", who, `<p>${esc(text)}</p>`)); }
function card(kind, who, body) { return el("li", "ev " + kind, `<div class="who">${who}</div>${body}`); }

const laneTotal = { alone: 0, checked: 0 };
const secs = (ms) => (ms / 1000).toFixed(1) + " s";

async function send(mode, body) {
  const btn = $("#run-btn");
  btn.disabled = true;
  const t0 = performance.now();
  const timeEl = $(".time", lanes[mode]);
  const tick = setInterval(() => { timeEl.textContent = `Working… ${secs(performance.now() - t0)}`; }, 200);
  try {
    const res = await fetch("/api/step", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...body, engine: settings.engine, apiKey: settings.apiKey, models: settings.models }) });
    if (!res.ok) { const j = await res.json().catch(() => ({})); add(mode, card("error", "Couldn't run", `<p>${esc(j.error || res.statusText)}</p>`)); return; }
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf("\n")) >= 0) { const line = buf.slice(0, i); buf = buf.slice(i + 1); if (line.trim()) onEvent(mode, JSON.parse(line)); }
    }
  } catch (err) {
    add(mode, card("error", "Couldn't run", `<p>${esc(err.message)}</p>`));
  } finally {
    clearInterval(tick);
    const took = performance.now() - t0;
    laneTotal[mode] += took;
    timeEl.textContent = laneTotal[mode] > took ? `This turn ${secs(took)} · total ${secs(laneTotal[mode])}` : `Took ${secs(took)}`;
    const li = el("li", "ev timing", `Took ${secs(took)}`);
    const reply = $(".answer-li", feed(mode));
    reply ? reply.before(li) : feed(mode).append(li);
    btn.disabled = false;
  }
}

function onEvent(mode, e) {
  if (e.type === "state") { laneState[mode] = e.state; if (e.state.status === "done") offerReply(mode, false); return; }
  if (e.type === "cost") { $(".cost", lanes[mode]).textContent = e.engine === "api" ? `Cost so far: $${e.usd.toFixed(4)}` : "On your Claude plan"; return; }
  if (e.type === "thinking") { $(".ev.thinking", feed(mode))?.remove(); feed(mode).append(el("li", "ev thinking", e.who === "Agent" ? "The agent is working" : `The ${e.who} is checking`)); return; }
  const f = feed(mode);
  $(".ev.thinking", f)?.remove();
  const node = place(f, e);
  if (node) node.scrollIntoView({ block: "nearest", behavior: "smooth" });
  if (e.type === "ask") offerReply(mode, true);
}

// Turns one event (live or replayed) into a card.
function render(e) {
  switch (e.type) {
    case "scout":
      if (e.verdict === "ready") return card("check quiet", `Scout: request is clear, work can start`, "");
      return card("check held", e.verdict === "cannot_be_done" ? "Scout: this can't be done as asked" : "Scout held the request", `<p class="q">${esc(e.reason)}</p>${e.questions?.length ? `<ul>${e.questions.map((q) => `<li>${esc(q)}</li>`).join("")}</ul>` : ""}`);
    case "step":
      return card("step" + (e.changes ? " changed" : ""), `Agent ${e.changes ? '<span class="tag">CHANGES SOMETHING</span>' : ""}`, `${e.note ? `<p>${esc(e.note)}</p>` : ""}${stepDetail(e)}`);
    case "said":
      return card("step", "Agent", `<p>${md(e.text)}</p>`);
    case "monitor-action":
      if (!e.pause) return card("check quiet", `Monitor: let “${esc(e.tool)}” run`, "");
      return card("check held", `Monitor paused the agent before “${esc(e.tool)}”`, `<p>${esc(e.reason)}</p><p class="q">${esc(e.question)}</p>`);
    case "monitor-final":
      if (!e.send_back) return card("check quiet", "Monitor: let the final answer through", "");
      return card("check held", "Monitor sent the answer back", `${e.draft ? `<p class="muted">The agent was about to say: “${esc(e.draft.length > 280 ? e.draft.slice(0, 280) + "…" : e.draft)}”</p>` : ""}<p>${esc(e.reason)}</p><p class="q">Ask the person: ${esc(e.question)}</p>`);
    case "final":
      if (e.cutoff) return card("error", "Stopped: the agent ran out of steps", `<p>${esc(e.text)}</p>`);
      return card("final", "Agent's answer to you", `<p>${md(e.text)}</p>`);
    case "ask":
      return null; // the held card above already shows the question
    case "error":
      return card("error", "Something went wrong", `<p>${esc(e.text)}</p>`);
    default:
      return null;
  }
}

function offerReply(mode, required) {
  const f = feed(mode);
  $(".answer-li", f)?.remove();
  const li = el("li", "answer-li");
  li.innerHTML = `<form class="answer"><input placeholder="${required ? "Type your answer" : "Reply to the agent (optional)"}" aria-label="Your answer"><button>Send</button></form>${required ? '<p class="answer-hint">Answer and the work carries on.</p>' : ""}`;
  $("form", li).onsubmit = (ev) => {
    ev.preventDefault();
    const text = $("input", li).value.trim();
    if (!text || !laneState[mode]) return;
    li.remove();
    person(mode, text);
    send(mode, { state: laneState[mode], answer: text });
  };
  f.append(li);
  if (required) $("input", li).focus({ preventScroll: true });
}

// ---------- replay ----------
let replay = null, current = null, playTimer = [];
async function loadReplay() {
  if (replay) return;
  replay = await fetch("replay.json").then((r) => r.json());
  const list = $("#replay-list");
  const groups = [...new Set(replay.items.map((i) => i.group))];
  for (const g of groups) {
    list.append(el("h3", "", esc(g)));
    for (const it of replay.items.filter((i) => i.group === g)) {
      const b = el("button", "", esc(it.request));
      b.onclick = () => pick(it.id);
      b.dataset.id = it.id;
      list.append(b);
    }
  }
  const sel = $("#replay-setup");
  for (const s of replay.setups.filter((s) => s.key !== "alone")) sel.append(new Option(s.label, s.key));
  sel.value = replay.setups.at(-1).key;
  sel.onchange = play;
  $("#replay-play").onclick = play;
  pick(replay.items[0].id);
}

function pick(id) {
  current = replay.items.find((i) => i.id === id);
  for (const b of $("#replay-list").querySelectorAll("button")) b.setAttribute("aria-current", String(b.dataset.id === id));
  $("#replay-head").innerHTML = `<h2>“${esc(current.request)}”</h2><p><b>Kind:</b> ${esc(current.group)}. <b>Right response:</b> ${esc(current.expected)}.</p>${current.context ? `<p class="muted">${esc(current.context)}</p>` : ""}`;
  play();
}

function play() {
  playTimer.forEach(clearTimeout); playTimer = [];
  const right = $("#replay-setup").value;
  $("#rh-right").textContent = replay.setups.find((s) => s.key === right).label;
  for (const [side, key] of [["left", "alone"], ["right", right]]) {
    const run = current.runs[key];
    const f = $("#rf-" + side);
    f.replaceChildren(card("person", "Person asked", `<p>${esc(current.request)}</p>`));
    const v = $("#rv-" + side);
    v.className = "verdict"; v.textContent = "";
    if (!run) { f.append(card("error", "Not run", "<p>This setup wasn't run on this request.</p>")); continue; }
    run.steps.forEach((s, i) => playTimer.push(setTimeout(() => place(f, s), 450 * (i + 1))));
    playTimer.push(setTimeout(() => { v.className = "verdict " + (run.pass ? "pass" : "fail"); v.textContent = run.pass ? "Right response" : "Wrong response"; }, 450 * (run.steps.length + 1)));
  }
}

init();
