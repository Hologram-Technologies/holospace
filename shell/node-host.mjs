// Starts a Node process (node/runtime.mjs) in a worker of its own over the live tree, and gives it WebContainers'
// process shape: output (a ReadableStream of text, stdout and stderr as the terminal shows them), input, exit, kill.
// The process gets a copy of the tree and the runtime kernel's resolve answers. What it changes in its copy reaches
// the live tree while it runs (node-worker.mjs posts each change; they are applied here in order), and what anyone
// else changes in the live tree is sent to it while it runs, so a parent sees what its child wrote. A child process
// it asks for is started by `onSpawn`. Nothing here decides anything: resolution is the kernel's (HK-20), from its
// table of answers. Its listens and connections go to `network` (network.mjs), the container's loopback.
import { scriptURL } from "./trusted-types.mjs";
import { applyState, stateOf } from "./node/tree-state.mjs";
import { sharedSnapshot } from "./vfs.mjs";

const inBrowser = () => typeof Worker === "function" && (typeof window === "object" || typeof WorkerGlobalScope !== "undefined");
const ENTRY = () => new URL(inBrowser() ? "./node-worker.bundle.mjs" : "./node-worker.mjs", import.meta.url);
let live = 0;
// Compiled WebAssembly, by the BLAKE3 label of its bytes (node/wasm-memo.mjs): given to every process started after.
const COMPILED = new Map();
const KEEP = 16;
/** How many Node processes are running now. */
export const nodeProcesses = () => live;

async function startWorker(entry, { stackSizeMb } = {}) {
  if (inBrowser()) {
    const worker = new Worker(scriptURL(entry), { type: "module" });
    return { post: (m, transfer = []) => worker.postMessage(m, transfer), end: () => worker.terminate(), set onmessage(f) { worker.onmessage = (e) => f(e.data); }, set onerror(f) { worker.onerror = (e) => { e.preventDefault?.(); f(new Error(e.message ?? "the Node worker failed")); }; } };
  }
  const { Worker: NodeWorker } = await import(/* @vite-ignore */ "node:worker_threads");
  // A worker_threads Worker's stack, as asked (resourceLimits.stackSizeMb); a page's workers have the browser's.
  const worker = new NodeWorker(entry, stackSizeMb ? { resourceLimits: { stackSizeMb } } : {});
  return { post: (m, transfer = []) => worker.postMessage(m, transfer), end: () => worker.terminate(), set onmessage(f) { worker.on("message", f); }, set onerror(f) { worker.on("error", f); } };
}

/**
 * Runs `argv` (after `node`) over `vfs` in `cwd`, the workspace at `root`, with `table` (the kernel's resolve
 * answers). Gives { output, input, exit, kill, resize }, as @holospace/api's spawn gives: `output` is stdout and stderr
 * together, as a terminal shows them; `onOutput(fd, text)` hears each write with its stream as well. `onSpawn(spec,
 * { output(fd, text), exit(code), error(error) })` starts a child process and gives { input(text), end(), kill() }.
 * `channel` ({ port, data }) is a MessagePort the process's host speaks to it on, with what it is told before it runs:
 * the program finds both at globalThis[Symbol.for("holospace.channel")] (electron/main.cjs is one such program's
 * module). `guard(path)` is asked before a change the process made is taken into the live tree: a refusal's name
 * keeps it out, and the process is told so on stderr. `nativeAddon` names the refusal a require of a .node file gives.
 */
export async function spawnNode({ vfs, argv, env = {}, cwd = "/", root = "/", table, entry = ENTRY(), onOutput = null, onData = null, onSpawn = null, version, network = null, worker = null, ipc = false, onMessage = null, onDisconnect = null, channel = null, guard = null, nativeAddon = null }) {
  const port = await startWorker(entry, { stackSizeMb: worker?.stackSizeMb });
  live += 1;
  let ended = false;
  let controller;
  const output = new ReadableStream({ start: (c) => { controller = c; } });
  let resolveExit;
  const exit = new Promise((resolve) => { resolveExit = resolve; });
  // What this process changed is applied here; the live tree's own announcement of it is not sent back.
  const own = new Set();
  let watcher = null;
  const children = new Map();
  const decoders = {};
  // Input sent before the process runs waits for it.
  let started = false;
  const waiting = [];
  const toStdin = (message) => { if (ended) return; if (started) port.post(message); else waiting.push(message); };
  // The network: this process's listens (id -> [port, accept]) and its ends of connections (conn -> the other end).
  const listening = new Map();
  const peers = new Map();
  let accepted = 0;
  const finish = (code) => {
    if (ended) return;
    ended = true;
    live -= 1;
    for (const [p, accept] of listening.values()) network?.unlisten(p, accept);
    listening.clear();
    for (const peer of peers.values()) { try { peer.close(); } catch { /* gone */ } }
    peers.clear();
    watcher?.close();
    for (const child of children.values()) { try { child.kill(); } catch { /* ended */ } }
    port.end();
    try { controller.close(); } catch { /* closed */ }
    resolveExit(code);
  };
  // Every other change to the live tree reaches the process, gathered within one turn.
  const outgoing = new Set();
  let sending = null;
  const send = () => { sending = null; if (ended || outgoing.size === 0) return; const paths = [...outgoing]; outgoing.clear(); port.post({ external: paths.map((path) => [path, stateOf(vfs, path)]) }); };
  // The end of a connection that is this process's: what reaches it is posted to it.
  const toProcess = (conn) => ({
    data: (bytes) => { if (!ended && peers.has(conn)) port.post({ netData: { conn, bytes } }); },
    end: () => { if (!ended && peers.has(conn)) port.post({ netEnd: { conn } }); },
    close: () => { if (peers.delete(conn) && !ended) port.post({ netClose: { conn } }); },
  });
  port.onmessage = (message) => {
    if (ended) return;
    // A forked process's channel to its parent: what it sends, and its end closing.
    if (message.ipcOut !== undefined) { onMessage?.(message.ipcOut); return; }
    if (message.ipcDisconnect) { onDisconnect?.(); return; }
    if (message.output !== undefined) {
      // As written: to onData (bytes stay bytes, for a parent reading a binary protocol); as text to onOutput and the
      // terminal, each stream decoded on its own so a character split across writes stays whole.
      const data = message.data ?? message.text;
      onData?.(message.output, data);
      const text = typeof data === "string" ? data : (decoders[message.output] ??= new TextDecoder()).decode(data, { stream: true });
      if (text) { onOutput?.(message.output, text); controller.enqueue(text.replace(/\n/g, "\r\n")); }
    }
    else if (message.changes) for (const [path, state] of message.changes) {
      const refused = guard?.(path, state) ?? null;
      if (refused) { const text = `node: the change to ${path} was not taken: refused (${refused})\n`; onData?.(2, text); onOutput?.(2, text); controller.enqueue(text.replace(/\n/g, "\r\n")); continue; }
      own.add(path); try { applyState(vfs, path, state); } catch (error) { own.delete(path); controller.enqueue(`node: the change to ${path} was not taken: ${error.message}\r\n`); } }
    else if (message.spawn) {
      const { id, ...spec } = message.spawn;
      if (!onSpawn) { port.post({ childError: { id, message: `spawn ${spec.command} ENOENT: this process cannot start others here`, code: "ENOENT" } }); return; }
      // What the parent writes, ends or kills before the child has started is held, in order, and given to it once it
      // has: a parent writes to a child's stdin as soon as spawn() returns.
      const held = [];
      const early = { input: (data) => held.push(["input", data]), end: () => held.push(["end"]), kill: () => held.push(["kill"]), send: (m) => held.push(["send", m]), disconnect: () => held.push(["disconnect"]) };
      children.set(id, early);
      const started = (child) => {
        if (children.get(id) !== early) { if (held.some(([what]) => what === "kill")) child.kill(); return; }
        children.set(id, child);
        for (const [what, data] of held.splice(0)) child[what](data);
      };
      Promise.resolve(onSpawn(spec, {
        output: (fd, data) => { if (ended) return; if (typeof data === "string") port.post({ child: { id, fd, text: data } }); else { const bytes = data.slice(); port.post({ child: { id, fd, data: bytes } }, [bytes.buffer]); } },
        // What the child wrote reaches this process before its exit does, as in Node: changes still waiting go first.
        exit: (code) => { children.delete(id); if (ended) return; clearTimeout(sending); send(); port.post({ childExit: { id, code } }); },
        error: (error) => { children.delete(id); if (!ended) port.post({ childError: { id, message: String(error?.message ?? error), code: error?.code } }); },
        // A forked child's channel: what it sends this process, and its end closing.
        message: (m) => { if (!ended) port.post({ childMessage: { id, message: m } }); },
        disconnected: () => { if (!ended) port.post({ childDisconnected: { id } }); },
      })).then((child) => { if (child) started(child); else if (children.get(id) === early) children.delete(id); }, (error) => { if (children.get(id) === early) children.delete(id); return Promise.reject(error); }).catch((error) => { if (!ended) port.post({ childError: { id, message: String(error?.message ?? error), code: error?.code } }); });
    }
    else if (message.netData) peers.get(message.netData.conn)?.data(message.netData.bytes);
    else if (message.netEnd) peers.get(message.netEnd.conn)?.end();
    else if (message.netClose) { const peer = peers.get(message.netClose.conn); peers.delete(message.netClose.conn); peer?.close(); }
    else if (message.listen) {
      const { id } = message.listen;
      if (!network) { port.post({ listenError: { id, code: "ERR_NOT_PROVIDED", message: "this process was started without a network" } }); return; }
      // Each connection to the port: an end here that posts to the process, and the process's end that it gives back.
      const accept = (toClient) => {
        if (ended) return null;
        const conn = `a${(accepted += 1)}`;
        peers.set(conn, toClient);
        port.post({ accept: { id, conn } });
        return toProcess(conn);
      };
      try { const given = network.listen(message.listen.port, accept); listening.set(id, [given, accept]); port.post({ listening: { id, port: given } }); }
      catch (error) { port.post({ listenError: { id, code: error.code, message: error.message } }); }
    }
    else if (message.unlisten) { const l = listening.get(message.unlisten.id); listening.delete(message.unlisten.id); if (l) network.unlisten(l[0], l[1]); }
    else if (message.connect) {
      const { conn } = message.connect;
      const peer = network?.connect(message.connect.port, toProcess(conn));
      if (!peer) { port.post({ connectError: { conn, code: "ECONNREFUSED" } }); return; }
      peers.set(conn, peer);
      port.post({ connected: { conn } });
    }
    else if (message.compiled) { COMPILED.delete(message.compiled.key); COMPILED.set(message.compiled.key, message.compiled.module); while (COMPILED.size > KEEP) COMPILED.delete(COMPILED.keys().next().value); }
    else if (message.childInput) children.get(message.childInput.id)?.input(message.childInput.data ?? message.childInput.text);
    else if (message.childEnd) children.get(message.childEnd.id)?.end();
    else if (message.childKill) children.get(message.childKill.id)?.kill();
    else if (message.childSend) children.get(message.childSend.id)?.send?.(message.childSend.message);
    else if (message.childDisconnect) children.get(message.childDisconnect.id)?.disconnect?.();
    else if (message.exit !== undefined) finish(message.exit);
    else if (message.ready) {
      // In a tab, the tree's files go as Blobs: shared with every other worker, read only when a process opens them.
      const transfer = [...(worker?.port ? [worker.port] : []), ...(channel?.port ? [channel.port] : [])];
      port.post({ run: { snapshot: inBrowser() ? sharedSnapshot(vfs) : vfs.snapshot(), argv, env, cwd, root, table, ...(version ? { version } : {}), ...(worker ? { worker } : {}), ...(ipc ? { ipc: true } : {}), ...(channel ? { channel } : {}), ...(nativeAddon ? { nativeAddon } : {}), wasm: [...COMPILED] } }, transfer);
      started = true;
      for (const message of waiting.splice(0)) port.post(message);
      watcher = vfs.fs.watch("/", { recursive: true }, (_event, name) => {
        const path = `/${name}`;
        if (own.delete(path)) return;
        outgoing.add(path);
        sending ??= setTimeout(send, 0);
      });
    }
  };
  // A worker that fails says why on stderr, to whoever reads this process (a parent reading its bytes too).
  port.onerror = (error) => { const text = `node: ${error?.message ?? error}\n`; onData?.(2, text); onOutput?.(2, text); controller.enqueue(text.replace(/\n/g, "\r\n")); finish(1); };
  return {
    output,
    // What is written is the process's stdin, in order, once it runs; closing it ends stdin.
    input: new WritableStream({ write: (chunk) => toStdin({ stdin: typeof chunk === "string" ? chunk : new Uint8Array(chunk) }), close: () => toStdin({ stdinEnd: true }) }),
    exit,
    kill: () => finish(143),
    resize() {},
    // A forked process's channel, from its parent: a message, and the parent's end closing.
    send: (message) => toStdin({ ipc: message }),
    disconnect: () => toStdin({ ipcDisconnect: true }),
  };
}
