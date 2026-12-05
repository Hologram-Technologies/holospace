// hologram-agent as a command-line agent runs it (docs/AGENTS-MCP.md 8e): the command opens agent.html in a headless
// browser and carries MCP messages between stdio and the tab. The tab decides everything; the browser's profile, kept
// under the agent's home, keeps its Prism ID, so a second start finds the same account. Each case names its defect.
import assert from "node:assert/strict";
import { execSync, spawn } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const PLAYWRIGHT_MODULE = process.env.PLAYWRIGHT_MODULE ?? `${execSync("npm root -g", { encoding: "utf8" }).trim()}/playwright/index.mjs`;
const root = fileURLToPath(new URL("../", import.meta.url));
const types = { ".html": "text/html", ".mjs": "text/javascript", ".js": "text/javascript", ".wasm": "application/wasm", ".json": "application/json", ".css": "text/css", ".svg": "image/svg+xml" };
const server = createServer(async (request, response) => {
  try {
    const path = resolve(root, "." + new URL(request.url, "http://localhost").pathname);
    assert.ok(path.startsWith(root.endsWith(sep) ? root : root + sep));
    response.setHeader("content-type", types[extname(path)] ?? "application/octet-stream");
    response.end(await readFile(path));
  } catch { response.writeHead(404).end(); }
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const site = `http://127.0.0.1:${server.address().port}`;
test.after(() => server.close());

/** The command, started as an agent's MCP client starts it: JSON-RPC lines on stdio. */
function start(home, engine) {
  const child = spawn(process.execPath, [fileURLToPath(new URL("../mcp-bridge/hologram-agent.mjs", import.meta.url)), "--site", site, "--home", home, "--engine", engine], { stdio: ["pipe", "pipe", "pipe"], env: { ...process.env, PLAYWRIGHT_MODULE } });
  let out = "", err = "", id = 0;
  const waiting = new Map();
  child.stdout.on("data", (d) => { out += d; let i; while ((i = out.indexOf("\n")) >= 0) { const m = JSON.parse(out.slice(0, i)); out = out.slice(i + 1); waiting.get(m.id)?.(m); waiting.delete(m.id); } });
  child.stderr.on("data", (d) => { err += d; });
  const rpc = (method, params) => new Promise((ok) => { const n = ++id; waiting.set(n, ok); child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: n, method, params })}\n`); });
  return { child, rpc, stderr: () => err, stop: () => new Promise((ok) => { child.once("exit", ok); child.kill(); }) };
}
const text = (r) => JSON.parse(r.result.content[0].text);

for (const engine of (process.env.BROWSERS ?? "chromium").split(",")) {
  test(`${engine}: hologram-agent opens the agent's tab headless, carries MCP over stdio, and a second start finds the same Prism ID`, { timeout: 300_000 }, async () => {
    const home = await mkdtemp(join(tmpdir(), "relay-home-"));
    try {
      const first = start(home, engine);
      const init = await first.rpc("initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "relay" } });
      assert.equal(init.result.serverInfo.name, "hologram", first.stderr());
      assert.ok((await first.rpc("tools/list", {})).result.tools.some((t) => t.name === "account"));
      const made = text(await first.rpc("tools/call", { name: "account", arguments: { action: "create" } }));
      assert.equal(made.kind, "agent");
      await first.stop();
      // Defect: an identity that does not outlive the command. The profile under home is the browser's own storage.
      const second = start(home, engine);
      await second.rpc("initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "relay" } });
      assert.equal(text(await second.rpc("tools/call", { name: "account", arguments: { action: "status" } })).prism, made.prism, second.stderr());
      await second.stop();
    } finally { await rm(home, { recursive: true, force: true }).catch(() => {}); }
  });
}
