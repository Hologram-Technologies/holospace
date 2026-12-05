// A prefix's KV state, kept by κ, in the page (docs/Q-COMPUTE.md): the local Tab model (Qwen2.5-Coder-0.5B Q4_0 on
// wllama 4.0.0, every file pinned) reads a long stable prefix once; a request that starts with it is then answered
// from the slot, and after a reload (a new engine, a new memo, the same store) from the state restored by κ, admitted
// by the memo word and re-hashed by the store. The answer is the same greedy completion every way, so the restored
// state is the one the prefix makes. Measured per engine: time to the first token cold, held and restored.
// Needs the files in test/.models (agent-local.browser.test.mjs says which); MODELS=0 skips.
import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import { existsSync } from "node:fs";
import { open, readFile, stat } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, join, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";

const skip = process.env.MODELS === "0" || !existsSync(new URL("./.models/Qwen2.5-Coder-0.5B-Q4_0.gguf", import.meta.url)) ? "MODELS=0 or no test/.models" : false;
const moduleAt = process.env.PLAYWRIGHT_MODULE ?? join(execSync("npm root -g", { encoding: "utf8" }).trim(), "playwright", "index.mjs");
const playwright = await import(pathToFileURL(moduleAt).href);
const root = fileURLToPath(new URL("../", import.meta.url));
const models = fileURLToPath(new URL("./.models/", import.meta.url));
const SOURCE = { "Qwen2.5-Coder-0.5B-Q4_0.gguf": "Qwen2.5-Coder-0.5B-Q4_0.gguf", "index.js": "wllama.index.js", "wllama.wasm": "wllama.wasm", "wllama-compat.wasm": "wllama-compat.wasm" };
const server = createServer(async (request, response) => {
  try {
    const pathname = new URL(request.url, "http://localhost").pathname;
    if (pathname === "/prefix-test.html") { response.setHeader("content-type", "text/html"); return response.end("<!doctype html><meta charset=\"utf-8\"><title>prefix</title>"); }
    if (pathname.startsWith("/source/")) {
      const file = join(models, SOURCE[pathname.slice(8)]);
      const size = (await stat(file)).size;
      const [, a, b] = /bytes=(\d+)-(\d+)/.exec(request.headers.range ?? `bytes=0-${size - 1}`);
      const length = Number(b) - Number(a) + 1;
      const buf = Buffer.alloc(length);
      const h = await open(file); await h.read(buf, 0, length, Number(a)); await h.close();
      response.writeHead(206, { "content-type": "application/octet-stream", "content-range": `bytes ${a}-${b}/${size}` });
      return response.end(buf);
    }
    const path = resolve(root, "." + pathname);
    assert.ok(path.startsWith(root.endsWith(sep) ? root : root + sep));
    response.setHeader("content-type", { ".mjs": "text/javascript", ".js": "text/javascript", ".wasm": "application/wasm", ".json": "application/json" }[extname(path)] ?? "application/octet-stream");
    response.end(await readFile(path));
  } catch { response.writeHead(404).end(); }
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const host = `127.0.0.1:${server.address().port}`;
test.after(() => server.close());

for (const name of (process.env.BROWSERS ?? "chromium,firefox,webkit").split(",")) {
  test(`${name}: a long prefix is read once, then held, then restored by κ after a reload, with the same answer`, { skip, timeout: 1_800_000 }, async () => {
    const browser = await playwright[name].launch();
    try {
      const page = await browser.newPage();
      await page.goto(`http://${host}/prefix-test.html`);
      const out = await page.evaluate(async () => {
        const { onDemandOf, openKernels } = await import("./kernel.mjs");
        const bytes = async (p) => new Uint8Array(await (await fetch(p)).arrayBuffer());
        const pinned = await (await fetch("kernels/kernel.json")).json();
        const kernels = await openKernels({ holoBytes: await bytes(pinned.holo), pin: pinned.blake3, sha256: pinned.sha256, vectors: pinned.vectors, onDemand: onDemandOf(pinned, bytes) });
        const { memoryBacking, openStore } = await import("./store.mjs");
        const { createMemo } = await import("./agent-memo.mjs");
        const { openLocalTab } = await import("./agent-local.mjs");
        const backing = memoryBacking(new Map());
        const at = (url) => (url.startsWith("models/") ? url : url.includes("wllama-compat") ? "source/wllama-compat.wasm" : `source/${url.split("/").pop()}`);
        const fetchVia = (url, init) => fetch(at(url), init);
        // The stable prefix: a real source file of this repository, about 1,500 tokens.
        const head = (await (await fetch("agent-providers.mjs")).text()).slice(0, 5200);
        const text = `<|fim_prefix|>${head}`;
        const prompt = `${text}\n/** The number of providers above. */\nexport const COUNT = <|fim_suffix|>;\n<|fim_middle|>`;
        const open = async () => (await openLocalTab({ kernels, store: openStore(backing, kernels), fetch: fetchVia, approval: true, memo: createMemo({ kernels }), context: 4096 })).engine;
        const r = {};
        let e = await open();
        const cold = await e.complete({ prompt, maxTokens: 8 });
        r.cold = cold.firstTokenMs; r.coldText = cold.text;
        e = (await e.exit(), await open()); // an engine whose slot holds nothing
        let t = performance.now();
        r.prime = await e.ready(text); r.primeMs = performance.now() - t;
        const held = await e.complete({ prompt, maxTokens: 8 });
        r.held = held.firstTokenMs; r.heldText = held.text;
        await e.exit();
        e = await open(); // a reload: a new engine and a new memo over the same store
        t = performance.now();
        r.restore = await e.ready(text); r.restoreMs = performance.now() - t;
        const restored = await e.complete({ prompt, maxTokens: 8 });
        r.restored = restored.firstTokenMs; r.restoredText = restored.text;
        r.threads = e.stats.threads; r.gpu = e.stats.gpu;
        await e.exit();
        return r;
      });
      assert.equal(out.prime, "primed");
      assert.equal(out.restore, "restored", "after a reload the state comes back by κ");
      assert.equal(out.heldText, out.coldText, "the held slot gives the cold answer");
      assert.equal(out.restoredText, out.coldText, "the restored state gives the cold answer");
      const s = (ms) => `${(ms / 1000).toFixed(2)} s`;
      console.log(`# ${name} (${out.threads} thread${out.threads === 1 ? "" : "s"}, gpu ${out.gpu}): first token cold ${s(out.cold)}, held ${s(out.held)}, restored after reload ${s(out.restored)} (restore ${s(out.restoreMs)}, prime ${s(out.primeMs)}); answer ${JSON.stringify(out.coldText)}`);
    } finally { await browser.close(); }
  });
}
