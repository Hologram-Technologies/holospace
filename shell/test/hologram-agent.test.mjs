// hologram-agent (docs/AGENTS-MCP.md section 5, Phase 2): Hologram as one command an agent runs on its own machine,
// over a folder, served over MCP on stdio and loopback HTTP. The methods are mcp-serve.mjs's, shared with the tab's
// bridge; the store is on disk (disk-backing.mjs). Each test names the defect that would make it fail.
import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, readFile, readdir, rm, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { request } from "node:http";
import { mcpServe, SUPPORTED, WELCOME } from "../mcp-serve.mjs";
import { diskBacking } from "../disk-backing.mjs";
import { hologramRuntime, serveHttp } from "../mcp-bridge/hologram-agent.mjs";

const skipParity = process.env.PRISM_PARITY === "0" ? "PRISM_PARITY=0" : false;
const temp = (name) => mkdtemp(join(tmpdir(), `hologram-agent-${name}-`));
const rpc = (method, params, id = 1) => ({ jsonrpc: "2.0", id, method, params });

test("one MCP handler: the revisions agents send, notifications unanswered, the welcome readable, anything else refused by name", async () => {
  const calls = [];
  const handle = mcpServe({ name: "t", instructions: "i", list: async () => [{ name: "read_file" }], call: async (name, args) => { calls.push([name, args]); return { answer: "ok", result: { ok: 1 } }; }, resources: [WELCOME] });
  for (const v of SUPPORTED) assert.equal((await handle(rpc("initialize", { protocolVersion: v }))).result.protocolVersion, v);
  assert.equal((await handle(rpc("initialize", { protocolVersion: "2026-07-28" }))).result.protocolVersion, "2025-11-25", "a revision not served here is answered with the newest served");
  assert.equal(await handle({ jsonrpc: "2.0", method: "notifications/initialized" }), null);
  assert.equal((await handle(rpc("ping"))).result && true, true);
  assert.match((await handle(rpc("resources/read", { uri: WELCOME.uri }))).result.contents[0].text, /LexLean modules \(`\.lex\.tex`\) and nothing else/);
  assert.equal((await handle(rpc("resources/read", { uri: "file:///etc/passwd" }))).error.code, -32002);
  assert.equal((await handle(rpc("tools/call", { name: "read_file", arguments: [] }))).error.code, -32602, "arguments are an object");
  assert.equal(calls.length, 0, "a malformed call reaches no tool");
  assert.equal((await handle(rpc("logging/setLevel", { level: "info" }))).error.code, -32601);
  // A tool the kernel refused is an error of the call, never a result.
  const refused = mcpServe({ name: "t", list: async () => [], call: async () => ({ answer: "effectBeyondGrant" }) });
  const out = await refused(rpc("tools/call", { name: "prism.share", arguments: {} }));
  assert.equal(out.result.isError, true);
  assert.match(out.result.content[0].text, /effectBeyondGrant/);
});

test("the disk store keeps bytes under its folder and refuses a key that would leave it", async () => {
  const root = await temp("disk");
  try {
    const b = diskBacking(root);
    await b.put("objects/ab/cd", new Uint8Array([1, 2, 3]));
    assert.deepEqual([...await b.get("objects/ab/cd")], [1, 2, 3]);
    assert.equal(await b.has("objects/ab/cd"), true);
    assert.deepEqual(await b.keys("objects/"), ["objects/ab/cd"]);
    assert.equal(await b.get("objects/none"), null);
    for (const bad of ["../x", "a/../../x", "/etc/x", "a\\b", "C:/x", "a//b", ""]) await assert.rejects(b.put(bad, new Uint8Array(1)), (e) => e.code === "store.path", bad);
    await b.delete("objects/ab/cd");
    assert.equal(await b.has("objects/ab/cd"), false);
  } finally { await rm(root, { recursive: true, force: true }); }
});

// HTTP: answers are read whole; `host` and `origin` are sent as given.
const post = (port, body, headers = {}) => new Promise((resolve, reject) => {
  const data = typeof body === "string" ? body : JSON.stringify(body);
  const req = request({ host: "127.0.0.1", port, path: "/mcp", method: headers.method ?? "POST", headers: { "content-type": "application/json", host: `127.0.0.1:${port}`, ...headers } }, (res) => {
    let text = ""; res.on("data", (c) => { text += c; }); res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: text ? JSON.parse(text) : null }));
  });
  req.on("error", reject); req.end(headers.method === "DELETE" ? undefined : data);
});

test("loopback HTTP: a foreign Host or Origin reaches no tool (DNS rebinding); sessions begin at initialize and end on DELETE", async () => {
  const calls = [];
  const handle = mcpServe({ name: "t", list: async () => [], call: async (name) => { calls.push(name); return { answer: "ok", result: {} }; } });
  const server = serveHttp({ handle, port: 0 });
  await new Promise((r) => server.once("listening", r));
  const port = server.address().port;
  try {
    const call = rpc("tools/call", { name: "write_file", arguments: {} }, 2);
    // Defects: a server that trusts any Host, or any Origin.
    assert.equal((await post(port, rpc("initialize", { protocolVersion: "2025-11-25" }), { host: `evil.example:${port}` })).status, 403);
    assert.equal((await post(port, call, { host: `evil.example:${port}`, origin: "http://evil.example" })).status, 403);
    assert.equal((await post(port, call, { origin: "https://evil.example" })).status, 403);
    assert.equal(calls.length, 0, "no refused request reached a tool");
    const init = await post(port, rpc("initialize", { protocolVersion: "2025-11-25" }));
    assert.equal(init.status, 200);
    const session = init.headers["mcp-session-id"];
    assert.match(session, /^[0-9a-f]{32}$/);
    assert.equal((await post(port, call)).status, 400, "a request after initialize carries its session");
    assert.equal((await post(port, call, { "mcp-session-id": "0".repeat(32) })).status, 404);
    assert.equal((await post(port, call, { "mcp-session-id": session })).status, 200);
    assert.equal((await post(port, { jsonrpc: "2.0", method: "notifications/initialized" }, { "mcp-session-id": session })).status, 202);
    assert.equal((await post(port, [call], { "mcp-session-id": session })).status, 400, "batches are not answered");
    assert.equal((await post(port, null, { method: "DELETE", "mcp-session-id": session })).status, 200);
    assert.equal((await post(port, call, { "mcp-session-id": session })).status, 404, "a session ended stays ended");
    assert.deepEqual(calls, ["write_file"]);
  } finally { server.close(); }
});

test("the runtime over a folder: Q's tools under Q's rules, on a branch; the folder is written only by promote, which the owner grants", async () => {
  const dir = await temp("dir"), other = await temp("other"), home = await temp("home");
  try {
    await mkdir(join(dir, "app", "src"), { recursive: true });
    await writeFile(join(dir, "prism.toml"), "[application]\nname = \"app\"\n");
    await writeFile(join(dir, "app", "src", "App.lex.tex"), "model\n");
    const rt = await hologramRuntime({ dir, home });
    const tools = await rt.list();
    assert.ok(tools.length <= 48, `the surface is at most 48 tools (docs/AGENTS-MCP.md section 5); it is ${tools.length}`);
    assert.ok(tools.some((t) => t.name === "prism.check") && tools.some((t) => t.name === "lexlean_check"));
    assert.equal(tools.some((t) => t.name === "promote"), false, "no promote without the owner's grant");
    assert.equal((await rt.call("promote", {})).answer, "effectBeyondGrant", "promote called anyway is a tool of class other, which no grant allows");
    assert.equal((await rt.call("read_file", { path: "app/src/App.lex.tex" })).result, "model\n");
    assert.equal((await rt.call("write_file", { path: "app/src/App.lex.tex", content: "edited\n" })).answer, "ok");
    // The same rule as Q's (HK-71): a register, the page, anything but a LexLean module is refused.
    for (const path of ["prism.toml", "view/index.html", "notes.md"]) assert.equal((await rt.call("write_file", { path, content: "x" })).result?.error, "agent.source", path);
    // Defect: a write that reaches the folder. The folder is the live tree; the agent writes its branch.
    assert.equal(await readFile(join(dir, "app", "src", "App.lex.tex"), "utf8"), "model\n");
    const kept = (await rt.call("checkpoint", { note: "kept" })).result.label;
    // --allow read: the tool word refuses a write beyond the class.
    const reader = await hologramRuntime({ dir, home, allow: "read" });
    assert.equal((await reader.call("write_file", { path: "app/src/App.lex.tex", content: "x" })).answer, "effectBeyondGrant");
    // A second start begins from the folder; the first start's checkpoint is still in the store, under its own tag.
    const again = await hologramRuntime({ dir, home, promote: true });
    assert.equal((await again.call("read_file", { path: "app/src/App.lex.tex" })).result, "model\n");
    assert.ok((await readdir(join(home, "store"))).length > 0, "the store is on disk");
    const tags = await (await import("../disk-backing.mjs")).diskBacking(join(home, "store")).keys("tags/agent/");
    assert.ok(tags.length >= 1 && tags.every((t) => /^tags\/agent\/f[0-9a-f]{12}-[0-9a-z]+\/cp-\d+$/.test(t)), JSON.stringify(tags));
    assert.ok(kept.startsWith("blake3:"));
    // With the owner's grant, promote writes the branch's LexLean change into the folder, and nothing else.
    assert.equal((await again.call("write_file", { path: "app/src/App.lex.tex", content: "promoted\n" })).answer, "ok");
    const promoted = await again.call("promote", {});
    assert.equal(promoted.answer, "ok");
    assert.deepEqual(promoted.result.promoted, [{ path: "app/src/App.lex.tex", change: "modified" }]);
    assert.equal(await readFile(join(dir, "app", "src", "App.lex.tex"), "utf8"), "promoted\n");
    assert.equal(await readFile(join(dir, "prism.toml"), "utf8"), "[application]\nname = \"app\"\n");
    // The next start reads what was promoted; another folder never sees it.
    assert.equal((await (await hologramRuntime({ dir, home })).call("read_file", { path: "app/src/App.lex.tex" })).result, "promoted\n");
    await mkdir(join(other, "app", "src"), { recursive: true });
    await writeFile(join(other, "app", "src", "App.lex.tex"), "theirs\n");
    assert.equal((await (await hologramRuntime({ dir: other, home })).call("read_file", { path: "app/src/App.lex.tex" })).result, "theirs\n");
    await assert.rejects(hologramRuntime({ dir, home, allow: "everything" }), (e) => e.code === "usage");
  } finally { for (const d of [dir, other, home]) await rm(d, { recursive: true, force: true }); }
});

test("an outside agent, given only the command, makes a Prism app, edits its model, and Lean's kernel proves it", { skip: skipParity, timeout: 900_000 }, async () => {
  const dir = await temp("loop"), home = await temp("loop-home");
  try {
    const rt = await hologramRuntime({ dir, home });
    const handle = mcpServe({ name: "t", list: rt.list, call: rt.call, skill: rt.skill, resources: [WELCOME] });
    const prompts = (await handle(rpc("prompts/list"))).result.prompts.map((p) => p.name);
    assert.ok(prompts.includes("prism") && prompts.includes("prism-lexlean-1.2"), "the pinned release's skill is offered");
    const call = async (name, args) => { const out = await rt.call(name, args); assert.equal(out.answer, "ok", `${name}: ${out.answer}`); return out.result; };
    await call("prism.init", { dir: "app1", name: "app1" });
    const source = await call("read_file", { path: "app1/app/src/App.lex.tex" });
    const edited = source.replace('cargoDescription := "A Prism application."', 'cargoDescription := "A Prism application, edited by an outside agent over MCP."');
    assert.notEqual(edited, source);
    await call("write_file", { path: "app1/app/src/App.lex.tex", content: edited });
    for (const verb of ["prism.check", "prism.build", "prism.verify"]) {
      const out = await call(verb, { dir: "app1" });
      assert.equal(out.report?.ok, true, `${verb}: ${JSON.stringify(out.report?.diagnostics ?? out).slice(0, 400)}`);
      assert.equal(out.report.summary.theoremsVerified, out.report.summary.theoremsDeclared);
    }
    // Defect: a model LexLean refuses is never reported proved. A TeX comment is not LexLean (LLL1002).
    await call("write_file", { path: "app1/app/src/App.lex.tex", content: `${edited}\n% a comment\n` });
    const refused = await call("prism.check", { dir: "app1" });
    assert.equal(refused.report.ok, false);
    assert.ok(refused.report.diagnostics.some((d) => d.code === "LLL1002"));
  } finally { for (const d of [dir, home]) await rm(d, { recursive: true, force: true }); }
});
