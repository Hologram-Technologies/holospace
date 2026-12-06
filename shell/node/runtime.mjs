// One Node process, in whatever holds it: a worker of its own in a tab (node-worker.mjs), or a test in Node itself.
// It runs a CommonJS program over a file tree (vfs.mjs) with Node's module system, its core modules as far as they
// are provided (builtins.mjs), `process` and `console`, and ends as Node ends: when nothing is left to run, at
// process.exit, or on an uncaught error (exit 1).
//
// It decides nothing. Where a module may resolve is the runtime kernel's (HK-20), taken from the table of its
// answers (resolve.mjs's decisionTable), read on the page before the process starts, so `require` can answer
// synchronously, as Node's does. A core module this runtime does not provide is refused by that word, never faked.
//
// The network is the container's loopback (network.mjs), through `transport`: net and http reach servers in this
// container, and fetch() to a loopback URL goes there too. Not yet: stdin, signals, worker_threads, https: each
// refused, never answered by a stand-in.
import { installStackTraceApi } from "./stack-trace.mjs";
import { bindTask as bindContext, bindPromises } from "./async-context.mjs";
import { normalize } from "../vfs.mjs";
import { BUILTINS, moduleResolver } from "../resolve.mjs";
import { coreModules, PROVIDED } from "./builtins.mjs";
import { esmLoader, lexerReady, rewriteDynamicImports } from "./esm.mjs";
import { wireFetch } from "./http-wire.mjs";

// The version a process reports by default: the one its behaviour is held to (test/node.test.mjs runs Node 22.21.0).
// A process can be given another (`version`); that changes what it reports, not what it does.
export const NODE_VERSION = "v22.21.0";
const EXEC_PATH = "/usr/local/bin/node";
const enc = new TextEncoder();

// The engine's own timers and microtask queue, taken before the program's globals replace them: the runtime's
// internals use these, and the program's tracked versions are built on them.
const native = { setTimeout: globalThis.setTimeout.bind(globalThis), clearTimeout: globalThis.clearTimeout.bind(globalThis), setInterval: globalThis.setInterval.bind(globalThis), clearInterval: globalThis.clearInterval.bind(globalThis), queueMicrotask: globalThis.queueMicrotask.bind(globalThis) };

class Exit extends Error { constructor(code) { super(`process.exit(${code})`); this.exitCode = code; } }

/**
 * Runs `argv` (as after `node`: ["-e", code, ...] or ["-p", code, ...] or [script, ...args]) over `vfs` in `cwd`,
 * the workspace at `root`. `table` is the kernel's resolve answers (decisionTable). `write(fd, text)` takes the
 * process's output. Gives { exit: Promise<number>, kill() }.
 */
export function runNode({ vfs, argv, env = {}, cwd = "/", root = "/", table, write, version = NODE_VERSION, spawnChild = null, transport = null, worker = null, ipc = null, nativeAddon = null }) {
  if (!/^v\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(version)) throw Object.assign(new Error(`${version} is not a Node version (vMAJOR.MINOR.PATCH)`), { code: "ERR_INVALID_ARG_VALUE" });
  let current = normalize(cwd);
  let finished = false;
  let resolveExit;
  const exit = new Promise((resolve) => { resolveExit = resolve; });
  const out = (fd) => (chunk, encoding, cb) => {
    if (typeof encoding === "function") cb = encoding;
    // Bytes are written as bytes, so a binary protocol over stdout stays whole.
    write(fd, typeof chunk === "string" ? chunk : chunk instanceof Uint8Array ? chunk.slice() : new Uint8Array(chunk.buffer ?? chunk, chunk.byteOffset ?? 0, chunk.byteLength).slice());
    if (typeof cb === "function") native.queueMicrotask(cb);
    return true;
  };

  // ---- Handles: what keeps the process alive. Timers count; a promise nothing will settle does not, as in Node. ----
  let handles = 0;
  const timers = new Map();
  let checking = false;
  const settle = () => {
    if (checking || finished) return;
    checking = true;
    native.setTimeout(() => {
      checking = false;
      if (finished || handles > 0) return;
      try {
        process.emit("beforeExit", process.exitCode ?? 0);
        if (handles > 0) return;
        end(process.exitCode ?? 0);
      } catch (error) { fatal(error); }
    }, 0);
  };
  const track = (native, clear, repeat) => (fn, ms, ...args) => {
    fn = bindContext(fn);
    const id = native(() => {
      if (!repeat) { const held = timers.get(id) !== null; timers.delete(id); if (held) handles -= 1; }
      guard(() => fn(...args));
      settle();
    }, ms);
    timers.set(id, clear);
    handles += 1;
    // unref lets go of the timer's hold once, however often it is called; ref takes it back (a timer still pending).
    // hasRef says what was last asked, fired or not, as Node's does.
    let refd = true;
    const handle = {
      ref() { refd = true; if (timers.has(id) && timers.get(id) === null) { timers.set(id, clear); handles += 1; } return handle; },
      unref() { refd = false; if (timers.has(id) && timers.get(id) !== null) { handles -= 1; timers.set(id, null); settle(); } return handle; },
      hasRef: () => refd, refresh: () => handle, [Symbol.toPrimitive]: () => id, _id: id,
    };
    return handle;
  };
  const untrack = (handle) => {
    const id = handle?._id ?? handle;
    if (!timers.has(id)) return;
    const clear = timers.get(id);
    if (clear !== null) handles -= 1;
    (clear ?? native.clearTimeout)(id);
    timers.delete(id);
    settle();
  };
  const setTimeoutT = track(native.setTimeout, native.clearTimeout, false);
  const setIntervalT = track(native.setInterval, native.clearInterval, true);
  const setImmediateT = (fn, ...args) => setTimeoutT(fn, 0, ...args);

  const guard = (fn) => { if (finished) return; try { fn(); } catch (error) { fatal(error); } };
  const end = (code) => {
    if (finished) return;
    try { process.exitCode = code; process.emit("exit", code); } catch { /* an exit listener that throws ends nothing more */ }
    finished = true;
    // A worker_threads worker tells its parent, on the port its messages took, that nothing follows.
    if (worker) { try { core("worker_threads").reportEnd(); } catch { /* not a worker after all */ } }
    for (const [id, clear] of timers) (clear ?? native.clearTimeout)(id);
    timers.clear();
    resolveExit(process.exitCode ?? code);
  };
  const fatal = (error) => {
    if (error instanceof Exit) { end(error.exitCode); return; }
    if (finished) return;
    if (process.listenerCount("uncaughtException") > 0) { try { process.emit("uncaughtException", error, "uncaughtException"); return; } catch (again) { error = again; } }
    // A worker's uncaught error is its parent's 'error' event (worker_threads), not printed here.
    if (worker && core("worker_threads").reportError(error)) { end(1); return; }
    const shown = error instanceof Error ? (error.stack ?? `${error.name}: ${error.message}`) : `Uncaught ${util().inspect(error)}`;
    write(2, `${shown}${error && typeof error === "object" && error.code ? `\n    code: '${error.code}'` : ""}\n\nNode.js ${version}\n`);
    end(error instanceof Error && typeof error.exitCode === "number" ? error.exitCode : 1);
  };

  // ---- process ----
  let core;
  const util = () => core("util");
  const EventEmitter = coreModules({})("events");
  const process = new EventEmitter();
  Object.assign(process, {
    title: "node", version, versions: { node: version.slice(1), v8: "12.4.254.21-node.33", uv: "1.51.0", modules: "127", holospace: "1", webcontainer: "1.6.4" },
    arch: "x64", platform: "linux", release: { name: "node", lts: "Jod" }, pid: 1, ppid: 0, execPath: EXEC_PATH, execArgv: [], argv0: "node",
    env: Object.fromEntries(Object.entries(env).map(([k, v]) => [k, String(v)])), exitCode: undefined, config: { variables: {} }, features: {},
    cwd: () => current,
    chdir(dir) { const target = normalize(dir, current); if (!vfs.fs.stat(target).isDirectory()) throw Object.assign(new Error(`ENOTDIR: not a directory, chdir '${dir}'`), { code: "ENOTDIR" }); current = target; },
    exit(code) { if (code !== undefined) process.exitCode = Number(code); throw new Exit(process.exitCode ?? 0); },
    abort() { throw new Exit(134); },
    nextTick: (fn, ...args) => { const f = bindContext(fn); native.queueMicrotask(() => guard(() => f(...args))); },
    hrtime: Object.assign((prev) => { const t = performance.now(); const s = Math.floor(t / 1000), ns = Math.floor((t % 1000) * 1e6); if (!prev) return [s, ns]; let ds = s - prev[0], dn = ns - prev[1]; if (dn < 0) { ds -= 1; dn += 1e9; } return [ds, dn]; }, { bigint: () => BigInt(Math.floor(performance.now() * 1e6)) }),
    uptime: () => performance.now() / 1000,
    memoryUsage: Object.assign(() => ({ rss: 0, heapTotal: 0, heapUsed: 0, external: 0, arrayBuffers: 0 }), { rss: () => 0 }),
    cpuUsage: () => ({ user: 0, system: 0 }),
    umask: () => 0o22, getuid: () => 1000, getgid: () => 1000, geteuid: () => 1000, getegid: () => 1000,
    emitWarning(warning, type = "Warning") { const message = warning instanceof Error ? warning.message : warning; write(2, `(node:1) ${typeof type === "string" ? type : type?.type ?? "Warning"}: ${message}\n(Use \`node --trace-warnings ...\` to show where the warning was created)\n`); },
    kill: () => { throw Object.assign(new Error("process.kill is not provided here"), { code: "ERR_NOT_PROVIDED" }); },
    binding: (name) => { throw Object.assign(new Error(`process.binding("${name}") is not provided here`), { code: "ERR_NOT_PROVIDED" }); },
  });
  // stdout and stderr are Writables; stdin a Readable of what the process is given (input()), ended by endInput().
  const { Writable, Readable } = coreModules({})("stream");
  const stdio = (fd) => Object.assign(new Writable({ write: (chunk, _e, cb) => { write(fd, typeof chunk === "string" ? chunk : new TextDecoder().decode(chunk)); cb(); } }), { fd, isTTY: false, columns: undefined, rows: undefined, getColorDepth: () => 1, hasColors: () => false });
  process.stdout = stdio(1);
  process.stderr = stdio(2);
  // A direct write is written at once, in order with console's, as Node's to a pipe is.
  for (const s of [process.stdout, process.stderr]) { const fd = s.fd; s.write = (chunk, encoding, cb) => out(fd)(chunk, encoding, cb); s.end = (chunk) => { if (chunk) out(fd)(chunk); s.emit("finish"); }; }
  // Reading it keeps the process alive until it ends, as Node's stdin does; a paused or unread stdin does not.
  let stdinEnded = false, stdinHeld = null;
  const holdStdin = () => { if (!stdinHeld && !stdinEnded) stdinHeld = keepAlive(); };
  const releaseStdin = () => { stdinHeld?.(); stdinHeld = null; };
  const stdin = Object.assign(new Readable({ read() {} }), { fd: 0, isTTY: false, isRaw: false, setRawMode(mode) { stdin.isRaw = Boolean(mode); return stdin; }, ref() { holdStdin(); return stdin; }, unref() { releaseStdin(); return stdin; } });
  const listen = stdin.on.bind(stdin);
  stdin.on = stdin.addListener = (name, fn) => { if (name === "data" || name === "readable") holdStdin(); return listen(name, fn); };
  const resumeStdin = stdin.resume.bind(stdin), pauseStdin = stdin.pause.bind(stdin);
  stdin.resume = () => { holdStdin(); return resumeStdin(); };
  stdin.pause = () => { releaseStdin(); return pauseStdin(); };
  listen("end", releaseStdin);
  process.stdin = stdin;
  const input = (data) => { if (!stdinEnded && !finished) stdin.push(core("buffer").Buffer.from(typeof data === "string" ? data : data)); };
  const endInput = () => { if (stdinEnded) return; stdinEnded = true; stdin.push(null); if (stdin.listenerCount("data") === 0 && stdin.listenerCount("readable") === 0) releaseStdin(); };

  // ---- The IPC channel of a child started by fork(): process.send, 'message', disconnect. `ipc.send(message)` gives a
  // message to the parent. Messages go as Node's default serialisation does, by JSON. As in Node, an open channel keeps
  // the process alive while something listens for 'message' (or 'disconnect'), and process.channel.unref() lets it go.
  let channelHeld = null, channelRef = true;
  const channelListened = () => process.listenerCount("message") + process.listenerCount("disconnect") > 0;
  const holdChannel = () => {
    const want = Boolean(ipc) && process.connected && channelRef && channelListened();
    if (want && !channelHeld) { handles += 1; channelHeld = true; }
    else if (!want && channelHeld) { channelHeld = null; handles -= 1; settle(); }
  };
  const disconnect = () => {
    if (!process.connected) return;
    process.connected = false;
    ipc?.disconnect?.();
    native.queueMicrotask(() => { process.emit("disconnect"); holdChannel(); });
  };
  // A message that comes before the program listens (the parent sends as soon as fork() returns, before the child's
  // main module has run) waits for its first 'message' listener, as Node reads the channel only once its loop runs.
  const early = [];
  const receive = (message) => {
    if (!ipc || !process.connected || finished) return;
    if (process.listenerCount("message") === 0) { early.push(message); return; }
    process.emit("message", message, undefined);
  };
  const deliverEarly = () => { while (early.length && process.listenerCount("message") > 0 && process.connected && !finished) process.emit("message", early.shift(), undefined); };
  if (ipc) {
    process.connected = true;
    process.send = (message, handle, options, cb) => {
      cb = [handle, options, cb].find((x) => typeof x === "function");
      if (!process.connected) { const error = Object.assign(new Error("Channel closed"), { code: "ERR_IPC_CHANNEL_CLOSED" }); if (cb) native.queueMicrotask(() => cb(error)); else native.queueMicrotask(() => process.emit("error", error)); return false; }
      if (message === undefined) throw Object.assign(new TypeError('The "message" argument must be specified'), { code: "ERR_MISSING_ARGS" });
      ipc.send(JSON.parse(JSON.stringify(message)));
      if (cb) native.setTimeout(() => cb(null), 0);
      return true;
    };
    process.disconnect = disconnect;
    process.channel = { ref: () => { channelRef = true; holdChannel(); }, unref: () => { channelRef = false; holdChannel(); } };
    process.on("newListener", (name) => {
      if (name === "message" || name === "disconnect") native.queueMicrotask(holdChannel);
      if (name === "message" && early.length) native.setTimeout(deliverEarly, 0);
    });
    process.on("removeListener", (name) => { if (name === "message" || name === "disconnect") native.queueMicrotask(holdChannel); });
  }

  // ---- console ----
  let indent = "";
  const counts = new Map(), clocks = new Map();
  const line = (fd) => (...args) => write(fd, `${indent}${util().format(...args).replace(/\n/g, `\n${indent}`)}\n`);
  const console_ = {
    log: line(1), info: line(1), debug: line(1), error: line(2), warn: line(2),
    trace: (...args) => line(2)(`Trace: ${util().format(...args)}\n${new Error().stack.split("\n").slice(2).join("\n")}`),
    dir: (value, options) => line(1)(util().inspect(value, options)),
    assert: (ok, ...args) => { if (!ok) line(2)(`Assertion failed${args.length ? `: ${util().format(...args)}` : ""}`); },
    count: (label = "default") => { counts.set(label, (counts.get(label) ?? 0) + 1); line(1)(`${label}: ${counts.get(label)}`); },
    countReset: (label = "default") => counts.delete(label),
    time: (label = "default") => clocks.set(label, performance.now()),
    timeEnd: (label = "default") => { const t = clocks.get(label); clocks.delete(label); if (t !== undefined) line(1)(`${label}: ${(performance.now() - t).toFixed(3)}ms`); },
    timeLog: (label = "default", ...args) => { const t = clocks.get(label); if (t !== undefined) line(1)(`${label}: ${(performance.now() - t).toFixed(3)}ms`, ...args); },
    group: (...args) => { if (args.length) line(1)(...args); indent += "  "; },
    groupEnd: () => { indent = indent.slice(2); },
    table: (data) => line(1)(util().inspect(data)),
  };
  console_.groupCollapsed = console_.group;

  // ---- modules ----
  const resolver = moduleResolver({ vfs, root, table, provided: PROVIDED });
  const cache = Object.create(null);
  const formatOf = (path) => (path.endsWith(".json") ? "json" : resolver.resolveSync(path, { from: path, mode: "require" }).format);
  // Node's CommonJS loader, with its hooks honoured: require goes through Module._load and Module._resolveFilename, and
  // a file is read by the handler require.extensions names for it, so a program can replace any of them (Next.js's
  // config loader wraps the '.js' handler to compile TypeScript; its server aliases packages in _resolveFilename).
  const extensions = Object.create(null);
  const nodeModulePaths = (dir) => {
    const parts = String(dir).split("/").filter(Boolean), out = [];
    for (let i = parts.length; i >= 0; i -= 1) if (parts[i - 1] !== "node_modules") out.push(`/${[...parts.slice(0, i), "node_modules"].join("/")}`);
    return out;
  };
  // The longest registered extension of the file's name, as Node finds it ('.test.js' before '.js').
  const extensionOf = (filename) => {
    const name = filename.slice(filename.lastIndexOf("/") + 1);
    for (let at = name.indexOf(".", 1); at !== -1; at = name.indexOf(".", at + 1)) if (extensions[name.slice(at)]) return name.slice(at);
    return ".js";
  };
  class Module {
    constructor(id = "", parent) {
      id = String(id);
      this.id = id; this.filename = id; this.path = id.includes("/") ? id.slice(0, id.lastIndexOf("/")) || "/" : ".";
      this.exports = {}; this.loaded = false; this.children = []; this.parent = parent ?? null;
      this.paths = id.startsWith("/") ? nodeModulePaths(this.path) : [];
      this.require = requireFrom(this);
    }
    _compile(content, filename) { return compile(this, content, filename ?? this.filename); }
    load(filename) { this.filename = filename; extensions[extensionOf(filename)](this, filename); this.loaded = true; }
  }
  const requireFrom = (module) => {
    const require = (specifier) => Module._load(specifier, module, false);
    require.resolve = (specifier, options) => Module._resolveFilename(specifier, module, false, options);
    require.resolve.paths = (specifier) => (/^(\.|\/)/.test(specifier) ? [module.path] : BUILTINS.includes(String(specifier).replace(/^node:/, "")) ? null : module.paths);
    require.cache = cache;
    require.extensions = extensions;
    require.main = mainModule;
    return require;
  };
  const compile = (module, source, filename = module.filename) => {
    const text = rewriteDynamicImports(source.startsWith("#!") ? `//${source}` : source, filename);
    const wrapper = new Function("exports", "require", "module", "__filename", "__dirname", `${text}\n//# sourceURL=${filename}`);
    return wrapper.call(module.exports, module.exports, module.require, module, filename, filename.includes("/") ? filename.slice(0, filename.lastIndexOf("/")) || "/" : ".");
  };
  const readSource = (filename) => { const text = vfs.fs.readFile(filename, "utf8"); return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text; };
  extensions[".js"] = (module, filename) => {
    let format = "commonjs";
    try { format = formatOf(filename); } catch { /* a name the resolver does not type: read as CommonJS */ }
    if (format === "module") throw Object.assign(new Error(`require() of ES Module ${filename} from ${module.parent?.filename ?? "the program"} is not supported here yet.`), { code: "ERR_REQUIRE_ESM" });
    module._compile(readSource(filename), filename);
  };
  extensions[".json"] = (module, filename) => {
    try { module.exports = JSON.parse(readSource(filename)); } catch (error) { error.message = `${filename}: ${error.message}`; throw error; }
  };
  // A native addon is machine code for a native Node: refused by name, never read as JavaScript.
  extensions[".node"] = (module, filename) => { throw Object.assign(new Error(`${filename} is a native addon (.node); nothing native runs in a tab${nativeAddon ? `: refused (${nativeAddon})` : ""}`), { code: "ERR_DLOPEN_FAILED", ...(nativeAddon ? { refusal: nativeAddon } : {}) }); };
  Object.assign(Module, {
    _cache: cache, _extensions: extensions, _nodeModulePaths: nodeModulePaths, globalPaths: [],
    builtinModules: [...BUILTINS],
    // Builtins come back by name (no "node:" unless only reached that way, as Node does); files by their path.
    _resolveFilename(request, parent) {
      const found = resolver.resolveSync(request, { from: parent?.filename?.startsWith("/") ? parent.filename : `${current === "/" ? "" : current}/[eval]`, mode: "require" });
      return found.kind === "builtin" ? found.name.replace(/^node:/, "") : found.path;
    },
    _load(request, parent) {
      const resolved = Module._resolveFilename(request, parent, false);
      if (!resolved.startsWith("/")) return core(resolved.replace(/^node:/, ""));
      if (cache[resolved]) return cache[resolved].exports;
      const module = new Module(resolved, parent);
      cache[resolved] = module;
      parent?.children?.push(module);
      try { module.load(resolved); } catch (error) { delete cache[resolved]; throw error; }
      return module.exports;
    },
    wrapper: ["(function (exports, require, module, __filename, __dirname) { ", "\n});"],
    wrap: (script) => `(function (exports, require, module, __filename, __dirname) { ${script}\n});`,
    // A path, a URL, or a file: URL as text (import.meta.url), as Node takes it.
    createRequire: (filename) => requireFrom(new Module(filename instanceof URL || String(filename).startsWith("file:") ? decodeURIComponent(new URL(String(filename)).pathname) : normalize(String(filename), current))),
    isBuiltin: (name) => BUILTINS.includes(String(name).replace(/^node:/, "")),
    syncBuiltinESMExports() {},
    // No source maps are kept: a caller asking for one is told there is none, as Node tells it without --enable-source-maps.
    findSourceMap: () => undefined,
  });
  Module.Module = Module;
  const moduleModule = Module;
  // A child keeps its parent alive until it has ended, as a handle does in Node.
  const keepAlive = () => { handles += 1; let released = false; return () => { if (!released) { released = true; handles -= 1; settle(); } }; };
  core = coreModules({ vfs, process, console: console_, spawnChild, transport, worker, keepAlive, cwd: () => current, setImmediate: setImmediateT, clearImmediate: untrack, moduleModule });

  // The globals a CommonJS program sees, beside the engine's own.
  const scope = globalThis;
  installStackTraceApi(scope.Error);
  // Chromium reads "file:/home/x" (one slash, as esbuild's import.meta.url shim writes it) and "file:////home/x"
  // ("file:///" + an absolute path, as packages write for Windows) as host "home", path "/x"; the URL standard, Firefox
  // and Node read the path /home/x (Node's "//home/x" is the same file). Each is given to the engine as "file:///home/x",
  // as an input and as a base.
  if (!scope.URL.__holospaceFile) {
    const Native = scope.URL;
    const fix = (input) => (typeof input === "string" && /^file:(\/(?!\/)|\/{4,})/i.test(input) ? `file:///${input.slice(5).replace(/^\/+/, "")}` : input);
    class URL extends Native {
      constructor(input, base) { super(fix(input), fix(base)); }
      static canParse(input, base) { return Native.canParse(fix(input), fix(base)); }
      static parse(input, base) { try { return new URL(input, base); } catch { return null; } }
    }
    Object.defineProperty(URL, "name", { value: "URL" });
    Object.defineProperty(URL, "__holospaceFile", { value: true });
    scope.URL = URL;
  }
  Object.assign(scope, { process, console: console_, Buffer: core("buffer").Buffer, global: scope, setTimeout: setTimeoutT, setInterval: setIntervalT, setImmediate: setImmediateT, clearTimeout: untrack, clearInterval: untrack, clearImmediate: untrack, queueMicrotask: (fn) => { const f = bindContext(fn); native.queueMicrotask(() => guard(f)); } });
  bindPromises();
  // fetch() to this container's own loopback goes over its network, as http does; any other URL is the engine's fetch.
  // Work the engine does for the program, asynchronously, keeps the process alive until it settles, as it does in Node
  // (a compile on its thread pool, a request on its loop): a program that awaits only that still runs to its end.
  const held = (promise) => { const release = keepAlive(); return Promise.resolve(promise).finally(release); };
  const W = scope.WebAssembly;
  if (W && !W.__holospaceHeld) {
    const compile = W.compile.bind(W), instantiate = W.instantiate.bind(W);
    W.compile = (...args) => held(compile(...args));
    W.instantiate = (...args) => held(instantiate(...args));
    if (W.compileStreaming) { const cs = W.compileStreaming.bind(W); W.compileStreaming = (...args) => held(cs(...args)); }
    if (W.instantiateStreaming) { const is = W.instantiateStreaming.bind(W); W.instantiateStreaming = (...args) => held(is(...args)); }
    Object.defineProperty(W, "__holospaceHeld", { value: true });
  }
  const subtle = scope.crypto?.subtle;
  if (subtle && !subtle.__holospaceHeld) {
    for (const name of ["digest", "encrypt", "decrypt", "sign", "verify", "generateKey", "deriveKey", "deriveBits", "importKey", "exportKey", "wrapKey", "unwrapKey"]) {
      if (typeof subtle[name] === "function") { const fn = subtle[name].bind(subtle); try { Object.defineProperty(subtle, name, { value: (...args) => held(fn(...args)), configurable: true }); } catch { /* left as the engine has it */ } }
    }
    try { Object.defineProperty(subtle, "__holospaceHeld", { value: true }); } catch { /* frozen */ }
  }
  const engineFetch = globalThis.fetch?.bind(globalThis);
  scope.fetch = async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    if (url.protocol !== "http:" || !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) || !transport) {
      // Held until the body has arrived, not only the headers: in Node the connection keeps the process alive while the
      // body comes, and a program awaiting res.json() (Nuxt's CLI checking its version) still has work to do. The body
      // is read to its end on a copy, chunk by chunk and dropped, so the program's own Response is the engine's.
      const release = keepAlive();
      try {
        const response = await engineFetch(request);
        if (!response.body) { release(); return response; }
        const reader = response.clone().body.getReader();
        const drain = () => reader.read().then(({ done }) => (done ? release() : drain()), release);
        drain();
        return response;
      } catch (error) { release(); throw error; }
    }
    // The process is kept alive until the connection is done, as Node keeps it for a socket.
    const release = keepAlive();
    const done = (f) => (...args) => { release(); return f(...args); };
    return wireFetch((h) => transport.connect(Number(url.port || 80), { connected() {}, data: h.data, end: done(h.end), close: done(h.close), refused: done(h.refused) }), request);
  };
  // A promise rejected with no handler, as Node treats it: the program's unhandledRejection listeners, or the end (1).
  // A page's worker hears it as an event; a Node worker (node-worker.mjs) on its own process, which it hands to unhandled().
  // process.exit() inside an async function rejects its promise with the exit itself: in Node the process has already
  // ended there, so no unhandledRejection listener is told of it (Nuxt's printed "[unhandledRejection] process.exit(1)").
  const unhandled = (reason, promise) => {
    if (reason instanceof Exit) { fatal(reason); return; }
    if (process.listenerCount("unhandledRejection") > 0) { process.emit("unhandledRejection", reason, promise); return; }
    fatal(reason);
  };
  scope.addEventListener?.("unhandledrejection", (event) => { event.preventDefault?.(); unhandled(event.reason, event.promise); });
  scope.addEventListener?.("error", (event) => { event.preventDefault?.(); fatal(event.error ?? event.message); });

  // ES modules: an import resolves by the same table, a CommonJS module imported is run by the same loader.
  const esm = esmLoader({ resolver, core, keepAlive, requireFile: (path) => Module._load(path, { filename: path, children: [] }), readFile: (path) => vfs.fs.readFile(path, "utf8") });
  // `new Function(..., "return import(x)")` (a package keeping a native import() from a CommonJS build): Node resolves
  // that import() from the module that made the function. Here the body is pointed at the loader, from that module,
  // read from the stack (every module carries its path as its sourceURL); a body with no import() is left as it is.
  if (!scope.Function.__holospaceImports) {
    const NativeFunction = scope.Function;
    // A frame names its module by path (a CommonJS module's sourceURL), or, for an ES module run from a blob: URL, by
    // that URL, which the loader maps back to its path. A path may hold "@" (a scoped package: node_modules/@preact/...).
    const caller = () => {
      for (const line of String(new Error().stack).split("\n").slice(2)) {
        const m = /(?:^|[\s(@])(\/[^\s():]+\.[cm]?[jt]sx?)(?::\d+)+\)?\s*$/.exec(line);
        if (m) return m[1];
        const b = /(blob:[^\s()]+?)(?::\d+)+\)?\s*$/.exec(line);
        const path = b && globalThis.__holospacePathOf?.(b[1]);
        if (path) return path;
      }
      return null;
    };
    const rewrite = (args) => {
      const body = args.length ? String(args[args.length - 1]) : "";
      if (!/\bimport\s*\(/.test(body)) return args;
      const from = caller();
      return from ? [...args.slice(0, -1), rewriteDynamicImports(body, from)] : args;
    };
    scope.Function = new Proxy(NativeFunction, {
      construct: (target, args, newTarget) => Reflect.construct(target, rewrite(args), newTarget === scope.Function ? target : newTarget),
      apply: (target, self, args) => Reflect.apply(target, self, rewrite(args)),
      get: (target, key, receiver) => (key === "__holospaceImports" ? true : Reflect.get(target, key, receiver)),
    });
  }

  // ---- main ----
  let mainModule = null;
  // The lexer that finds imports is made ready first: an ES module, and a CommonJS one's dynamic import(), need it.
  handles += 1;
  lexerReady().then(() => { handles -= 1; }, (error) => { handles -= 1; throw error; }).then(() => guard(() => {
    const [first, ...rest] = argv;
    if (first === "-v" || first === "--version") { write(1, `${version}\n`); end(0); return; }
    if (first === "-e" || first === "--eval" || first === "-p" || first === "--print") {
      const code = rest.shift() ?? "";
      process.argv = [EXEC_PATH, ...rest];
      mainModule = new Module(`${current === "/" ? "" : current}/[eval]`);
      mainModule.filename = "[eval]";
      mainModule.require.main = mainModule;
      const wrapper = new Function("exports", "require", "module", "__filename", "__dirname", `return eval(${JSON.stringify(code)});`);
      const result = wrapper.call(mainModule.exports, mainModule.exports, mainModule.require, mainModule, "[eval]", ".");
      if (first === "-p" || first === "--print") write(1, `${typeof result === "string" ? result : util().inspect(result)}\n`);
    } else {
      if (first === undefined) throw Object.assign(new Error("a script, -e or -p is needed: there is no REPL here"), { code: "ERR_NOT_PROVIDED" });
      const path = normalize(first, current);
      const found = resolver.resolveSync(path, { from: `${current}/[main]`, mode: "require" });
      process.argv = [EXEC_PATH, found.path, ...rest];
      if (found.format === "module") {
        // An ES module runs until its evaluation settles, top-level await included; then the process ends as Node's does.
        handles += 1;
        esm.importFile(found.path).then(() => { handles -= 1; settle(); }, (error) => { handles -= 1; fatal(error); });
        return;
      }
      mainModule = new Module(found.path);
      mainModule.require.main = mainModule;
      cache[found.path] = mainModule;
      mainModule.load(found.path);
    }
    settle();
  }));

  return { exit, kill: () => { if (!finished) { write(2, ""); end(143); } }, process, input, endInput, unhandled, uncaught: (error) => fatal(error),
    // The parent's side of the channel: a message it sent, and its end of the channel closing.
    message: receive, disconnected: () => { if (process.connected) { process.connected = false; native.queueMicrotask(() => { process.emit("disconnect"); holdChannel(); }); } } };
}
