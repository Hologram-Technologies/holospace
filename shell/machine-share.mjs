// One running machine for every page of this origin that opens it (docs/Q-BOT-PHASE2.md, the owner's point 1).
//
// A machine runs in one page's own worker: the page that opened it first owns it, chosen by a Web Lock named by the
// machine's label. Every other page of the origin that opens the same machine attaches to that owner over a
// BroadcastChannel of the same name: the console comes out to it, and its keys, its terminal's size, the shared folder
// (`/workspace`) and its commands go in, answered by the owner's worker. So Q's tools and the Computer tab in Q's home,
// and the IDE's terminal in space.html, use one Debian, with one console and one set of files.
//
// The worker stays a dedicated one: a shared worker crashed the page whenever the machine slept, in Chromium and
// Firefox. Who may send input is still decided in the owner page, by the hold word: a person typing in an attached
// page is told to the owner's worker like any key, and the worker tells every page the person typed.
//
// When the owner page closes, or its machine sleeps, the lock goes and every attached page is told; its console says
// so in one line. When a page owns the machine again, it says so on the channel and the attached pages carry on.
// A channel and a lock reach only this origin's pages, which are Hologram's own; a View runs sealed in another origin.

const OPEN = new Set(["wsList", "wsRead", "wsWrite", "wsDelete", "input", "size", "note", "lazyStatus"]);
const nameOf = (share) => `holospace-machine ${share}`;
const id = () => (globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`);
const usable = () => Boolean(globalThis.navigator?.locks?.request) && typeof BroadcastChannel === "function";

/** Whether another page owns the machine `share` now (its lock is held). False where the browser has no locks. */
export async function ownedElsewhere(share) {
  if (!usable()) return false;
  return navigator.locks.request(nameOf(share), { ifAvailable: true }, (lock) => lock === null);
}

/**
 * This page owns the machine `share`: takes its lock, and answers attached pages. `call(kind, payload)` asks this page's
 * worker; `recent()` is what the console printed lately; `answered()` whether its shell has answered; `terminals(d)`
 * counts a terminal an attached page opened (d = 1) or closed (-1). Gives { tell(event), close() }.
 */
export async function own(share, { call, recent, answered, terminals }) {
  if (!usable()) return { tell() {}, close() {} };
  const name = nameOf(share);
  let release;
  const held = new Promise((resolve) => { navigator.locks.request(name, () => { resolve(); return new Promise((r) => { release = r; }); }).catch(() => resolve()); });
  await held;
  const channel = new BroadcastChannel(name);
  channel.onmessage = async ({ data }) => {
    if (data?.type === "hello") { channel.postMessage({ type: "here", to: data.from, recent: recent().slice(-65_536), answered: answered() }); return; }
    if (data?.type === "terminal") { terminals(data.open ? 1 : -1); return; }
    if (data?.type !== "call") return;
    try {
      if (!OPEN.has(data.kind)) throw Object.assign(new Error(`${data.kind} is not asked of a machine another page runs`), { code: "machine.attached" });
      const value = await call(data.kind, data.payload ?? {});
      channel.postMessage({ type: "reply", to: data.from, rid: data.rid, ok: true, value });
    } catch (error) {
      channel.postMessage({ type: "reply", to: data.from, rid: data.rid, ok: false, error: String(error?.message ?? error), code: error?.code ?? null });
    }
  };
  // Pages that attached while it slept, or to an owner that left, carry on with this one.
  channel.postMessage({ type: "here", to: null, recent: recent().slice(-65_536), answered: answered() });
  return {
    /** What the machine said (output, note, typed, ready), for every attached page. */
    tell: (event) => { try { channel.postMessage(event); } catch { /* a closed channel */ } },
    close: () => { try { channel.postMessage({ type: "gone" }); } catch { /* closed */ } channel.close(); release?.(); },
  };
}

/**
 * Attach to the page that owns the machine `share`, if one does. Gives the same face startMachine gives (machine-app.mjs),
 * answered by the owner, or null when no page owns it (or none answers within `timeoutMs`). `runTask(shared, command,
 * options)` runs a command through the shared folder (machine-tasks.mjs). `gone` is the line the console shows when the
 * owner leaves.
 */
export async function attach(share, { runTask, timeoutMs = 4000, gone = "\r\n[The page that runs this computer closed it. Open Q's home to wake it.]\r\n" } = {}) {
  if (!(await ownedElsewhere(share))) return null;
  const me = id();
  const channel = new BroadcastChannel(nameOf(share));
  const listeners = new Set();
  const typed = new Set();
  const pending = new Map();
  let printed = "";
  let rid = 0;
  let here = false;
  let settle;
  const ready = new Promise((resolve) => { settle = resolve; });
  const greeted = new Promise((resolve) => {
    channel.onmessage = ({ data }) => {
      if (data?.type === "here" && (data.to === me || data.to === null)) {
        if (!here && data.to === me) printed = data.recent ?? "";
        here = true;
        if (data.answered) settle({ answered: true });
        resolve(true);
        return;
      }
      if (data?.type === "output" || data?.type === "note") { printed += data.text; for (const f of listeners) f(data.text); return; }
      if (data?.type === "ready") { settle({ answered: Boolean(data.answered) }); return; }
      if (data?.type === "typed") { for (const f of typed) f(); return; }
      if (data?.type === "gone") { here = false; printed += gone; for (const f of listeners) f(gone); return; }
      if (data?.type === "reply" && data.to === me) {
        const done = pending.get(data.rid);
        pending.delete(data.rid);
        if (done) data.ok ? done.resolve(data.value) : done.reject(Object.assign(new Error(data.error), { code: data.code }));
      }
    };
  });
  channel.postMessage({ type: "hello", from: me });
  const answered = await Promise.race([greeted, new Promise((resolve) => setTimeout(() => resolve(false), timeoutMs))]);
  if (!answered) { channel.close(); return null; }
  const call = (kind, payload = {}) => new Promise((resolve, reject) => {
    if (!here) { reject(Object.assign(new Error("the page that ran this computer closed it"), { code: "machine.gone" })); return; }
    const n = ++rid;
    pending.set(n, { resolve, reject });
    channel.postMessage({ type: "call", from: me, rid: n, kind, payload });
  });
  const shared = Object.freeze({
    list: (path) => call("wsList", { path }),
    read: async (path) => { const bytes = await call("wsRead", { path }); return bytes ? new Uint8Array(bytes) : undefined; },
    write: (path, bytes) => call("wsWrite", { path, bytes: new Uint8Array(bytes).slice().buffer }),
    remove: (path) => call("wsDelete", { path }),
  });
  return {
    attached: true,
    loadMs: 0,
    resumeMs: 0,
    hotBytes: null,
    runner: true,
    stored: null,
    lazyStatus: () => call("lazyStatus"),
    ready,
    shared,
    onTyped: (f) => { typed.add(f); return () => typed.delete(f); },
    agentType: (text) => call("input", { text: String(text), who: "agent" }),
    recent: () => printed,
    note: (text) => call("note", { text }),
    task: (command, options = {}) => runTask(shared, command, options),
    sleep: async () => { throw Object.assign(new Error("the page that runs this computer puts it to sleep"), { code: "machine.attached" }); },
    // A View's request is a command line: answered by the runner, its output as the answer.
    run: async (command) => { const r = await runTask(shared, command); return `${r.stdout}${r.stderr}`.replace(/\n+$/, ""); },
    output: (listener) => { listeners.add(listener); return () => listeners.delete(listener); },
    terminal: (listener) => {
      listeners.add(listener);
      listener(printed.slice(-65_536));
      channel.postMessage({ type: "terminal", open: true });
      return {
        write: (text) => call("input", { text: String(text) }),
        resize: (cols, rows) => call("size", { cols, rows }).catch(() => false),
        close: () => { if (listeners.delete(listener)) channel.postMessage({ type: "terminal", open: false }); },
      };
    },
    display: { frame: async () => null, send: async () => false },
    stop: () => { channel.close(); },
  };
}
