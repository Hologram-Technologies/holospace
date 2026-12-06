// Node in the tab, in Chromium, Firefox and WebKit, through @holospace/api, under the shell page's own Content
// Security Policy: a CommonJS program and an ES module program (blob: modules there, which a test in Node cannot
// reach), each with what test/node.test.mjs and test/esm.test.mjs hold to Node, and a write that reaches the tree.
import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, join, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";

const moduleAt = process.env.PLAYWRIGHT_MODULE ?? join(execSync("npm root -g", { encoding: "utf8" }).trim(), "playwright", "index.mjs");
const playwright = await import(pathToFileURL(moduleAt).href);
const root = fileURLToPath(new URL("../", import.meta.url));
const types = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".wasm": "application/wasm" };
const policy = /<meta http-equiv="Content-Security-Policy" content="[^"]+">/.exec(await readFile(join(root, "console.html"), "utf8"))[0];
const server = createServer(async (request, response) => {
  try {
    const pathname = new URL(request.url, "http://localhost").pathname;
    if (pathname === "/node.html") { response.setHeader("content-type", types[".html"]); return response.end(`<!doctype html>${policy}<meta charset="utf-8"><title>node</title>`); }
    const path = resolve(root, "." + pathname);
    assert.ok(path.startsWith(root.endsWith(sep) ? root : root + sep));
    response.setHeader("content-type", types[extname(path)] ?? "application/octet-stream");
    response.end(await readFile(path));
  } catch { response.writeHead(404).end(); }
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
test.after(() => server.close());

for (const name of (process.env.BROWSERS ?? "chromium,firefox,webkit").split(",")) {
  test(`${name}: node runs CommonJS and ES modules in the tab, as Node does; npm start serves HTTP the page and another process reach`, async (t) => {
    const browser = await playwright[name].launch();
    try {
      const page = await browser.newPage();
      const errors = [];
      page.on("pageerror", (error) => errors.push(String(error)));
      await page.goto(`http://127.0.0.1:${server.address().port}/node.html`);
      const out = await page.evaluate(async () => {
        const { WebContainer } = await import("./api.mjs");
        const c = await WebContainer.boot();
        await c.mount({
          "cjs.js": { file: { contents: `const { join } = require("path").posix; const { Transform } = require("stream"); require("fs").writeFileSync("made.txt", "by node"); const t = new Transform({ transform(c, _e, cb) { cb(null, c.toString().toUpperCase()); } }); t.on("data", (d) => console.log(join("a", "b"), d.toString())); t.end("stream");` } },
          "main.mjs": { file: { contents: `import greet, { twice } from "./lib.mjs"; import cjs from "./counter.cjs"; import { posix } from "node:path"; const lazy = await import("./lazy.mjs"); console.log(greet("tab"), twice(21), cjs.count, posix.basename("/x/y.js"), lazy.default, import.meta.url.endsWith("/main.mjs"));` } },
          "lib.mjs": { file: { contents: `export const twice = (x) => x * 2; export default (who) => "hello " + who;` } },
          "counter.cjs": { file: { contents: `exports.count = 3;` } },
          "lazy.mjs": { file: { contents: `export default "lazy";` } },
          "parent.js": { file: { contents: `const { execFile } = require("child_process"); execFile("node", ["kid.js", "hi"], (e, out) => console.log("parent got", out.trim(), require("fs").readFileSync("kid.txt", "utf8")));` } },
          "kid.js": { file: { contents: `require("fs").writeFileSync("kid.txt", "from the kid"); console.log("kid says", process.argv[2]);` } },
          "threads.js": { file: { contents: `const { Worker } = require("worker_threads"); const w = new Worker("const { parentPort, workerData } = require('worker_threads'); parentPort.postMessage(workerData * 2);", { eval: true, workerData: 21 }); w.on("message", (m) => console.log("from a worker", m)); w.on("exit", (c) => console.log("worker exit", c));` } },
          // A package that finds itself in a worker listens for messages (prismjs, under Astro, JSON.parses them): it must
          // never be handed the runtime's own, which a child process's output brings in.
          "shy.js": { file: { contents: `let handed = 0; if (typeof WorkerGlobalScope !== "undefined" && typeof addEventListener === "function") addEventListener("message", () => { handed += 1; }); require("child_process").execFile("node", ["kid.js", "again"], (e, out) => console.log("shy got", out.trim(), "handed", handed));` } },
        });
        const run = async (args) => { const p = await c.spawn("node", args); let text = ""; await p.output.pipeTo(new WritableStream({ write(d) { text += d; } })); return [await p.exit, text]; };
        const started = performance.now();
        const cjs = await run(["cjs.js"]);
        const first = performance.now() - started;
        const esm = await run(["main.mjs"]);
        const family = await run(["parent.js"]);
        const shy = await run(["shy.js"]);
        const threads = await run(["threads.js"]);
        const made = await c.fs.readFile("made.txt", "utf-8");
        // The network: a server started by npm start, announced, reached by the page and by another process.
        await c.mount({
          "package.json": { file: { contents: JSON.stringify({ name: "web", version: "1.0.0", scripts: { start: "node server.js" } }) } },
          "server.js": { file: { contents: `require("http").createServer((req, res) => res.end("served " + req.method + " " + req.url)).listen(3000);` } },
          "client.js": { file: { contents: `require("http").get("http://localhost:3000/from-node", (res) => { let t = ""; res.on("data", (d) => { t += d; }); res.on("end", () => console.log(res.statusCode, t)); });` } },
        });
        const ready = new Promise((resolve) => c.on("server-ready", (port, url) => resolve([port, url])));
        const server = await c.spawn("npm", ["start"]);
        const announced = await ready;
        const fetched = await (await c.holospace.fetch(3000, "/from-page")).text();
        const client = await run(["client.js"]);
        server.kill();
        const network = { announced, fetched, client, stopped: await server.exit };
        // jsh: a pipeline of node processes, a redirection, a background job and wait.
        const sh = await c.spawn("jsh", ["-c", `node -e "setTimeout(() => console.log('late'), 50)" & echo a b | node -e "process.stdin.on('data', (d) => process.stdout.write(String(d).toUpperCase()))" > up.txt; wait; cat up.txt`]);
        let shOut = "";
        await sh.output.pipeTo(new WritableStream({ write(d) { shOut += d; } }));
        network.jsh = [await sh.exit, shOut];
        // A child at process.execPath, written to as soon as spawn() returns: every byte reaches it, in order.
        await c.mount({
          "echo.mjs": { file: { contents: `let n = 0; process.stdin.on("data", (d) => { n += d.length; process.stdout.write(d); }); process.stdin.on("end", () => process.stderr.write("got " + n));` } },
          "parent.mjs": { file: { contents: `import { spawn } from "node:child_process"; import { createHash } from "node:crypto"; const child = spawn(process.execPath, ["echo.mjs"], { stdio: ["pipe", "pipe", "pipe"] }); const sent = createHash("sha256"), got = createHash("sha256"); let err = "", n = 0; child.stdout.on("data", (d) => { got.update(d); n += d.length; }); child.stderr.on("data", (d) => { err += d; }); for (let i = 0; i < 60; i += 1) { const chunk = new Uint8Array(1 + ((i * 7919) % 70000)).map((_, k) => (k * 31 + i) & 255); sent.update(chunk); child.stdin.write(chunk); } child.stdin.end(); const code = await new Promise((r) => child.on("close", r)); console.log(JSON.stringify({ code, whole: sent.digest("hex") === got.digest("hex") && err === "got " + n }));` } },
        });
        const piped = await run(["parent.mjs"]);
        c.teardown();
        return { cjs, esm, family, shy, threads, made, first, network, piped };
      });
      t.diagnostic(`${name}: first node run ${Math.round(out.first)} ms (the runtime kernel opened on the way)`);
      assert.deepEqual(out.cjs, [0, "a/b STREAM\r\n"]);
      assert.deepEqual(out.esm, [0, "hello tab 42 3 y.js lazy true\r\n"]);
      assert.equal(out.made, "by node");
      assert.deepEqual(out.threads, [0, "from a worker 42\r\nworker exit 0\r\n"], "a worker_threads Worker in a Web Worker of its own");
      assert.deepEqual(out.family, [0, "parent got kid says hi from the kid\r\n"], "a child process in a worker of its own; the parent reads what it wrote");
      assert.deepEqual(out.shy, [0, "shy got kid says again handed 0\r\n"], "a program's message listener is never handed the runtime's messages");
      assert.deepEqual(out.network, { announced: [3000, "http://localhost:3000"], fetched: "served GET /from-page", client: [0, "200 served GET /from-node\r\n"], stopped: 143, jsh: [0, "late\r\nA B\r\n"] });
      assert.deepEqual(out.piped, [0, '{"code":0,"whole":true}\r\n'], "a child's stdin, written before it started, arrives whole");
      assert.deepEqual(errors, []);
    } finally { await browser.close(); }
  });
}
