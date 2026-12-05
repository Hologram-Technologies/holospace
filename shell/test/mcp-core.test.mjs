// The UOR MCP core in front of Hologram (docs/AGENTS-MCP.md 8c): the catalogue the core lists is the tool table, the
// host moves the core's bytes in its own wire formats, and a call reaches the kernel words only after the core's own
// checks (headers, arguments against the tool's schema). Each test names the defect that would make it fail.
import assert from "node:assert/strict";
import test from "node:test";
import { execFileSync } from "node:child_process";
import { createServer, request } from "node:http";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { readResponse, requestFrame, serve, turnOf } from "../mcp-core.mjs";
import { coreHost } from "../mcp-bridge/core-host.mjs";
import { coreEffects, hologramRuntime, openHologramCore } from "../mcp-bridge/hologram-agent.mjs";

const ROOT = new URL("../../", import.meta.url);

test("the catalogue the core lists is rendered from the tool table, and is the module on disk (one source)", () => {
  // Defect: a tool added to agent-tools.mjs and not to the core's catalogue, or the catalogue edited by hand.
  execFileSync(process.execPath, [fileURLToPath(new URL("tools/mcp-core/render.mjs", ROOT)), "--check"], { stdio: "pipe" });
});

test("the host writes the core's frames: a turn carries the frame and each completed effect; a step is done or perform", async () => {
  const frame = requestFrame({ method: "POST", target: "/mcp", headers: [["a", "b"]], body: new TextEncoder().encode("{}"), toolCalls: 3, nowMs: 7, nowIso: "x", taskId: "t", key: new Uint8Array(32) });
  const view = new DataView(frame.buffer);
  assert.equal(view.getUint32(0), 4); // "POST"
  const turn = turnOf(frame, [{ tag: 1, outcome: new Uint8Array([0, 65]) }]);
  assert.equal(new DataView(turn.buffer).getUint32(0), frame.length);
  assert.equal(new DataView(turn.buffer).getUint32(4 + frame.length), 1, "one completed effect");
  // A core that asks once, then answers with what it was given.
  const response = (status, body) => { const b = new TextEncoder().encode(body); const out = new Uint8Array(4 + 4 + 4 + 4 + b.length + 4); const v = new DataView(out.buffer); v.setUint32(0, 0); v.setUint32(4, status); v.setUint32(8, 0); v.setUint32(12, 0); v.setUint32(16, b.length); out.set(b, 20); return out; };
  let turns = 0;
  const fake = { step(t) { turns += 1; const v = new DataView(t.buffer, t.byteOffset); const n = v.getUint32(0); const count = v.getUint32(4 + n); if (count === 0) { const s = new Uint8Array(9); const sv = new DataView(s.buffer); sv.setUint32(0, 1); sv.setUint32(4, 9); s[8] = 120; return s; } return response(200, "done"); } };
  const seen = [];
  const out = await serve(fake, frame, async (tag, payload) => { seen.push([tag, [...payload]]); return new Uint8Array([0]); });
  assert.deepEqual(seen, [[9, [120]]]);
  assert.equal(turns, 2);
  assert.equal(out.status, 200);
  assert.equal(new TextDecoder().decode(out.body), "done");
  // Defect: a core that never stops asking is not stepped forever.
  const greedy = { step() { const s = new Uint8Array(8); new DataView(s.buffer).setUint32(0, 1); return s; } };
  await assert.rejects(serve(greedy, frame, async () => new Uint8Array(1)), (e) => e.code === "core.effects");
  assert.throws(() => readResponse(new Uint8Array(3)), (e) => e.code === "core.frame");
});

// MCP 2026-07-28 over loopback HTTP: every request is self-contained, with its method and name in headers too.
const call = (port, method, params, { name, origin, version = "2026-07-28" } = {}) => new Promise((resolve, reject) => {
  const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: { ...params, _meta: { "io.modelcontextprotocol/protocolVersion": version, "io.modelcontextprotocol/clientInfo": { name: "test", version: "1" }, "io.modelcontextprotocol/clientCapabilities": {} } } });
  const headers = { "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": version, "mcp-method": method, host: `127.0.0.1:${port}`, ...(name ? { "mcp-name": name } : {}), ...(origin ? { origin } : {}) };
  const req = request({ host: "127.0.0.1", port, path: "/mcp", method: "POST", headers }, (res) => { let t = ""; res.on("data", (c) => { t += c; }); res.on("end", () => resolve({ status: res.statusCode, body: t ? JSON.parse(t) : null })); });
  req.on("error", reject); req.end(body);
});

test("through the core: Hologram's tools listed, a call decided by the kernel words, the core's own checks before any effect", { skip: (await readFile(new URL("../mcp-bridge/hologram-core.json", import.meta.url)).catch(() => null)) ? false : "no pinned core" }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "core-dir-")), home = await mkdtemp(join(tmpdir(), "core-home-"));
  await mkdir(join(dir, "app", "src"), { recursive: true });
  await writeFile(join(dir, "prism.toml"), "[application]\nname = \"app\"\n");
  await writeFile(join(dir, "app", "src", "App.lex.tex"), "model\n");
  const rt = await hologramRuntime({ dir, home });
  const calls = [];
  const effects = coreEffects({ call: async (name, args) => { calls.push(name); return rt.call(name, args); }, skill: async () => ({ files: { "SKILL.md": "the skill" } }) });
  const server = createServer(coreHost(await openHologramCore(), { effects }));
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;
  try {
    const discover = await call(port, "server/discover", {});
    assert.equal(discover.status, 200, JSON.stringify(discover.body));
    assert.equal(discover.body.result._meta["io.modelcontextprotocol/serverInfo"].name, "hologram", "2026-07-28 carries the server in _meta");
    assert.deepEqual(discover.body.result.supportedVersions, ["2026-07-28"]);
    const list = await call(port, "tools/list", {});
    const names = list.body.result.tools.map((t) => t.name);
    assert.ok(names.includes("read_file") && names.includes("prism.check") && names.includes("promote"), names.join(","));
    const read = await call(port, "tools/call", { name: "read_file", arguments: { path: "app/src/App.lex.tex" } }, { name: "read_file" });
    assert.notEqual(read.body.result.isError, true, JSON.stringify(read.body)); // the core leaves isError out when it is false
    assert.equal(JSON.parse(read.body.result.content[0].text), "model\n");
    // The kernel's refusal is the core's error result: Q's rule (HK-71) holds through the core.
    const page = await call(port, "tools/call", { name: "write_file", arguments: { path: "prism.toml", content: "x" } }, { name: "write_file" });
    assert.equal(page.body.result.isError, true);
    assert.match(page.body.result.content[0].text, /agent\.source/);
    const before = calls.length;
    // The core's checks come first, and reach no tool: an unknown tool, arguments against the schema, a header that
    // disagrees with the body, a foreign Origin.
    assert.ok((await call(port, "tools/call", { name: "nope", arguments: {} }, { name: "nope" })).body.error, "an unknown tool");
    const typed = (await call(port, "tools/call", { name: "read_file", arguments: { path: 7 } }, { name: "read_file" })).body;
    assert.ok(typed.error || typed.result?.isError === true, `arguments not of the tool's schema: ${JSON.stringify(typed)}`);
    assert.equal((await call(port, "tools/call", { name: "read_file", arguments: { path: "a" } }, { name: "write_file" })).status, 400, "Mcp-Name differs from the body");
    assert.equal((await call(port, "tools/list", {}, { origin: "https://evil.example" })).status, 403);
    assert.equal(calls.length, before, "no refused request reached a tool");
    const welcome = await call(port, "resources/read", { uri: "hologram://welcome" }, { name: "hologram://welcome" });
    assert.match(welcome.body.result.contents[0].text, /Welcome to Hologram/);
    const prompt = await call(port, "prompts/get", { name: "prism" }, { name: "prism" });
    assert.equal(prompt.body.result.messages[0].content.text, "the skill");
  } finally { server.close(); for (const d of [dir, home]) await rm(d, { recursive: true, force: true }); }
});
