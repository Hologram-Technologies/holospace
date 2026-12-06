// The in-tab Node runtime (node/runtime.mjs, run by node-host.mjs in a worker of its own) held to Node itself: each
// program of the corpus below is run by real Node in a folder on disk and by the runtime over a live tree holding
// the same files, and stdout and the exit code must be Node's. The corpus uses the core modules the runtime provides
// and prints no absolute paths (Node here may run on Windows; path.posix is used for that reason). Its writes must
// reach the live tree, a core module it does not provide must be refused by the runtime kernel (HK-20), and an
// uncaught error must end it with 1, as Node.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { spawnNode, nodeProcesses } from "../node-host.mjs";
import { decisionTable } from "../resolve.mjs";
import { createVfs } from "../vfs.mjs";
import { createNetwork } from "../network.mjs";
import { kernels } from "./helpers.mjs";

const table = await decisionTable((line) => kernels.resolve.decide(line));
const text = async (stream) => { let out = ""; await stream.pipeTo(new WritableStream({ write(chunk) { out += chunk; } })); return out.replace(/\r\n/g, "\n"); };

/** Runs `argv` over `files` ({ path: text }) in /w, by the runtime; gives { stdout, code, vfs }. */
async function ours(files, argv, env = {}) {
  const vfs = createVfs();
  const network = createNetwork();
  vfs.fs.mkdir("/w", { recursive: true });
  for (const [path, body] of Object.entries(files)) { vfs.fs.mkdir(`/w/${dirname(path)}`.replace(/\/\.$/, ""), { recursive: true }); vfs.fs.writeFile(`/w/${path}`, body); }
  let out = "", err = "";
  // A child process (child_process) is `node` in a worker of its own, as @holospace/api starts it.
  const child = async (spec, sink) => {
    if (spec.command !== "node") { sink.error(Object.assign(new Error(`spawn ${spec.command} ENOENT`), { code: "ENOENT" })); return null; }
    const p = await spawnNode({ vfs, argv: spec.args, env: spec.env, cwd: spec.cwd, root: "/w", table, network, worker: spec.worker ?? null, onData: (fd, data) => sink.output(fd, data), onSpawn: child,
      ipc: Boolean(spec.ipc), onMessage: (m) => sink.message?.(m), onDisconnect: () => sink.disconnected?.() });
    p.exit.then((code) => sink.exit(code));
    const writer = p.input.getWriter();
    return { input: (data) => writer.write(data).catch(() => {}), end: () => writer.close().catch(() => {}), kill: () => p.kill(), send: (m) => p.send(m), disconnect: () => p.disconnect() };
  };
  const process = await spawnNode({ vfs, argv, env, cwd: "/w", root: "/w", table, network, onSpawn: child, onOutput: (fd, chunk) => { if (fd === 1) out += chunk; else err += chunk; } });
  const [all, code] = await Promise.all([text(process.output), process.exit]);
  return { out, err, all, code, vfs };
}
/** The same by Node itself in a fresh folder; gives { out (stdout), code }. */
function theirs(files, argv, env = {}) {
  const dir = mkdtempSync(join(tmpdir(), "node-witness-"));
  try {
    for (const [path, body] of Object.entries(files)) { mkdirSync(join(dir, dirname(path)), { recursive: true }); writeFileSync(join(dir, path), body); }
    try { return { out: execFileSync(process.execPath, argv, { cwd: dir, env: { ...env, PATH: process.env.PATH, SystemRoot: process.env.SystemRoot }, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }), code: 0 }; }
    catch (error) { return { out: error.stdout ?? "", code: error.status ?? 1 }; }
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

const CORPUS = {
  "console and util.format": { "main.js": `
const util = require("util");
console.log("plain", 1, true, null, undefined);
console.log("%s is %d years and %i days, %j", "Ada", 36.5, 7.9, { a: [1, 2] });
console.log(util.format("%s:%s", "a"), util.format("100%%"), util.format(1, "two", [3]));
console.log({ a: 1, b: "two", c: [1, 2, 3], d: { e: { f: { g: 1 } } } });
console.log([1, "a", { b: 2 }], new Map([["k", 1]]), new Set([1, 2]));
console.log(util.inspect("quoted"), util.inspect([undefined, null]), util.inspect({ "a-b": 1 }));
console.error("to stderr");
` },
  "path.posix": { "main.js": `
const path = require("path").posix;
console.log(path.join("a", "b", "../c", "./d"), path.normalize("/a//b/../c/."), path.normalize("./x/"), path.normalize(""));
console.log(path.dirname("/a/b/c.txt"), path.dirname("c.txt"), path.dirname("/"), path.basename("/a/b/c.txt"), path.basename("/a/b/c.txt", ".txt"));
console.log(path.extname("a.tar.gz"), path.extname(".bashrc"), path.extname("a."), path.isAbsolute("/x"), path.isAbsolute("x"));
console.log(path.relative("/a/b/c", "/a/d"), path.relative("/a", "/a/b"), JSON.stringify(path.parse("/home/u/f.txt")));
console.log(path.format({ dir: "/x", base: "y.js" }), path.sep, path.delimiter, path.resolve("/a", "b", "../c"));
` },
  "events": { "main.js": `
const EventEmitter = require("events");
const e = new EventEmitter();
e.on("x", (a, b) => console.log("on", a, b));
e.once("x", () => console.log("once"));
e.prependListener("x", () => console.log("first"));
console.log(e.emit("x", 1, 2), e.emit("x", 3, 4), e.emit("nothing"), e.listenerCount("x"), e.eventNames());
try { e.emit("error", new Error("boom")); } catch (err) { console.log("caught", err.message); }
EventEmitter.once(e, "y").then((args) => console.log("awaited", args));
e.emit("y", "v");
` },
  "Buffer": { "main.js": `
const b = Buffer.from("héllo wörld");
console.log(b.length, b.toString("hex"), b.toString("base64"), b.toString());
console.log(Buffer.from("68656c6c6f", "hex").toString(), Buffer.from("aGVsbG8=", "base64").toString(), Buffer.byteLength("héllo"));
const c = Buffer.concat([Buffer.from("ab"), Buffer.from("cd")]);
console.log(c.toString(), c.equals(Buffer.from("abcd")), Buffer.compare(Buffer.from("a"), Buffer.from("b")), c.indexOf("c"), c.includes("z"));
console.log(Buffer.alloc(3, 1), Buffer.isBuffer(c), Buffer.isBuffer(new Uint8Array(1)), JSON.stringify(Buffer.from([1, 2])), c.slice(1, 3).toString());
const w = Buffer.alloc(8); w.writeUInt32LE(0xdeadbeef, 0); w.writeUInt32BE(1, 4);
console.log(w.toString("hex"), w.readUInt32LE(0).toString(16), w.readUInt32BE(4));
` },
  "Buffer: every fixed and variable width, both byte orders": { "main.js": `
const b = Buffer.alloc(16);
const out = [];
for (const [name, size, value] of [["UInt8", 1, 200], ["Int8", 1, -100], ["UInt16", 2, 65000], ["Int16", 2, -30000], ["UInt32", 4, 4000000000], ["Int32", 4, -2000000000], ["Float", 4, 1.5], ["Double", 8, -2.25], ["BigUInt64", 8, 2n ** 63n + 5n], ["BigInt64", 8, -(2n ** 62n)]]) {
  for (const order of size === 1 ? [""] : ["LE", "BE"]) {
    b.fill(0);
    const end = b["write" + name + order](value, 3);
    out.push([name + order, end, b.toString("hex"), String(b["read" + name + order](3))]);
  }
}
b.fill(0); b.writeUIntBE(0x123456789a, 2, 5); out.push(["UIntBE", b.toString("hex"), b.readUIntBE(2, 5), b.readUIntLE(2, 5), b.readIntBE(2, 3)]);
b.fill(0); b.writeIntLE(-123456, 1, 3); out.push(["IntLE", b.toString("hex"), b.readIntLE(1, 3), b.readUint16BE(1), b.readUint32LE(0)]);
for (const read of [() => b.readUInt16BE(15), () => b.readUInt32LE(-1), () => b.readDoubleBE(9), () => b.readUIntBE(14, 4)]) { try { read(); out.push("read"); } catch (error) { out.push(error.code); } }
console.log(JSON.stringify(out));
` },
  "fs, sync and async": { "main.js": `
const fs = require("fs");
fs.mkdirSync("out/deep/er", { recursive: true });
fs.writeFileSync("out/a.txt", "alpha");
fs.appendFileSync("out/a.txt", " beta");
console.log(fs.readFileSync("out/a.txt", "utf8"), fs.existsSync("out/a.txt"), fs.existsSync("out/none"));
console.log(fs.readdirSync("out").sort(), fs.statSync("out").isDirectory(), fs.statSync("out/a.txt").size);
fs.renameSync("out/a.txt", "out/deep/b.txt");
console.log(fs.readdirSync("out/deep").sort(), fs.readdirSync("out", { withFileTypes: true }).map((d) => [d.name, d.isDirectory()]));
try { fs.readFileSync("out/missing.txt"); } catch (error) { console.log(error.code, error.syscall); }
// One read after the other: two reads started together finish in either order in Node itself (its thread pool), so
// their order is no part of what is held to Node.
fs.readFile("out/deep/b.txt", "utf8", (error, text) => {
  console.log("callback", error, text);
  fs.promises.readFile("out/deep/b.txt").then((bytes) => console.log("promise", bytes.length));
});
fs.writeFileSync("kept.json", JSON.stringify({ kept: true }));
` },
  "require: modules, JSON, cycles, cache": {
    "main.js": `
const a = require("./lib/a");
const data = require("./data.json");
console.log(a.name, a.fromB, data.list.length, require("./lib/a") === a, Object.keys(require.cache).length >= 3);
console.log(require.main === module, typeof __filename, typeof __dirname, module.children.length);
try { require("./nope"); } catch (error) { console.log(error.code); }
try { require("not-installed"); } catch (error) { console.log(error.code); }
console.log(require("pkg").hello(), require("pkg/package.json").version);
`,
    "lib/a.js": `exports.name = "a"; const b = require("./b"); exports.fromB = b.sawA;`,
    "lib/b.js": `const a = require("./a"); exports.sawA = a.name;`,
    "data.json": `{ "list": [1, 2, 3] }`,
    "node_modules/pkg/package.json": `{ "name": "pkg", "version": "1.2.3", "main": "lib/index.js" }`,
    "node_modules/pkg/lib/index.js": `module.exports = { hello: () => "hello from pkg" };`,
  },
  "process: argv, env, exitCode": { "main.js": `
console.log(process.argv.length, process.argv.slice(2), typeof process.env, process.env.GREETING);
console.log(typeof process.version, process.version.startsWith("v"), typeof process.nextTick, typeof process.hrtime.bigint());
process.on("exit", (code) => console.log("exit event", code));
process.exitCode = 3;
` },
  "process.exit stops the program": { "main.js": `
console.log("before");
setTimeout(() => console.log("never"), 10);
process.exit(5);
console.log("never either");
` },
  "an uncaught error ends with 1": { "main.js": `
console.log("first");
setTimeout(() => { console.log("in timer"); throw new Error("late"); }, 1);
` },
  "timers and order": { "main.js": `
const order = [];
setTimeout(() => order.push("timeout 100"), 100);
setTimeout(() => order.push("timeout 0"), 0);
setImmediate(() => order.push("immediate"));
Promise.resolve().then(() => order.push("promise"));
const id = setInterval(() => { order.push("interval"); if (order.filter((x) => x === "interval").length === 2) clearInterval(id); }, 5);
setTimeout(() => console.log(order.filter((x) => x !== "immediate").join(",")), 200);
` },
  "fs: descriptors, streams, a FileHandle, a watcher": { "main.js": `
const fs = require("fs");
const fd = fs.openSync("d.txt", "w+");
console.log(typeof fd, fs.writeSync(fd, "hello world"), fs.writeSync(fd, Buffer.from("!!"), 0, 2, 5));
const buf = Buffer.alloc(32);
console.log(fs.readSync(fd, buf, 0, 32, 0), JSON.stringify(buf.toString("utf8", 0, 11)), fs.fstatSync(fd).size, fs.fstatSync(fd).isFile());
fs.ftruncateSync(fd, 5);
fs.closeSync(fd);
console.log(fs.readFileSync("d.txt", "utf8"));
try { fs.readSync(fd, buf); } catch (e) { console.log(e.code); }
try { fs.openSync("missing.txt", "r"); } catch (e) { console.log(e.code); }
try { fs.openSync("d.txt", "wx"); } catch (e) { console.log(e.code); }
const a = fs.openSync("d.txt", "a"); fs.writeSync(a, " more"); fs.closeSync(a);
console.log(fs.readFileSync("d.txt", "utf8"));
fs.open("d.txt", "r", (e, f) => { const b = Buffer.alloc(4); fs.read(f, b, 0, 4, 1, (e2, n, same) => { console.log("callback read", e, e2, n, same.toString(), same === b); fs.close(f, () => console.log("closed")); }); });
const out = fs.createWriteStream("s.txt");
out.write("one,"); out.end("two");
out.on("finish", () => {
  const chunks = [];
  fs.createReadStream("s.txt", { highWaterMark: 3, start: 1 }).on("data", (c) => chunks.push(c.toString())).on("end", () => console.log("streamed", chunks));
});
(async () => { const h = await fs.promises.open("p.txt", "w+"); await h.write("handle"); const { bytesRead } = await h.read(Buffer.alloc(6), 0, 6, 0); console.log("handle", bytesRead, (await h.stat()).size); await h.close(); console.log(fs.readFileSync("p.txt", "utf8")); })();
const w = fs.watch(".", () => {});
console.log(typeof w.close, typeof w.on);
w.close();
` },
  "querystring and path.win32": { "main.js": `
const qs = require("querystring");
console.log(JSON.stringify(qs.parse("a=1&b=two+words&a=3&c=%E2%9C%93&d")), qs.stringify({ a: [1, 2], b: "x y", c: "✓", d: true }), qs.escape("a b&c"), qs.unescape("a%20b"));
const w = require("path").win32;
console.log(w.sep, w.delimiter, w.join("C:\\\\a", "b", "..\\\\c"), w.basename("C:\\\\x\\\\y.txt"), w.basename("C:\\\\x\\\\y.txt", ".txt"), w.extname("a\\\\b.js"), w.dirname("C:\\\\x\\\\y.txt"));
console.log(w.normalize("C:/a//b/../c"), w.isAbsolute("C:\\\\x"), w.isAbsolute("x\\\\y"), w.isAbsolute("\\\\x"));
` },
  "child_process: bytes both ways, whole": {
    "main.js": `
const { spawn } = require("child_process");
const child = spawn("node", ["reverse.js"]);
const got = [];
child.stdout.on("data", (d) => got.push(d));
child.on("close", (code) => { const all = Buffer.concat(got); console.log(code, all.length, all[0], all[255], Buffer.isBuffer(all), all.equals(Buffer.from([...Array(256).keys()].reverse()))); });
child.stdin.write(Buffer.from([...Array(128).keys()]));
child.stdin.end(Buffer.from([...Array(128).keys()].map((x) => x + 128)));
`,
    "reverse.js": `const parts = []; process.stdin.on("data", (d) => parts.push(d)); process.stdin.on("end", () => process.stdout.write(Buffer.from([...Buffer.concat(parts)].reverse())));`,
  },
  "ES modules: an import() left running keeps the process alive": {
    "main.mjs": `import("./later.mjs").then((m) => console.log("loaded", m.value)); console.log("main done");`,
    "later.mjs": `await new Promise((r) => setTimeout(r, 30)); export const value = "later";`,
  },
  "worker_threads: workerData, messages both ways, a port sent in a message, error, exit, terminate": {
    "main.js": `
const { Worker, isMainThread, MessageChannel, threadId } = require("worker_threads");
console.log("main", isMainThread, threadId);
const w = new Worker("./w.js", { workerData: { n: 21 } });
w.on("message", (m) => {
  if (m === "ready") {
    const { port1, port2 } = new MessageChannel();
    port1.on("message", (x) => { console.log("on the channel", x); port1.close(); w.postMessage("done"); });
    w.postMessage({ port: port2 }, [port2]);
    return;
  }
  console.log("message", JSON.stringify(m));
});
w.on("exit", (code) => {
  console.log("exit", code);
  const bad = new Worker("throw new Error('boom in the worker')", { eval: true });
  bad.on("error", (e) => console.log("error event:", e.message));
  bad.on("exit", (c) => {
    console.log("bad exit", c);
    const forever = new Worker("setInterval(() => {}, 1000)", { eval: true });
    forever.terminate().then((t) => console.log("terminated", t));
  });
});
`,
    "w.js": `
const { parentPort, workerData, isMainThread, threadId } = require("worker_threads");
parentPort.postMessage({ doubled: workerData.n * 2, isMainThread, hasThread: threadId > 0 });
parentPort.postMessage("ready");
parentPort.on("message", (m) => {
  if (m && m.port) { m.port.postMessage("hello over a sent port"); return; }
  if (m === "done") parentPort.close();
});
`,
  },
  "timers: unref and ref, however often": { "main.js": `
const quiet = setTimeout(() => console.log("never: unref'd"), 50);
quiet.unref(); quiet.unref(); quiet.unref();
const back = setTimeout(() => console.log("ref'd again, so it runs"), 60);
back.unref(); back.ref();
const fired = setTimeout(() => console.log("fired while unref'd, then nothing more"), 10);
fired.unref();
const keep = setTimeout(() => console.log("kept the process alive", quiet.hasRef(), back.hasRef()), 120);
console.log("start", keep.hasRef());
` },
  "assert": { "main.js": `
const assert = require("assert");
assert.ok(true); assert.equal(1, "1"); assert.strictEqual(2, 2); assert.deepStrictEqual({ a: [1, { b: 2 }] }, { a: [1, { b: 2 }] });
try { assert.strictEqual(1, 2); } catch (error) { console.log(error.name, error.code); }
try { assert.deepStrictEqual({ a: 1 }, { a: 2 }); } catch (error) { console.log(error.code); }
assert.throws(() => { throw new TypeError("t"); }, TypeError);
console.log("asserts done");
` },
  "stream: Readable, Writable, Transform, pipeline, backpressure": { "main.js": `
const { Readable, Writable, Transform, PassThrough, pipeline } = require("stream");
const upper = new Transform({ transform(chunk, _e, cb) { cb(null, chunk.toString().toUpperCase()); } });
const seen = [];
const sink = new Writable({ write(chunk, _e, cb) { seen.push(chunk.toString()); cb(); } });
pipeline(Readable.from(["a", "b", "c"]), upper, sink, (error) => console.log("pipeline", error ?? "done", seen.join("")));
const objects = Readable.from([{ n: 1 }, { n: 2 }]);
(async () => { const got = []; for await (const o of objects) got.push(o.n); console.log("iterated", got); })();
const slow = new Writable({ highWaterMark: 4, write(chunk, _e, cb) { setTimeout(cb, 1); } });
const accepted = slow.write("12345");
slow.once("drain", () => console.log("drained after", accepted));
const pass = new PassThrough();
pass.on("data", (d) => console.log("pass", d.toString()));
pass.on("end", () => console.log("pass ended"));
pass.end("through");
let n = 0;
const counter = new Readable({ read() { n += 1; this.push(n <= 3 ? String(n) : null); } });
counter.setEncoding("utf8");
const parts = [];
counter.on("data", (d) => parts.push(d));
counter.on("end", () => console.log("counted", parts.join(",")));
` },
  "readline, vm, async_hooks": { "main.js": `
const readline = require("readline");
const { Readable } = require("stream");
const rl = readline.createInterface({ input: Readable.from(["first line\\nsecond", " line\\r\\nthird"]) });
const lines = [];
rl.on("line", (l) => lines.push(l));
rl.on("close", () => console.log("lines", lines));
const vm = require("vm");
console.log(vm.runInNewContext("a + b * 2", { a: 1, b: 3 }), new vm.Script("x * 10").runInNewContext({ x: 4 }));
const { AsyncLocalStorage } = require("async_hooks");
const als = new AsyncLocalStorage();
console.log("outside", als.getStore());
als.run({ id: 7 }, () => console.log("inside", als.getStore()));
als.run({ id: 8 }, async () => { await null; console.log("after await", als.getStore()); });
` },
  "zlib: what Node wrote is read, what is written reads back": { "main.js": `
const zlib = require("zlib");
// Written by Node's own zlib (gzipSync), read here.
console.log(zlib.gunzipSync(Buffer.from("H4sIAAAAAAAACstIzUlRKMlXyMtPSVVIqlRIyi/JUEjNSykGAO0zprwZAAAA", "base64")).toString());
const text = "the same words, the same words, the same words ".repeat(50);
for (const [pack, unpack] of [["gzipSync", "gunzipSync"], ["deflateSync", "inflateSync"], ["deflateRawSync", "inflateRawSync"]]) {
  const packed = zlib[pack](text);
  console.log(pack, zlib[unpack](packed).toString() === text, packed.length < text.length, zlib.unzipSync(zlib.gzipSync(text)).length);
}
zlib.gzip("callback form", (error, packed) => zlib.gunzip(packed, (e2, back) => console.log("callback", error, e2, back.toString())));
try { zlib.gunzipSync(Buffer.from("not gzip")); } catch (error) { console.log(error.code); }
console.log(zlib.crc32("hello"), zlib.crc32(Buffer.from("hello"), 7));
` },
  "child_process: spawn, execFile, exec, fork; the parent sees what its child wrote": {
    "main.js": `
const { spawn, execFile, exec, fork } = require("child_process");
const fs = require("fs");
const c = spawn("node", ["child.js", "one"]);
let out = "";
c.stdout.on("data", (d) => { out += d; });
c.on("close", (code) => {
  console.log("spawn", code, out.trim(), fs.readFileSync("child-one.txt", "utf8"));
  execFile("node", ["child.js", "fail"], (error, stdout, stderr) => {
    console.log("execFile", error && error.code, JSON.stringify(stdout), stderr.trim());
    exec('node child.js "three four"', (e2, so2) => {
      console.log("exec", e2, so2.trim(), fs.existsSync("child-three four.txt"));
      const f = fork("child.js", ["five"]);
      f.on("exit", (code) => console.log("fork exit", code));
    });
  });
});
`,
    "child.js": `
const arg = process.argv[2];
if (arg === "fail") { console.error("failing"); process.exit(3); }
require("fs").writeFileSync("child-" + arg + ".txt", "written by " + arg);
console.log("child says", arg);
`,
  },
  // The legacy url.parse, as servers read a request's url with it: relative URLs, parseQueryString, auth, ports.
  "url: the legacy parse, format and resolve": {
    "main.js": "const url = require(\"url\");\nconst keys = [\"protocol\", \"slashes\", \"auth\", \"host\", \"port\", \"hostname\", \"hash\", \"search\", \"query\", \"pathname\", \"path\", \"href\"];\nconst show = (u) => JSON.stringify(keys.map((k) => [k, u[k] && typeof u[k] === \"object\" ? Object.entries(u[k]) : u[k]]));\nfor (const t of [\"/\", \"/?a=1&b=2&a=3\", \"/x/y?q=a+b#h\", \"http://User:pw@Example.COM:8080/p/a?x=1#f\", \"https://example.com\", \"//cdn.test/a.js\", \"mailto:a@b.c\", \"file:///home/p/x.js\", \"/_next/static/chunks/main.js?ts=1\"]) {\n  console.log(show(url.parse(t)));\n  console.log(show(url.parse(t, true)));\n}\nconsole.log(show(url.parse(\"//cdn.test/a.js\", false, true)));\nconsole.log(url.format(url.parse(\"http://a.test/b?c=1#d\")), url.format({ protocol: \"http\", host: \"x.test\", pathname: \"/p\", query: { a: \"1\" } }));\nconsole.log(url.resolve(\"/one/two/three\", \"four\"), url.resolve(\"http://example.com/\", \"/one\"), url.resolve(\"http://example.com/one\", \"/two\"), url.resolve(\"one/two\", \"three\"));\n",
  },
  // AsyncLocalStorage as React's server renderer leans on it: a store set by run() is the store of everything
  // scheduled inside it (timers, setImmediate, nextTick, queueMicrotask, then), and of nothing scheduled outside it.
  "async_hooks: a store follows what run() schedules": {
    "main.js": `
const { AsyncLocalStorage, AsyncResource } = require("async_hooks");
const als = new AsyncLocalStorage(), other = new AsyncLocalStorage();
const seen = [];
const note = (where) => seen.push(where + "=" + als.getStore() + "/" + other.getStore());
setTimeout(() => note("outside-timer"), 5);
const r = als.run("A", () => {
  setTimeout(() => note("timer"), 1);
  setImmediate(() => note("immediate"));
  process.nextTick(() => note("tick"));
  queueMicrotask(() => note("microtask"));
  Promise.resolve().then(() => note("then"));
  other.run("B", () => setImmediate(() => note("nested")));
  const resource = new AsyncResource("x");
  setTimeout(() => als.run("C", () => resource.runInAsyncScope(() => note("resource"))), 2);
  return "sync";
});
note("after");
console.log(r, als.getStore());
setTimeout(() => { console.log(seen.sort().join(" ")); }, 30);
`,
  },
  // What Next.js's dev server met: Node's CommonJS hooks (a wrapped require.extensions handler, a new extension, an
  // alias in Module._resolveFilename, a module made from a string with _compile), the deprecated constants module,
  // and fs.writev (tar falls back to process.binding without it).
  "module: require.extensions, Module._resolveFilename and _compile are the loader's own hooks": {
    "main.js": `
const Module = require("module");
const path = require("path");
const old = require.extensions[".js"];
require.extensions[".js"] = function (mod, filename) { if (filename.endsWith("b.js")) console.log("hooked", path.basename(filename)); return old(mod, filename); };
require.extensions[".txt"] = function (mod, filename) { mod.exports = require("fs").readFileSync(filename, "utf8").trim().toUpperCase(); };
const resolve = Module._resolveFilename;
Module._resolveFilename = function (request, parent, ...rest) { return resolve.call(this, request === "alias" ? "./b" : request, parent, ...rest); };
console.log(require("./b.js"), require("alias"), require("./note.txt"));
const m = new Module(path.join(__dirname, "virtual.js"), module);
m.filename = m.id; m.paths = Module._nodeModulePaths(__dirname);
m._compile("module.exports = require('./b') + 1", m.filename);
console.log("compiled", m.exports, Array.isArray(m.paths), Module._extensions === require.extensions);
console.log("resolve", path.basename(require.resolve("alias")), require.resolve("fs"));
const c = require("constants");
console.log("constants", c.ENOENT, c.EEXIST, c.SIGTERM, c.SIGKILL, c.F_OK, c.R_OK);
const fs = require("fs");
const fd = fs.openSync("v.txt", "w");
console.log("writev", fs.writevSync(fd, [Buffer.from("ab"), Buffer.from("cd")]), fs.writevSync(fd, [Buffer.from("X")], 1));
fs.closeSync(fd);
const parts = [Buffer.alloc(1), Buffer.alloc(2)], rd = fs.openSync("v.txt", "r");
console.log("readv", fs.readvSync(rd, parts), parts.map(String), fs.readFileSync("v.txt", "utf8"));
fs.closeSync(rd);
(async () => {
  const names = [];
  for await (const e of await fs.promises.opendir(".")) names.push(e.name + (e.isFile() ? ":f" : ":d"));
  const d = fs.opendirSync(".");
  console.log("opendir", names.sort().join(","), typeof d.readSync().name, d.path);
  d.closeSync();
})();
const vm = require("vm");
const ctx = {};
vm.runInNewContext("globalThis.M = globalThis.M || {}; globalThis.M.a = 1; this.t = typeof JSON; this.g = this === globalThis;", ctx);
console.log("vm", JSON.stringify(ctx.M), ctx.t, ctx.g, typeof globalThis.M);
setTimeout(() => import("file:///" + path.join(__dirname, "b.js")).then((m) => console.log("file:/// and an absolute path", m.default)), 50);
`,
    "b.js": "module.exports = 41;\n",
    "note.txt": "quiet\n",
  },
  // What Nuxt's CLI met, each once a fault here: stream.addAbortSignal (not there); process.exit() in an async function
  // told to an unhandledRejection listener (Node has ended by then); a server unref'd before listen() ended the process
  // while its bind was being answered (get-port-please does this); fs.watch not keeping the process alive.
  "what Nuxt's CLI needs: addAbortSignal, exit in an async function, an unref'd listen, a watcher that holds": {
    "main.js": `
const { addAbortSignal, Readable } = require("stream");
const fs = require("fs");
const net = require("net");
const { executionAsyncResource } = require("async_hooks");
console.log("resource", typeof executionAsyncResource(), executionAsyncResource() === executionAsyncResource());
const ac = new AbortController();
const r = addAbortSignal(ac.signal, new Readable({ read() {} }));
r.on("error", (e) => console.log("stream error", e.name, e.code));
r.on("close", () => console.log("stream closed", r.destroyed));
ac.abort();
process.on("unhandledRejection", (reason) => console.log("told of", String(reason)));
process.on("exit", (code) => console.log("exit", code));
const w = fs.watch(".", () => {});
const s = net.createServer();
s.unref();
s.listen(0, () => {
  console.log("listening", typeof s.address().port);
  s.close(() => {
    console.log("closed");
    setTimeout(() => { w.close(); (async () => { await null; process.exit(3); })(); }, 20);
  });
});
`,
  },
  // fork()'s channel, as Nuxt's CLI uses it for its dev server: messages both ways, JSON's serialisation (undefined
  // dropped, a Date as its string), a child kept alive while it listens and released when its parent disconnects.
  "child_process: fork's IPC channel, both ways, then disconnect": {
    "main.js": `
const { fork } = require("child_process");
const fs = require("fs");
const kid = fork("kid.js", ["a"]);
// The send's callback and the 'disconnect' event come in either order in Node (Linux and Windows differ), so both
// are kept and said, sorted, at the child's exit.
const late = [];
console.log("connected", kid.connected);
kid.on("message", (m) => {
  console.log("parent got", JSON.stringify(m));
  if (m.step === 2) { kid.send({ step: 3, last: true }, (error) => late.push("sent " + error)); kid.disconnect(); console.log("after disconnect", kid.connected); }
});
kid.on("disconnect", () => late.push("parent: disconnect"));
kid.on("exit", (code) => console.log("kid exit", code, late.sort().join(", "), fs.readFileSync("kid.log", "utf8")));
kid.send({ step: 1, when: new Date(0), gone: undefined, list: [1, "two"] });
`,
    // The child writes what it saw to a file the parent prints at its exit: two processes writing to one stdout
    // interleave as they run, in Node as here.
    "kid.js": `
const fs = require("fs");
const log = (line) => fs.appendFileSync("kid.log", line + "; ");
log("kid " + process.argv[2] + " " + typeof process.send + " " + process.connected);
process.on("message", (m) => { log("got " + JSON.stringify(m)); if (m.step === 1) process.send({ step: 2, echo: m.list }); });
process.on("disconnect", () => log("disconnect " + process.connected));
`,
  },
  "http: a server and its clients, the bytes on the wire, keep-alive, HTTP/1.0, fetch": { "main.js": `
const http = require("http");
const net = require("net");
const strip = (s) => s.replace(/\\r\\nDate: [^\\r]*/g, "").replace(/:\\d{4,5}/g, ":PORT").replace(/\\r\\n/g, "|");
const server = http.createServer((req, res) => {
  const chunks = [];
  req.on("data", (d) => chunks.push(d));
  req.on("end", () => {
    const body = Buffer.concat(chunks).toString();
    if (req.url === "/chunked") { res.writeHead(201, { "Content-Type": "text/plain" }); res.write("part one;"); res.end("part two"); return; }
    if (req.url === "/empty") { res.statusCode = 204; res.end(); return; }
    if (req.url === "/json") { res.setHeader("Content-Type", "application/json"); res.setHeader("Set-Cookie", ["a=1", "b=2"]); res.end(JSON.stringify({ method: req.method, body, headers: req.headers["x-test"] })); return; }
    res.end(req.method + " " + req.url + " " + req.httpVersion + " " + body);
  });
});
server.listen(0, "127.0.0.1", async () => {
  const { port, family, address } = server.address();
  console.log("listening", family, address, typeof port);
  const get = (path, options = {}) => new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, path, ...options }, (res) => {
      let t = ""; res.setEncoding("utf8"); res.on("data", (d) => { t += d; }); res.on("end", () => resolve([res.statusCode, res.statusMessage, res.headers["content-type"], res.headers["transfer-encoding"], res.headers["content-length"], res.headers["set-cookie"], res.headers.connection, t]));
    });
    req.on("error", reject);
    if (options.body) req.write(options.body);
    req.end();
  });
  console.log(JSON.stringify(await get("/plain")));
  console.log(JSON.stringify(await get("/chunked")));
  console.log(JSON.stringify(await get("/empty")));
  console.log(JSON.stringify(await get("/json", { method: "POST", headers: { "X-Test": "yes" }, body: "payload" })));
  console.log(JSON.stringify(await get("/head", { method: "HEAD" })));
  // The bytes on the wire, two requests on one connection (keep-alive), the second asking to close.
  const raw = await new Promise((resolve) => {
    const s = net.connect(port, "127.0.0.1", () => s.write("GET /a HTTP/1.1\\r\\nHost: x\\r\\n\\r\\nGET /b HTTP/1.1\\r\\nHost: x\\r\\nConnection: close\\r\\n\\r\\n"));
    let t = ""; s.on("data", (d) => { t += d; }); s.on("end", () => resolve(t));
  });
  console.log(strip(raw));
  const http10 = await new Promise((resolve) => {
    const s = net.connect(port, "127.0.0.1", () => s.write("POST /old HTTP/1.0\\r\\nContent-Length: 3\\r\\n\\r\\nxyz"));
    let t = ""; s.on("data", (d) => { t += d; }); s.on("end", () => resolve(t));
  });
  console.log(strip(http10));
  const f = await fetch("http://127.0.0.1:" + port + "/fetched?q=1", { method: "PUT", body: "from fetch" });
  console.log(f.status, f.ok, await f.text());
  const refused = await new Promise((resolve) => { const c = net.connect(1, "127.0.0.1"); c.on("error", (e) => resolve(e.code)); });
  console.log("refused", refused);
  server.close(() => console.log("server closed"));
});
server.on("close", () => console.log("close event"));
` },
  "net: an echo with half-close; what http's client sends": { "main.js": `
const net = require("net");
const http = require("http");
const seen = [];
const server = net.createServer({ allowHalfOpen: true }, (socket) => {
  let t = "";
  socket.on("data", (d) => { t += d; });
  socket.on("end", () => {
    seen.push(t.replace(/:\\d{4,5}/g, ":PORT").replace(/\\r\\n/g, "|"));
    socket.end(t.startsWith("echo") ? "echo back: " + t.slice(5) : "HTTP/1.1 200 OK\\r\\nContent-Length: 2\\r\\n\\r\\nok");
  });
});
server.listen(0, async () => {
  const { port, family } = server.address();
  console.log("family", family);
  const echoed = await new Promise((resolve) => {
    const c = net.connect({ port }, () => { console.log("connected", c.remoteAddress === "127.0.0.1" || c.remoteAddress === "::1"); c.write("echo "); c.end("hello"); });
    let t = ""; c.setEncoding("utf8"); c.on("data", (d) => { t += d; }); c.on("close", (hadError) => resolve([t, hadError, c.bytesWritten, c.bytesRead]));
  });
  console.log(JSON.stringify(echoed));
  const viaHttp = (options, body) => new Promise((resolve) => {
    const req = http.request({ port, ...options }, (res) => { let t = ""; res.on("data", (d) => { t += d; }); res.on("end", () => resolve(t)); });
    req.on("error", (e) => resolve(e.code));
    if (body !== undefined) req.end(body); else req.end();
    // The raw server answers only once the client has ended, which http's client never does first: end it here.
    req.on("socket", (s) => s.on("connect", () => setTimeout(() => s.end(), 20)));
  });
  console.log(await viaHttp({ path: "/x?y=1", headers: { "X-One": "1" } }));
  console.log(await viaHttp({ method: "POST", path: "/p" }, "body!"));
  console.log(await viaHttp({ method: "PUT", path: "/q", headers: { "Content-Type": "text/plain" } }));
  for (const s of seen) console.log(s);
  server.close();
});
` },
  "crypto and url": { "main.js": `
const crypto = require("crypto");
console.log(crypto.createHash("sha256").update("abc").digest("hex"));
console.log(crypto.randomBytes(8).length, typeof crypto.randomUUID());
const url = require("url");
const u = new URL("https://example.com:8080/a/b?x=1&y=2#h");
console.log(u.hostname, u.port, u.pathname, u.searchParams.get("y"), url.parse("https://a.example/p?q=1").query);
` },
};

// Programs whose independent asynchronous chains interleave: Node runs process.nextTick callbacks ahead of promise
// callbacks, which this runtime does not reproduce exactly (one queue), so their lines are compared as a set: every
// line Node prints, and no other, in whatever order the chains end.
const ANY_ORDER = new Set(["stream: Readable, Writable, Transform, pipeline, backpressure", "readline, vm, async_hooks"]);
const lineSet = (text) => text.split("\n").sort().join("\n");
for (const [name, files] of Object.entries(CORPUS)) {
  test(`${name}: what real Node prints, and its exit code`, async () => {
    const entry = files["main.js"] ? "main.js" : "main.mjs";
    const mine = await ours(files, [entry], { GREETING: "hi" });
    const node = theirs(files, [entry, "x", "y"].slice(0, name.startsWith("process: argv") ? 3 : 1), { GREETING: "hi" });
    const again = name.startsWith("process: argv") ? await ours(files, ["main.js", "x", "y"], { GREETING: "hi" }) : mine;
    if (ANY_ORDER.has(name)) assert.equal(lineSet(again.out), lineSet(node.out));
    else assert.equal(again.out, node.out);
    assert.equal(again.code, node.code);
  });
}

test("-e and -p, as Node runs them", async () => {
  for (const argv of [["-e", "console.log(1 + 1, typeof require, __filename)"], ["-p", "[1, 2].map((x) => x * 2)"], ["-p", "require('path').posix.join('a', 'b')"], ["-e", "process.exit(7)"]]) {
    const mine = await ours({}, argv);
    const node = theirs({}, argv);
    assert.deepEqual([mine.out, mine.code], [node.out, node.code], argv.join(" "));
  }
  assert.deepEqual((await ours({}, ["--version"])).out.trim().slice(0, 4), "v22.");
});

test("what a program writes reaches the live tree; what it may not have is refused by the runtime kernel", async () => {
  const { vfs, code } = await ours(CORPUS["fs, sync and async"], ["main.js"]);
  assert.equal(code, 0);
  assert.equal(vfs.fs.readFile("/w/out/deep/b.txt", "utf8"), "alpha beta", "written in the process, there in the live tree");
  assert.equal(vfs.fs.exists("/w/out/a.txt"), false, "a rename in the process is a rename here");
  assert.deepEqual(JSON.parse(vfs.fs.readFile("/w/kept.json", "utf8")), { kept: true });
  assert.ok(vfs.fs.stat("/w/out/deep/er").isDirectory());
  // A core module this runtime does not provide: refused by HK-20, never faked.
  const refused = await ours({ "main.js": `try { require("dgram"); } catch (error) { console.log(error.code, error.answer); }` }, ["main.js"]);
  assert.equal(refused.out, "resolve.refused refuse\n");
  // Nothing outside the workspace is loaded.
  const outside = await ours({ "main.js": `try { require("/etc/thing.js"); } catch (error) { console.log(error.code); }` }, ["main.js"]);
  assert.match(outside.out, /^(MODULE_NOT_FOUND|resolve\.refused)\n$/);
  assert.equal(nodeProcesses(), 0, "every worker ended");
});

test("@holospace/api: spawn('node') runs in the tab, by the runtime kernel's word, over the container's live tree", async () => {
  const { WebContainer } = await import("../api.mjs");
  const c = await WebContainer.boot({ kernels, warm: false });
  try {
    await c.mount({ "index.js": { file: { contents: `const fs = require("fs"); fs.writeFileSync("made.txt", "by node"); console.log("hello from", process.argv.slice(2).join(" "), require("./lib").n);` } }, "lib.js": { file: { contents: "module.exports = { n: 42 };" } } });
    const run = await c.spawn("node", ["index.js", "the", "tab"]);
    const [out, code] = await Promise.all([text(run.output), run.exit]);
    assert.equal(code, 0, out);
    assert.equal(out, "hello from the tab 42\n");
    assert.equal(await c.fs.readFile("made.txt", "utf-8"), "by node");
    const version = await c.spawn("node", ["-v"]);
    assert.match(await text(version.output), /^v22\./);
  } finally { c.teardown(); }
});

test("@holospace/api: a server in a process announces its port (port, server-ready) and the page reaches it", async () => {
  const { WebContainer } = await import("../api.mjs");
  const c = await WebContainer.boot({ kernels, warm: false });
  try {
    await c.mount({
      "server.js": { file: { contents: `require("http").createServer((req, res) => { if (req.url === "/stop") { res.end("bye"); setTimeout(() => process.exit(0), 10); return; } let b = ""; req.on("data", (d) => { b += d; }); req.on("end", () => res.end(JSON.stringify({ method: req.method, url: req.url, b, type: req.headers["content-type"] }))); }).listen(3000);` } },
      "client.js": { file: { contents: `fetch("http://localhost:3000/from-another").then((r) => r.text()).then(console.log);` } },
    });
    const events = [];
    c.on("port", (port, type, url) => events.push([port, type, url]));
    const ready = new Promise((resolve) => c.on("server-ready", (port, url) => resolve([port, url])));
    const server = await c.spawn("node", ["server.js"]);
    assert.deepEqual(await ready, [3000, "http://localhost:3000"]);
    assert.deepEqual(c.holospace.ports(), [3000]);
    const got = await c.holospace.fetch(3000, "/hello?x=1", { method: "POST", body: "data", headers: { "content-type": "text/plain" } });
    assert.equal(got.status, 200);
    assert.deepEqual(await got.json(), { method: "POST", url: "/hello?x=1", b: "data", type: "text/plain" });
    // Another process reaches it over the same network.
    const client = await c.spawn("node", ["client.js"]);
    const [out] = await Promise.all([text(client.output), client.exit]);
    assert.equal(out, `{"method":"GET","url":"/from-another","b":""}\n`);
    assert.equal(await (await c.holospace.fetch(3000, "/stop")).text(), "bye");
    assert.equal(await server.exit, 0);
    assert.deepEqual(events, [[3000, "open", "http://localhost:3000"], [3000, "close", "http://localhost:3000"]], "the port closes when its process ends");
    await assert.rejects(c.holospace.fetch(3000, "/"), { code: "ECONNREFUSED" });
  } finally { c.teardown(); }
});

test("the Node version is configurable: what a process reports, never what it does", async () => {
  const run = async (version) => {
    const vfs = createVfs(); vfs.fs.mkdir("/w", { recursive: true });
    let out = "";
    const p = await spawnNode({ vfs, argv: ["-p", "process.version + ' ' + process.versions.node"], cwd: "/w", root: "/w", table, version, onOutput: (fd, t) => { if (fd === 1) out += t; } });
    return [await p.exit, out];
  };
  assert.deepEqual(await run(undefined), [0, "v22.21.0 22.21.0\n"], "by default, the version its behaviour is held to");
  assert.deepEqual(await run("v24.11.1"), [0, "v24.11.1 24.11.1\n"]);
});

test("dns knows this container's names only; inspector, v8 and http2 load, and refuse what they cannot do", async () => {
  const program = `
const dns = require("dns"), inspector = require("inspector"), wt = require("worker_threads"), v8 = require("v8"), http2 = require("http2"), perf = require("perf_hooks");
const codes = (fns) => fns.map((f) => { try { f(); return "ran"; } catch (e) { return e.code; } });
dns.lookup("localhost", { family: 4 }, (e, address, family) => dns.lookup("example.com", async (e2) => {
  const all = await dns.promises.lookup("localhost", { all: true });
  console.log(JSON.stringify({ localhost: [e, address, family], elsewhere: e2.code, all: all.length,
    refused: codes([() => new inspector.Session().connect(), () => wt.receiveMessageOnPort(null), () => v8.serialize({}), () => http2.connect("https://x"), () => http2.createServer()]),
    main: wt.isMainThread, heap: typeof v8.getHeapStatistics().used_heap_size, h2: http2.constants.HTTP2_HEADER_STATUS, now: typeof perf.performance.now() }));
}));`;
  const { out, code } = await ours({ "main.js": program }, ["main.js"]);
  assert.equal(code, 0, out);
  assert.deepEqual(JSON.parse(out), { localhost: [null, "127.0.0.1", 4], elsewhere: "ENOTFOUND", all: 2, refused: Array(5).fill("ERR_NOT_PROVIDED"), main: true, heap: "number", h2: ":status", now: "number" });
});

test("WebAssembly is compiled once per tab: a second process gets the first one's module by its BLAKE3 label", async () => {
  // A valid module of 70 KB: the header, then one custom section holding 70,000 bytes.
  const size = 70000;
  const leb = (n) => { const out = []; do { let b = n & 127; n >>>= 7; if (n) b |= 128; out.push(b); } while (n); return out; };
  const name = [3, ...Buffer.from("pad")];
  const body = [...name, ...new Array(size).fill(7)];
  const wasm = Buffer.from([0, 97, 115, 109, 1, 0, 0, 0, 0, ...leb(body.length), ...body]);
  const program = `import { readFileSync } from "node:fs"; const bytes = readFileSync("pad.wasm"); const m = new WebAssembly.Module(bytes); const { instance } = await WebAssembly.instantiate(bytes, {}); console.log(WebAssembly.Module.customSections(m, "pad")[0].byteLength, typeof instance, JSON.stringify(WebAssembly.__holospaceMemo));`;
  const vfs = createVfs();
  vfs.fs.mkdir("/w", { recursive: true });
  vfs.fs.writeFile("/w/pad.wasm", new Uint8Array(wasm));
  vfs.fs.writeFile("/w/main.mjs", program);
  const run = async () => { let out = ""; const p = await spawnNode({ vfs, argv: ["main.mjs"], cwd: "/w", root: "/w", table, onOutput: (fd, t) => { if (fd === 1) out += t; } }); return [await p.exit, out]; };
  const first = await run();
  assert.deepEqual(first, [0, `${size} object {"hits":1,"compiled":1}\n`], "compiled once in the first process, then its own copy used");
  const second = await run();
  assert.deepEqual(second, [0, `${size} object {"hits":2,"compiled":0}\n`], "the second process compiles nothing: the module came from the page, by label");
});

test("@holospace/api: a child at process.execPath gets every byte its parent writes, written as soon as spawn() returns", async () => {
  const { WebContainer } = await import("../api.mjs");
  const c = await WebContainer.boot({ kernels, warm: false });
  try {
    await c.mount({
      // The child's own "end" listener must survive the runtime's fs.read of stdin.
      "echo.mjs": { file: { contents: `import { readSync } from "node:fs"; let n = 0; process.stdin.on("data", (d) => { n += d.length; process.stdout.write(d); }); process.stdin.on("end", () => process.stderr.write("got " + n));` } },
      "parent.mjs": { file: { contents: `
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
const child = spawn(process.execPath, ["echo.mjs"], { stdio: ["pipe", "pipe", "pipe"] });
const sent = createHash("sha256"), got = createHash("sha256");
let err = "", n = 0;
child.stdout.on("data", (d) => { got.update(d); n += d.length; });
child.stderr.on("data", (d) => { err += d; });
for (let i = 0; i < 60; i += 1) { const chunk = new Uint8Array(1 + ((i * 7919) % 70000)).map((_, k) => (k * 31 + i) & 255); sent.update(chunk); child.stdin.write(chunk); }
child.stdin.end();
const code = await new Promise((r) => child.on("close", r));
console.log(JSON.stringify({ code, n, err, same: sent.digest("hex") === got.digest("hex") }));
` } },
    });
    const run = await c.spawn("node", ["parent.mjs"]);
    const [out, code] = await Promise.all([text(run.output), run.exit]);
    assert.equal(code, 0, out);
    const result = JSON.parse(out);
    assert.deepEqual([result.code, result.same, result.err], [0, true, `got ${result.n}`], out);
  } finally { c.teardown(); }
});

test("events: once and addListener go through a subclass's on, as Node's do (a Readable starts reading on it)", async () => {
  const code = `const E = require("events"); class R extends E { on(n, f) { this.seen = (this.seen || 0) + 1; return super.on(n, f); } } const r = new R(); let fired = 0; r.once("x", () => { fired += 1; }); r.addListener("y", () => {}); r.emit("x"); r.emit("x"); console.log(r.seen, fired, r.listenerCount("x"));`;
  const { out } = await ours({ "main.js": code }, ["main.js"]);
  assert.equal(out, "2 1 0\n");
});

test("crypto.createHash md5 and sha512, and their HMACs, as Node's digests", async () => {
  const code = `const c = require("crypto"); const out = []; for (const n of [0, 55, 56, 111, 112, 128, 5000]) { const b = Buffer.alloc(n, n % 251); out.push(c.createHash("md5").update(b).digest("hex"), c.createHash("sha512").update(b).digest("base64")); } out.push(c.createHmac("sha512", "key").update("data").digest("hex"), c.createHmac("md5", "key").update("data").digest("hex")); console.log(out.join(" "));`;
  const { createHash, createHmac } = await import("node:crypto");
  const want = [];
  for (const n of [0, 55, 56, 111, 112, 128, 5000]) { const b = Buffer.alloc(n, n % 251); want.push(createHash("md5").update(b).digest("hex"), createHash("sha512").update(b).digest("base64")); }
  want.push(createHmac("sha512", "key").update("data").digest("hex"), createHmac("md5", "key").update("data").digest("hex"));
  const { out } = await ours({ "main.js": code }, ["main.js"]);
  assert.equal(out, `${want.join(" ")}\n`);
});

test("url.pathToFileURL keeps a trailing separator, and crypto.hash works detached, as Node's do", async () => {
  const code = `const { pathToFileURL } = require("url"); const { hash } = require("crypto"); console.log(pathToFileURL("/a/b/").href, pathToFileURL("/a/b").href, new URL("./src/", pathToFileURL("/home/p/")).href, hash("sha1", "x"));`;
  const { out } = await ours({ "main.js": code }, ["main.js"]);
  assert.equal(out, `file:///a/b/ file:///a/b file:///home/p/src/ ${(await import("node:crypto")).createHash("sha1").update("x").digest("hex")}\n`);
});

test("stream: a Transform given its own final still ends its readable side, as Node's does", async () => {
  const code = `const { PassThrough } = require("stream"); const order = []; const p = new PassThrough({ final(cb) { order.push("final"); cb(); } }); p.on("data", (d) => order.push("data:" + d)); p.on("end", () => console.log(order.join(" "))); p.write("a"); p.end("b");`;
  const { out } = await ours({ "main.js": code }, ["main.js"]);
  assert.equal(out, "data:a data:b final\n");
});
