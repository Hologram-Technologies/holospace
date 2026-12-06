// Phase 1 budgets of the agent surface (docs/CURSOR-PARITY.md, Phase 1 budgets), measured in Node on this machine:
// medians of N runs after a warm-up. Browsers are measured by the browser tests, not here. `node measure-agent.mjs`.
import { readFile } from "node:fs/promises";
import { gzipSync } from "node:zlib";
import { memoryBacking, openStore } from "./store.mjs";
import { onDemandOf, openKernels } from "./kernel.mjs";
import { createVfs } from "./vfs.mjs";
import { ask, askAll } from "./agent-kernel.mjs";
import { buildPack } from "./agent-context.mjs";
import { createMemo } from "./agent-memo.mjs";
import { openBranch } from "./agent-branch.mjs";
import { agentTools } from "./agent-tools.mjs";
import { mcpTab } from "./agent-mcp.mjs";
import { newKeyPair } from "./mcp-frame.mjs";
import { bridgeCore } from "./mcp-bridge/bridge.mjs";

const at = (p) => new URL(p, import.meta.url);
const bytes = async (p) => new Uint8Array(await readFile(at(p)));
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };
async function time(n, fn) { for (let i = 0; i < 3; i += 1) await fn(i); const xs = []; for (let i = 0; i < n; i += 1) { const t = performance.now(); await fn(i); xs.push(performance.now() - t); } return median(xs); }

const pinned = JSON.parse(await readFile(at("kernels/kernel.json"), "utf8"));
const kernels = await openKernels({ holoBytes: await bytes(pinned.holo), pin: pinned.blake3, sha256: pinned.sha256, vectors: pinned.vectors, onDemand: onDemandOf(pinned, (p) => bytes(p)) });
const agentPin = pinned.onDemand.find((k) => k.name === "agent");
const holo = await bytes(agentPin.holo);
const t0 = performance.now();
await ask(kernels, "egress", { host: "granted", scheme: "https", cors: "yes", relay: "none", pack: "open" });
const firstAsk = performance.now() - t0;

const out = {};
out["agent kernel holo, raw / gzip bytes"] = `${holo.length} / ${gzipSync(holo, { level: 9 }).length}`;
out["agent kernel open at its first word (ms)"] = firstAsk.toFixed(0);
{
  const spec = JSON.parse(await readFile(at("test/specs/model.json"), "utf8"));
  let lines = [[]];
  for (const f of spec.fields) lines = lines.flatMap((l) => f.values.map((v) => [...l, v]));
  const t = performance.now();
  for (const l of lines) await kernels.model.decide(l.join(" "));
  out[`a decision never asked before, mean over all ${lines.length} model requests (ms)`] = ((performance.now() - t) / lines.length).toFixed(3);
}
out["one agent-kernel decision, repeated (answers kept by the kernel module), p50 (ms)"] = (await time(200, () => ask(kernels, "tool", { granted: "yes", live: "yes", signed: "yes", bound: "yes", scoped: "yes", effect: "read", allowed: "write", offline: "no", tainted: "no", consent: "none", machine: "no" }))).toFixed(3);
out["20 tool calls decided at once, p50 (ms)"] = (await time(50, () => askAll(kernels, Array.from({ length: 20 }, () => ["tool", { granted: "yes", live: "yes", signed: "yes", bound: "yes", scoped: "yes", effect: "write", allowed: "write", offline: "no", tainted: "no", consent: "none", machine: "no" }])))).toFixed(2);

const live = createVfs();
live.fs.mkdir("/workspace/src", { recursive: true });
for (let i = 0; i < 180; i += 1) live.fs.writeFile(`/workspace/src/f${i}.js`, `export const v${i} = ${"x".repeat(2000)};\n`);
// A Prism project: an agent writes only its LexLean modules (HK-71), so the 20 files written below are modules.
live.fs.writeFile("/workspace/prism.toml", "[app]\nname = \"measure\"\n");
for (let i = 0; i < 20; i += 1) live.fs.writeFile(`/workspace/src/M${i}.lex.tex`, `definition v${i} = ${"x".repeat(2000)};\n`);
const items = Array.from({ length: 50 }, (_, i) => ({ path: `src/f${i}.js` }));
out["context pack of 50 files (100 KB), p50 (ms)"] = (await time(30, () => buildPack({ kernels, fs: live.fs, items }))).toFixed(1);

const store = openStore(memoryBacking(new Map()), kernels);
let n = 0;
out["20-file write on a branch plus its checkpoint, p50 (ms)"] = (await time(20, async () => {
  const b = await openBranch({ kernels, store, live, session: `m${n++}` });
  for (let i = 0; i < 20; i += 1) await b.write(`src/M${i}.lex.tex`, `changed ${n} ${i}\n`);
  await b.checkpoint();
})).toFixed(1);
const b = await openBranch({ kernels, store, live, session: "restore" });
for (let i = 0; i < 20; i += 1) await b.write(`src/M${i}.lex.tex`, `changed ${i}\n`);
await b.checkpoint();
out["restore a checkpoint (200 files), p50 (ms)"] = (await time(20, () => b.restore(0))).toFixed(1);

const memo = createMemo({ kernels });
await memo.run("suggestion", { k: 1 }, async () => "x");
out["memo hit, p50 (ms)"] = (await time(200, () => memo.get("suggestion", { k: 1 }))).toFixed(3);

const tools = agentTools({ kernels, branch: b, store });
const tab = mcpTab({ kernels, tools, keys: await newKeyPair(), pairings: (() => { const m = new Map(); return { get: async (k) => m.get(k), set: async (k, v) => { m.set(k, v); } }; })(), approve: async () => ({ allowed: "write" }) });
const core = await bridgeCore({ keys: await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, ["sign", "verify"]) });
const a = new EventTarget(), c = new EventTarget();
Object.assign(a, { send: (t) => queueMicrotask(() => c.dispatchEvent(Object.assign(new Event("message"), { data: t }))), close() {} });
Object.assign(c, { send: (t) => queueMicrotask(() => a.dispatchEvent(Object.assign(new Event("message"), { data: t }))), close() {} });
c.addEventListener("message", (e) => core.onTabText(e.data));
tab.attach(a); await core.attachTab(c);
let id = 0;
out["MCP call round trip, signed both ways (read_file), p50 (ms)"] = (await time(50, () => core.handleMcp({ jsonrpc: "2.0", id: ++id, method: "tools/call", params: { name: "read_file", arguments: { path: "src/f1.js" } } }))).toFixed(2);

console.log(`Node ${process.version}, ${process.platform}, one machine, medians after 3 warm-up runs:`);
for (const [k, v] of Object.entries(out)) console.log(`  ${k}: ${v}`);
process.exit(0);
