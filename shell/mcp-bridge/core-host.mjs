#!/usr/bin/env node
// The UOR MCP core served over loopback HTTP by mcp-core.mjs, for the MCP project's conformance oracle (UOR-Foundation/
// mcp conformance/oracle/server-suite.mjs), which starts a subject and reads `listening 127.0.0.1:PORT`.
//
//   core-host.mjs serve <core.wasm>
//
// The host gives the core what its own native host gives it (UOR-Foundation/mcp conformance/bindings/mcp-binding):
// one client and one window of tool calls (sixty seconds from the first counted call), a monotonic clock, a fresh task
// id, the task table it last stored, a 32-byte request-state key for the life of the process. It carries out the one
// effect the core asks for, `task.store` (tag 4), and nothing else. Everything the client is answered is the core's.
import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { isoOf, openCore, requestFrame, serve } from "../mcp-core.mjs";

export const STORE_TAG = 4;
const BODY_MOST = 16 << 20;
const WINDOW_MS = 60_000;

/**
 * A host for `core`: answer(req, res) for Node's http. `effects` maps a tag to (payload) => outcome bytes, for the
 * effects a provider asks for beyond the task store; any other tag is answered 500 and nothing is carried out.
 */
export function coreHost(core, { now = () => Date.now(), key = randomBytes(32), log = () => {}, effects = {} } = {}) {
  let table = new Uint8Array(0);
  let window = null, calls = 0, tasks = 0;
  const t0 = performance.now();
  return async function answer(req, res) {
    const chunks = []; let size = 0;
    for await (const c of req) { size += c.length; if (size > BODY_MOST) { res.writeHead(413); res.end(); return; } chunks.push(c); }
    const body = new Uint8Array(Buffer.concat(chunks));
    const headers = [];
    for (let i = 0; i < req.rawHeaders.length; i += 2) headers.push([req.rawHeaders[i], req.rawHeaders[i + 1]]);
    const counted = (req.headers["mcp-method"] ?? "") === "tools/call";
    const at = now();
    if (window === null || at - window >= WINDOW_MS) { window = counted ? at : null; calls = 0; }
    const frame = requestFrame({ method: req.method, target: req.url, headers, body, toolCalls: calls, nowMs: Math.floor(performance.now() - t0), nowIso: isoOf(at), taskId: `task-${String(++tasks).padStart(4, "0")}`, table, key });
    if (counted) calls += 1;
    try {
      const out = await serve(core, frame, async (tag, payload) => {
        if (tag !== STORE_TAG) {
          if (!Object.hasOwn(effects, tag)) throw Object.assign(new Error(`the core asked for effect ${tag}, which this host does not carry out`), { code: "core.effect" });
          return effects[tag](payload);
        }
        const length = new DataView(payload.buffer, payload.byteOffset).getUint32(0);
        table = payload.slice(4, 4 + length);
        return new Uint8Array(4);
      });
      res.writeHead(out.status, Object.fromEntries(out.headers.map(([k, v]) => [k, v])));
      res.end(Buffer.from(out.body));
    } catch (e) {
      log(`core-host: ${e.code ?? ""} ${e.message}`);
      res.writeHead(500, { "content-type": "application/json" });
      res.end(JSON.stringify({ jsonrpc: "2.0", error: { code: -32603, message: "internal error" } }));
    }
  };
}

async function main() {
  const [verb, wasmPath, portArg] = process.argv.slice(2);
  if (verb !== "serve" || !wasmPath) { process.stderr.write("usage: core-host.mjs serve <core.wasm> [port]\n"); process.exit(64); }
  const core = await openCore(await readFile(wasmPath));
  const server = createServer(coreHost(core, { log: (t) => process.stderr.write(`${t}\n`) }));
  server.listen(Number(portArg ?? process.env.PORT ?? 0), "127.0.0.1", () => process.stdout.write(`listening 127.0.0.1:${server.address().port}\n`));
}

if (process.argv[1]?.endsWith("core-host.mjs")) main();
