// The worker of one Node process (node/runtime.mjs), started by node-host.mjs and ended when the process exits.
// It is given { run: { snapshot, argv, env, cwd, root, table } }: a copy of the live tree (vfs.snapshot()), and the
// runtime kernel's resolve answers. Everything the process does to its files is synchronous here, as Node's fs is,
// and each change is posted back as it happens ({ changes: [[path, state]] }, gathered within one turn), so the page
// takes it into the live tree while the program runs. What others change in the live tree comes the other way
// ({ external: [[path, state]] }) and is applied here, not posted back. Output goes as { output: fd, text }, then
// { exit: code }. A child process (child_process) is asked of the page ({ spawn }) and answered by it ({ child },
// { childExit }, { childError }).
import { createVfs } from "./vfs.mjs";
import { runNode } from "./node/runtime.mjs";
import { rootFrame } from "./node/async-context.mjs";
import { applyState, stateOf } from "./node/tree-state.mjs";
import { memoizeWasm } from "./node/wasm-memo.mjs";
import { blake3Hex } from "./hash.mjs";

const port = await (async () => {
  if (typeof self === "object" && typeof self.postMessage === "function" && typeof WorkerGlobalScope !== "undefined") {
    // The worker's messages are the runtime's own. A package that finds itself in a worker (prismjs: WorkerGlobalScope is
    // there, so it listens for messages to highlight, and JSON.parses them) must not be handed them: in Node it is never
    // in a worker. This listener is added first, before any program runs, and stops each message here.
    return { on: (take) => { self.addEventListener("message", (event) => { event.stopImmediatePropagation(); take(event.data); }); }, post: (message, transfer = []) => self.postMessage(message, transfer) };
  }
  const { parentPort } = await import(/* @vite-ignore */ "node:worker_threads");
  // In a Node worker, a rejection no one handles and an exception no one catches are the host process's to hear:
  // they go to the program's runtime, which ends it as Node would (they would otherwise end the worker unexplained).
  const host = globalThis.process;
  host.on("unhandledRejection", (reason, promise) => running?.unhandled(reason, promise));
  host.on("uncaughtException", (error) => running?.uncaught(error));
  return { on: (take) => parentPort.on("message", take), post: (message, transfer = []) => parentPort.postMessage(message, transfer) };
})();

let vfs = null;
let running = null; // the process, once it runs: what it is given on stdin goes to it
const incoming = new Set(); // paths changed by others, applied here: their announcements are not posted back
const children = new Map(); // id -> the child's handlers
let nextChild = 0;

// The network (node/net.mjs's transport): listens and connections, carried to the page, which pairs them
// (network.mjs). A listen is { listen: { id, port } }, answered { listening: { id, port } } or { listenError }; a
// connection this process makes is { connect: { conn, port } }, answered { connected } or { connectError }; one made
// to it is { accept: { id, conn } }. Bytes go both ways as { netData: { conn, bytes } }, then { netEnd } and { netClose }.
const listens = new Map(); // id -> { accept, resolve, reject }
const conns = new Map(); // conn -> handlers { connected?, refused?, data, end, close }
let nextId = 0;
const handleOf = (conn) => ({
  write: (bytes) => { if (conns.has(conn)) port.post({ netData: { conn, bytes: bytes.slice() } }); },
  end: () => { if (conns.has(conn)) port.post({ netEnd: { conn } }); },
  destroy: () => { if (conns.delete(conn)) port.post({ netClose: { conn } }); },
});
const transport = {
  listen: (wanted, accept) => new Promise((resolve, reject) => { const id = (nextId += 1); listens.set(id, { accept, resolve, reject }); port.post({ listen: { id, port: wanted } }); }),
  unlisten: (id) => { if (listens.delete(id)) port.post({ unlisten: { id } }); },
  connect: (to, handlers) => { const conn = `c${(nextId += 1)}`; conns.set(conn, handlers); port.post({ connect: { conn, port: to } }); return handleOf(conn); },
};
function network(message) {
  if (message.listening) { const l = listens.get(message.listening.id); l?.resolve({ id: message.listening.id, port: message.listening.port }); return true; }
  if (message.listenError) { const l = listens.get(message.listenError.id); listens.delete(message.listenError.id); l?.reject(Object.assign(new Error(message.listenError.message), { code: message.listenError.code })); return true; }
  if (message.accept) {
    const { id, conn } = message.accept;
    const l = listens.get(id);
    if (!l) { port.post({ netClose: { conn } }); return true; }
    conns.set(conn, { data() {}, end() {}, close() {} });
    const handlers = l.accept(handleOf(conn), message.accept.from);
    if (handlers) conns.set(conn, handlers); else conns.delete(conn);
    return true;
  }
  if (message.connected) { conns.get(message.connected.conn)?.connected?.(); return true; }
  if (message.connectError) { const h = conns.get(message.connectError.conn); conns.delete(message.connectError.conn); h?.refused?.(message.connectError.code); return true; }
  if (message.netData) { conns.get(message.netData.conn)?.data(message.netData.bytes); return true; }
  if (message.netEnd) { conns.get(message.netEnd.conn)?.end(); return true; }
  if (message.netClose) { const h = conns.get(message.netClose.conn); conns.delete(message.netClose.conn); h?.close(); return true; }
  return false;
}

port.on((message) => {
  // What the page sends starts from the root async context (async-context.mjs), as an event does in Node.
  rootFrame();
  if (network(message)) return;
  if (message.stdin !== undefined) { running?.input(message.stdin); return; }
  if (message.stdinEnd) { running?.endInput(); return; }
  if (message.external && vfs) { for (const [path, state] of message.external) { incoming.add(path); try { applyState(vfs, path, state); } catch { /* a change that cannot be taken here is left */ } } return; }
  if (message.child) { children.get(message.child.id)?.output(message.child.fd, message.child.data ?? message.child.text); return; }
  if (message.childExit) { const c = children.get(message.childExit.id); children.delete(message.childExit.id); c?.exit(message.childExit.code); return; }
  if (message.childError) { const c = children.get(message.childError.id); children.delete(message.childError.id); c?.error(Object.assign(new Error(message.childError.message), { code: message.childError.code ?? "ENOENT" })); return; }
  // A forked child's IPC channel: a message from the child, its end closing; and, in the child, one from the parent.
  if (message.childMessage) { children.get(message.childMessage.id)?.message?.(message.childMessage.message); return; }
  if (message.childDisconnected) { children.get(message.childDisconnected.id)?.disconnected?.(); return; }
  if (message.ipc !== undefined) { running?.message(message.ipc); return; }
  if (message.ipcDisconnect) { running?.disconnected(); return; }
  const run = message.run;
  if (!run) return;
  vfs = createVfs();
  vfs.restore(run.snapshot);
  // The host's channel, for the one module of the program that speaks to its host (spawnNode's `channel`).
  if (run.channel) Object.defineProperty(globalThis, Symbol.for("holospace.channel"), { value: Object.freeze({ port: run.channel.port, data: run.channel.data ?? null }), configurable: false, enumerable: false });
  // WebAssembly compiled once per tab, by BLAKE3: what the page knows is used, what is compiled here is told to it.
  memoizeWasm({ known: run.wasm ?? [], label: (bytes) => blake3Hex(bytes), share: (key, module) => port.post({ compiled: { key, module } }) });
  // Changes, gathered for one turn and sent in order of first change; a folder's own entries follow it.
  const pending = new Set();
  let timer = null;
  const flush = () => {
    timer = null;
    if (pending.size === 0) return;
    const paths = [...pending];
    pending.clear();
    port.post({ changes: paths.map((path) => [path, stateOf(vfs, path)]) });
  };
  vfs.fs.watch("/", { recursive: true }, (_event, name) => {
    const path = `/${name}`;
    if (incoming.delete(path)) return;
    pending.add(path);
    // A folder made with entries in it: its entries are posted too (the watch names the folder once).
    try { if (vfs.fs.stat(path).isDirectory()) for (const entry of walk(vfs, path)) pending.add(entry); } catch { /* gone */ }
    timer ??= setTimeout(flush, 0);
  });
  const spawnChild = (spec, handlers) => {
    const id = (nextChild += 1);
    children.set(id, handlers);
    // The child must see what this process has written so far.
    flush();
    // A worker's end of its channel goes with it (worker_threads).
    port.post({ spawn: { id, ...spec } }, spec.worker?.port ? [spec.worker.port] : []);
    return { input: (data) => port.post({ childInput: { id, data } }), end: () => port.post({ childEnd: { id } }), kill: () => port.post({ childKill: { id } }),
      send: (message) => port.post({ childSend: { id, message } }), disconnect: () => port.post({ childDisconnect: { id } }) };
  };
  const ipc = run.ipc ? { send: (message) => port.post({ ipcOut: message }), disconnect: () => port.post({ ipcDisconnect: true }) } : null;
  const { channel: _channel, ...given } = run;
  const process = runNode({ ...given, vfs, spawnChild, transport, ipc, write: (fd, data) => (typeof data === "string" ? port.post({ output: fd, text: data }) : port.post({ output: fd, data }, [data.buffer])) });
  running = process;
  process.exit.then((code) => { flush(); port.post({ exit: code }); });
});
port.post({ ready: true });

function* walk(tree, dir) {
  for (const name of tree.fs.readdir(dir)) {
    const path = `${dir === "/" ? "" : dir}/${name}`;
    yield path;
    try { if (tree.fs.lstat(path).isDirectory()) yield* walk(tree, path); } catch { /* gone */ }
  }
}
