// Phase 3's gate (docs/AGENTS-MCP.md 8d): every tool an outside agent is offered, called the way an agent calls it, over
// MCP's JSON-RPC (mcp-serve.mjs, the same methods stdio and HTTP answer), in hologram-agent's runtime. The table below
// names each tool's call and what it must answer; a tool listed and not in the table, or in the table and not listed,
// fails the first test, so nothing is offered that was never called. Each case names the defect that would break it.
import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mcpServe, WELCOME } from "../mcp-serve.mjs";
import { hologramAgent } from "../mcp-bridge/hologram-agent.mjs";

const skip = process.env.PRISM_PARITY === "0" ? "PRISM_PARITY=0" : false;
const temp = (n) => mkdtemp(join(tmpdir(), `gate-${n}-`));
const ok = (r) => { assert.notEqual(r.isError, true, r.text); return r.json; };
const refused = (word) => (r) => { assert.equal(r.isError, true); assert.match(r.text, new RegExp(word)); };
const report = (r) => { assert.equal(r.isError, false, r.text); assert.equal(r.json.status, 0, r.text.slice(0, 400)); return r.json; };

/** name -> [arguments, check]. The order is the order an agent would use them: make an app, read, edit, prove, keep. */
const CASES = {
  account: [{ action: "create" }, (r) => assert.match(ok(r).prism, /^sha256:[0-9a-f]{64}$/)],
  space: [{ action: "list" }, (r) => assert.deepEqual(ok(r).spaces, ["here"])],
  "prism.init": [{ dir: "app1", name: "app1" }, report],
  read_file: [{ path: "app1/app/src/App.lex.tex" }, (r) => assert.match(ok(r), /\\begin\{lexlean\}\{App\}/)],
  list_files: [{ dir: "app1/app/src" }, (r) => assert.ok(ok(r).includes("app1/app/src/App.lex.tex"))],
  search: [{ pattern: "answers_with_the_request", dir: "app1" }, (r) => assert.ok(ok(r).length > 0)],
  codebase_search: [{ query: "dispatch request" }, (r) => assert.ok(ok(r).some((l) => l.includes("App.lex.tex")))],
  knowledge_search: [{ query: "check after every edit" }, (r) => assert.ok(ok(r).length > 0)],
  read_rule: [{ name: "none" }, (r) => assert.equal(r.json.error !== undefined, true)],
  write_file: [{ path: "app1/app/src/App.lex.tex", content: null }, (r) => assert.equal(ok(r).written, "app1/app/src/App.lex.tex")],
  lexlean_check: [{ project: "app1" }, report],
  lexlean_snapshot: [{ project: "app1" }, report],
  lexlean_format: [{ project: "app1", check_only: true }, (r) => assert.ok([0, 1].includes(ok(r).status))],
  lexlean_explain: [{ codes: ["LLL1002"] }, (r) => assert.match(report(r).report.explanations.LLL1002, /percent/)],
  "prism.check": [{ dir: "app1" }, (r) => assert.equal(report(r).report.ok, true)],
  "prism.eval": [{ dir: "app1", requests: ["hello"] }, (r) => assert.equal(report(r).report.summary.answers[0].response, "hello")],
  "prism.lock": [{ dir: "app1", check: true }, report],
  "prism.build": [{ dir: "app1" }, (r) => assert.equal(report(r).report.ok, true)],
  "prism.vectors": [{ holo: "app1/app/.prism/build/app1.holo" }, (r) => assert.equal(report(r).report.ok, true)],
  "prism.inspect": [{ holo: "app1/app/.prism/build/app1.holo" }, report],
  "prism.generate": [{ holo: "app1/app/.prism/build/app1.holo", lang: "js" }, report],
  "prism.verify": [{ dir: "app1" }, (r) => assert.equal(report(r).report.ok, true)],
  "prism.run": [{ dir: "app1", input: "hello" }, (r) => assert.equal(report(r).output, "hello\n")],
  "prism.audit": [{ dir: "app1" }, report],
  "prism.defects": [{ dir: "app1" }, (r) => assert.match(r.text, /brief\.missing/)], // the template has no model/brief.toml
  "prism.register": [{ dir: "app1", id: "APP-02", statement: "The app answers with the request", theorems: ["App.answers_with_the_request"] }, (r) => assert.equal(ok(r).registered, "APP-02")],
  "surface.read": [{ path: "app1/app/src/App.lex.tex" }, (r) => assert.ok(r.text.length > 0)],
  "surface.patch": [{ path: "app1/app/src/NoteSurface.lex.tex", patches: [] }, (r) => assert.ok(r.text.length > 0)],
  "prism.share": [{ dir: "app1" }, refused("effectBeyondGrant")], // --allow write: publishing reaches the network
  run_command: [{ command: "ls" }, (r) => assert.match(report(r).output, /app1/)],
  remember: [{ text: "the agent prefers short names" }, refused("ask")], // a memory needs the owner's yes (HK-33)
  delete_file: [{ path: "app1/app/src/Extra.lex.tex" }, (r) => assert.ok(r.text.length > 0)],
  diff: [{}, (r) => assert.ok(ok(r).some((c) => c.path === "app1/app/src/App.lex.tex"))],
  checkpoint: [{ note: "gate" }, (r) => assert.match(ok(r).label, /^blake3:/)],
  restore: [{ n: 0 }, (r) => assert.match(ok(r).label, /^blake3:/)],
  "agent.run": [{ goal: "say hello" }, refused("agent\\.model")], // no model granted: Q makes no call (D7)
};

async function agent(options) {
  const a = await hologramAgent(options);
  const handle = mcpServe({ name: "gate", list: a.list, call: a.call, skill: a.skill, resources: [WELCOME] });
  let id = 0;
  const call = async (name, args) => {
    const r = await handle({ jsonrpc: "2.0", id: ++id, method: "tools/call", params: { name, arguments: args } });
    const text = r.result?.content?.[0]?.text ?? "";
    let json = null; try { json = JSON.parse(text); } catch { /* a refusal's text */ }
    return { isError: r.result?.isError, text, json };
  };
  const listed = (await handle({ jsonrpc: "2.0", id: 0, method: "tools/list", params: {} })).result.tools.map((t) => t.name);
  return { a, call, listed };
}

test("every tool offered to an agent has a case here, and every case is a tool offered (no tool never called)", async () => {
  const dir = await temp("list"), home = await temp("list-home");
  try {
    const { listed } = await agent({ dir, home });
    assert.deepEqual([...listed].sort(), Object.keys(CASES).sort());
    assert.ok(listed.length <= 48, `the surface is at most 48 tools (docs/AGENTS-MCP.md section 5); it is ${listed.length}`);
  } finally { for (const d of [dir, home]) await rm(d, { recursive: true, force: true }); }
});

test("an outside agent calls every tool, in the order it would, and each answers as it must", { skip, timeout: 1_800_000 }, async () => {
  const dir = await temp("all"), home = await temp("all-home");
  try {
    const { call } = await agent({ dir, home });
    let source = null;
    for (const [name, [args, check]] of Object.entries(CASES)) {
      let given = args;
      if (name === "write_file") given = { ...args, content: source.replace('cargoDescription := "A Prism application."', 'cargoDescription := "A Prism application, edited by an outside agent."') };
      const r = await call(name, given);
      if (name === "read_file") source = r.json;
      check(r);
    }
  } finally { for (const d of [dir, home]) await rm(d, { recursive: true, force: true }); }
});

test("a holospace of the agent's own: made, opened, worked in, and the first left as it was", async () => {
  const dir = await temp("space"), home = await temp("space-home");
  try {
    const { call } = await agent({ dir, home });
    assert.equal((await call("space", { action: "new", name: "demo" })).json.open, "demo");
    assert.deepEqual((await call("space", { action: "list" })).json, { open: "demo", spaces: ["here", "demo"] });
    // Defects: a holospace named outside its home, or one made twice.
    assert.equal((await call("space", { action: "new", name: "../escape" })).json.error, "space.name");
    assert.equal((await call("space", { action: "new", name: "demo" })).json.error, "space.exists");
    assert.equal((await call("space", { action: "open", name: "nowhere" })).json.error, "space.missing");
    assert.equal((await call("space", { action: "open", name: "here" })).json.open, "here");
    assert.equal((await call("account", { action: "status" })).json.prism, null);
    const made = (await call("account", { action: "create" })).json;
    assert.equal(made.kind, "agent");
    assert.equal((await call("account", { action: "create" })).json.error, "account.exists");
    assert.equal((await call("account", { action: "status" })).json.prism, made.prism);
  } finally { for (const d of [dir, home]) await rm(d, { recursive: true, force: true }); }
});

// Q on recorded replies, in Anthropic's stream format, as test/agent-tictactoe.test.mjs records them: no network.
const sse = (events) => events.map((d) => `event: ${d.type}\ndata: ${JSON.stringify(d)}\n\n`).join("");
const start = { type: "message_start", message: { usage: { input_tokens: 10, output_tokens: 0 } } };
const reply = (calls, text = "") => sse([start,
  ...(text ? [{ type: "content_block_start", index: 0, content_block: { type: "text", text: "" } }, { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } }, { type: "content_block_stop", index: 0 }] : []),
  ...calls.flatMap(([id, name, input], i) => [{ type: "content_block_start", index: i + 1, content_block: { type: "tool_use", id, name: name.replace(/\./g, "__") } }, { type: "content_block_delta", index: i + 1, delta: { type: "input_json_delta", partial_json: JSON.stringify(input) } }, { type: "content_block_stop", index: i + 1 }]),
  { type: "message_delta", delta: { stop_reason: calls.length ? "tool_use" : "end_turn" }, usage: { output_tokens: 5 } }]);

test("Q, asked by an outside agent, writes the LexLean model on its branch, on the agent's own key, and only there", async () => {
  const dir = await temp("q"), home = await temp("q-home");
  const { mkdir, writeFile, readFile } = await import("node:fs/promises");
  await mkdir(join(dir, "app", "src"), { recursive: true });
  await writeFile(join(dir, "prism.toml"), "[application]\nname = \"app\"\n");
  await writeFile(join(dir, "app", "src", "App.lex.tex"), "model\n");
  const seen = [];
  const turns = [
    () => reply([["w1", "write_file", { path: "app/src/App.lex.tex", content: "model, as the agent asked\n" }], ["w2", "write_file", { path: "prism.toml", content: "x" }]]),
    () => reply([], "Done: the model is changed on my branch; the manifest is yours to change."),
  ];
  const fetch = async (url, init) => { seen.push({ host: new URL(url).host, key: new Headers(init?.headers).get("x-api-key") }); return new Response(turns.shift()(), { status: 200 }); };
  try {
    const { call } = await agent({ dir, home, model: { provider: "anthropic", model: "claude-opus-5-5", key: "sk-agent-own" }, fetch });
    const r = await call("agent.run", { goal: "change the model's answer" });
    assert.equal(r.isError, false, r.text);
    assert.match(r.json.answer, /model is changed on my branch/);
    assert.deepEqual(r.json.changed, ["app/src/App.lex.tex"], "Q's rule held: the manifest was refused (HK-71)");
    assert.equal((await call("read_file", { path: "app/src/App.lex.tex" })).json, "model, as the agent asked\n");
    assert.equal(await readFile(join(dir, "app", "src", "App.lex.tex"), "utf8"), "model\n", "the folder is untouched");
    // The key went to its provider's host and nowhere else (HK-23, HK-24).
    assert.ok(seen.length === 2 && seen.every((s) => s.host === "api.anthropic.com" && s.key === "sk-agent-own"));
  } finally { for (const d of [dir, home]) await rm(d, { recursive: true, force: true }); }
});
