// A machine-backed app: an app whose own code names a whole machine for its holospace to run.
//
// A Prism app is a model compiled to a small guest that answers one request at a time, and a View that
// may not run WebAssembly or reach the network. Neither can hold a 64-bit Linux. So the app does not
// carry the machine; it names it. Asked the fixed request `holospace.machine`, its own code answers
// `machine blake3:<label>`, and an acceptance vector records that answer, so the app's own label pins it.
// The label is that of a small record (holospace/machine/1) naming every part of the machine by its own
// BLAKE3 label: the emulator's module and wasm, and the packed snapshot with its SHA-256 and length.
//
// The holospace fetches each part by its label, takes it only if its bytes are that label, resumes the
// machine in a worker, and answers the app's View from it: a request is a command line, and the answer
// is what the machine printed before it was back at its prompt. An app that answers the question with
// anything else is an ordinary app, and nothing here runs.
import { labelOf } from "./store.mjs";
import { scriptURL } from "./trusted-types.mjs";
import { RUNNER_SCRIPT, runTask } from "./machine-tasks.mjs";
import { attach, own } from "./machine-share.mjs";
import { PACK_REQUESTS } from "./machine-pieces.mjs";

/**
 * The machine's plan, from the kernels: the agent kernel's pack word (HK-99) and the store's admission word, each asked
 * every request it can be asked here, once, as the machine starts. The worker decides nothing: it looks its answers up
 * (it must answer the emulator at once, and the kernels answer asynchronously). Null with no kernels.
 */
export const ADMISSION_REQUESTS = Object.freeze(["matches blake3 runtime none", "differs blake3 runtime none"]);
export async function machinePlan(kernels) {
  if (!kernels?.pack || !kernels?.admission) return null;
  const [pack, admission] = await Promise.all([
    Promise.all(PACK_REQUESTS.map(async (line) => [line, await kernels.pack.decide(line)])),
    Promise.all(ADMISSION_REQUESTS.map(async (line) => [line, await kernels.admission.decide(line)])),
  ]);
  return { pack: Object.fromEntries(pack), admission: Object.fromEntries(admission) };
}

export const MACHINE_QUESTION = "holospace.machine";
const ANSWER = /^machine (blake3:[0-9a-f]{64})$/;
const LABEL = /^blake3:[0-9a-f]{64}$/;
const refuse = (code, message) => { throw Object.assign(new Error(message), { code }); };
const enc = new TextEncoder();

/** The label of the machine an opened app names, or null when it names none. */
export async function machineOf(opened) {
  if (typeof opened?.dispatch !== "function") return null;
  let said;
  try { said = new TextDecoder("utf-8", { fatal: true }).decode(await opened.dispatch(enc.encode(MACHINE_QUESTION))); } catch { return null; }
  return ANSWER.exec(said)?.[1] ?? null;
}

/**
 * Fetch a machine by its label: the record, then each part it names, every one taken only if its bytes
 * are its label. `from` is the folder that serves each part under the 64 hex of its label.
 * Gives { record, module, wasm, snapshot, fetchMs, checkMs }, or { catalog: [{ id, name, line, machine }] } when
 * the label names a catalog of machines (holospace/machines/1): the caller picks one and fetches it the same way.
 */
export async function fetchMachine(name, { from, fetchBytes = defaultFetch, byName = true, hot = true } = {}) {
  if (!LABEL.test(name ?? "")) refuse("machine.name", `${JSON.stringify(name)} is not the BLAKE3 label of a machine`);
  const started = performance.now();
  const byLabel = async (label, what) => {
    if (!LABEL.test(label ?? "")) refuse("machine.record", `the machine's ${what} is not named by a BLAKE3 label`);
    const bytes = await fetchBytes(new URL(label.slice(7), from).href);
    if (labelOf(bytes) !== label) refuse("machine.altered", `the machine's ${what} at ${from} is ${labelOf(bytes)}, not ${label}`);
    return bytes;
  };
  // A part the record also names gzipped (`zipped`): that is fetched, checked, unpacked, and the unpacked bytes
  // checked against the part's own label. A record without it is fetched as before.
  const unzipped = async (label, zipped, what) => {
    if (!zipped) return byLabel(label, what);
    const packed = await byLabel(zipped, `${what} (gzipped)`);
    const bytes = new Uint8Array(await new Response(new Response(packed).body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer());
    if (labelOf(bytes) !== label) refuse("machine.altered", `the machine's ${what}, unpacked, is ${labelOf(bytes)}, not ${label}`);
    return bytes;
  };
  const record = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(await byLabel(name, "record")));
  // A catalog (holospace/machines/1): the machines the app offers, each by its label, for the visitor to pick.
  if (record?.schema === "holospace/machines/1") {
    const machines = Array.isArray(record.machines) ? record.machines : [];
    if (machines.length === 0 || !machines.every((m) => typeof m?.id === "string" && typeof m?.name === "string" && LABEL.test(m?.machine ?? ""))) refuse("machine.record", "the app's catalog of machines is not well formed");
    // Where each system's source is and its license, when the catalog says (an https URL only).
    const https = (list) => (Array.isArray(list) ? list : [list]).filter((s) => /^https:\/\//.test(s ?? ""));
    return { catalog: machines.map(({ id, name, line = "", machine, source, license }) => ({ id, name, line: String(line), machine, ...(https(source).length ? { source: https(source) } : {}), ...(typeof license === "string" && license ? { license } : {}) })) };
  }
  if (record?.schema !== "holospace/machine/1" && record?.schema !== "holospace/machine/2") refuse("machine.record", "the machine's record is not a holospace/machine record");
  // One emulator runs both: an x86-64 machine, and a PC that starts in real mode (i686: DOS, early Linux).
  if (record.arch !== "x86_64" && record.arch !== "i686") refuse("machine.arch", `this holospace runs no ${record.arch} machine`);
  // By name (holospace/machine/2): the emulator, the manifest and the hot pack now, all at once; the
  // machine fetches the rest as it reaches it (machine-pieces.mjs).
  if (byName && record.named) {
    // `hot: false` leaves the hot pack to the worker, which fetches it only for what the browser's store lacks.
    const early = [record.named.hot?.index, ...(hot ? [record.named.hot?.pack] : []), record.named.warm?.index].filter(Boolean);
    const zipped = { [record.named.hot?.pack]: record.named.hot?.gz };
    // The console's boot, as the machine printed it when it was built (`boot`, up to its login prompt): shown first in
    // a terminal on its console, as a computer's screen shows its boot. Only the bytes its label names; else none.
    const boot = record.boot ? byLabel(record.boot, "boot log").catch(() => null) : null;
    const [module, wasm, manifest, ...packs] = await Promise.all([unzipped(record.emulator?.module, record.emulator?.gz?.module, "emulator module"), unzipped(record.emulator?.wasm, record.emulator?.gz?.wasm, "emulator"), byLabel(record.named.manifest, "manifest"), ...early.map((l) => unzipped(l, zipped[l], "hot pack"))]);
    return { record, module, wasm, manifest, packs: Object.fromEntries(early.map((l, i) => [l, packs[i]])), boot: await boot, from, fetchMs: Math.round(performance.now() - started), checkMs: 0 };
  }
  const [module, wasm, packed] = await Promise.all([unzipped(record.emulator?.module, record.emulator?.gz?.module, "emulator module"), unzipped(record.emulator?.wasm, record.emulator?.gz?.wasm, "emulator"), byLabel(record.snapshot?.packed, "snapshot")]);
  const fetched = performance.now();
  const snapshot = new Uint8Array(await new Response(new Response(packed).body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer());
  const sha = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", snapshot)), (b) => b.toString(16).padStart(2, "0")).join("");
  if (snapshot.length !== record.snapshot.bytes || sha !== record.snapshot.sha256) refuse("machine.snapshot", "the unpacked snapshot is not the one the record names");
  return { record, module, wasm, snapshot, fetchMs: Math.round(fetched - started), checkMs: Math.round(performance.now() - fetched) };
}

async function defaultFetch(url) {
  const response = await fetch(url, { cache: "force-cache" });
  if (!response.ok) refuse("machine.fetch", `${url} answered ${response.status}`);
  return new Uint8Array(await response.arrayBuffer());
}

/**
 * A `fetchBytes` for {@link fetchMachine} that asks every one of `places` (folders serving objects under the 64 hex of
 * their labels) for the object a URL names, as the machine's packs are asked (machine-pieces.mjs): a place that
 * refuses for load (429, 5xx), lacks it (404), gives no answer the page may read (status 0: a refusal without a CORS
 * header, or the network) or serves other bytes is passed over at once, and once every place has, the round is
 * tried again after Retry-After, else 1 s doubling, for six rounds. A public gateway that throttles then costs a
 * wait, not the machine.
 */
export function fetchAcross(places, { rounds = 6 } = {}) {
  const retry = (status) => status === 0 || status === 404 || status === 429 || status >= 500;
  return async (url) => {
    const hex = new URL(url).pathname.split("/").pop();
    let last = "no place";
    for (let round = 0; round < rounds; round++) {
      let after = 0;
      for (const place of places) {
        const at = new URL(hex, place).href;
        const response = await fetch(at, { cache: "force-cache" }).catch(() => null);
        if (response?.ok) {
          const bytes = new Uint8Array(await response.arrayBuffer());
          if (labelOf(bytes) === `blake3:${hex}`) return bytes;
          last = `${at} served other bytes`;
          continue;
        }
        if (response && !retry(response.status)) refuse("machine.fetch", `${at} answered ${response.status}`);
        last = `${at} answered ${response?.status ?? "nothing"}`;
        after = Math.max(after, Number(response?.headers.get("retry-after")) || 0);
      }
      if (round + 1 < rounds) await new Promise((done) => setTimeout(done, after > 0 ? Math.min(after * 1000, 60_000) : 1000 * 2 ** round));
    }
    refuse("machine.fetch", last);
  };
}

// Control sequences dropped, carriage returns and backspaces honoured: what the screen would show.
export function plain(text) {
  let out = "";
  // A carriage return before a line feed ends the line; it erases nothing (the shell's line editor wraps a
  // long command line with "\r\r\n").
  for (const part of text.replace(/\u001b\[[0-9;?]*[ -\/]*[@-~]|\u001b\][^\u0007]*\u0007|\u001b[@-_]/g, "").replace(/\r+\n/g, "\n").split(/(\n|\r|\u0008)/)) {
    if (part === "\n") out += "\n";
    else if (part === "\r") out = out.slice(0, out.lastIndexOf("\n") + 1);
    else if (part === "\u0008") { if (out && !out.endsWith("\n")) out = out.slice(0, -1); }
    else out += part;
  }
  return out;
}

/**
 * What a command printed: past its echo (`echoed`, the line feed ending it) and up to the prompt (`back`), every line
 * ending just before the prompt dropped. How many endings the screen shows there depends on how the output arrived
 * (a slower browser can see "running", then a line ending, then the next prompt's own line start, as separate reads).
 */
export function answerBetween(seen, echoed, back) {
  return seen.slice(echoed + 1, back).replace(/\n+$/, "");
}

/**
 * Where the echo of `line` ends in `seen` (the line feed after it), or -1 before it has all been echoed.
 * The shell breaks a command line longer than its terminal is wide, so the echo is the command's own
 * characters with line feeds among them; anything else there, and the echo ends at the first line feed.
 */
export function echoEnd(seen, line) {
  let i = 0;
  for (let j = 0; j < line.length; ) {
    if (i >= seen.length) return -1;
    if (seen[i] === line[j]) { i++; j++; }
    else if (seen[i] === "\n") i++;
    else return seen.indexOf("\n");
  }
  return seen.indexOf("\n", i);
}

/**
 * Resume a fetched machine in a worker (machine-worker.mjs, given the bytes checked above) and answer
 * command lines from it, one at a time. Gives { run(command), output(listener), stop(), loadMs, resumeMs }.
 *   run(command)   resolves to what the machine printed for it, up to its next prompt, at most `maximum`
 *                  bytes (the end is kept), or what it had printed when `timeoutMs` passed
 *   task(command)  runs it through the shared folder instead (machine-tasks.mjs): { stdout, stderr, exitCode }
 *   sleep()        puts a machine resumed by name to sleep: its pieces kept by label in the browser, its manifest given
 * `own`: a manifest a sleep gave, to wake that machine instead of the published one (the record's pieces still serve
 * what it shares with it). `tasks`: write the task runner into the shared folder at this wake (default yes).
 */
export async function startMachine(machine, { worker = new URL("./machine-worker.mjs", import.meta.url), maximum = 16384, timeoutMs = 30_000, fetchOut = null, authority = null, blocks = null, compiled = true, own: ownManifest = null, tasks = true, keep = true, share = null, kernels = null } = {}) {
  // `share`: the name every page of this origin gives this machine (machine-share.mjs). A page that finds another page
  // running it attaches to that one, and gets the same face, answered there; the first to open it owns it.
  if (share) {
    const attached = await attach(share, { runTask });
    if (attached) return attached;
  }
  // One dedicated worker. A shared worker crashed the page whenever the machine was put to sleep, in Chromium and
  // Firefox alike (docs/Q-BOT-PHASE2.md); other pages attach to this one instead.
  const process = new Worker(scriptURL(worker), { type: "module" });
  const moduleUrl = URL.createObjectURL(new Blob([machine.module], { type: "text/javascript" }));
  // The pages attached to this machine (machine-share.mjs): told what it says, let go of when it ends.
  let owner = null;
  let answered = false;
  const end = () => { owner?.close(); owner = null; process.terminate(); URL.revokeObjectURL(moduleUrl); };
  const waiting = new Map();
  const listeners = new Set();
  // Told whenever the person types at this machine, on this page or another that runs it.
  const typedBy = new Set();
  let next = 0;
  // A machine built with its boot kept starts with that boot printed, as it was, then its live output after.
  let printed = machine.boot ? new TextDecoder().decode(machine.boot) : "";
  let lastCrash = null;
  // Terminals open on the console (terminal()): while there is one, it answers the shell's questions.
  let terminals = 0;
  // Settled once the guest's shell answers (the worker says so when its clock's prompt is back); a machine whose
  // shell is not set a clock (a PC whose screen is its console) is ready once it runs.
  let settle;
  const ready = new Promise((resolve) => { settle = resolve; });
  if (!machine.record?.prompt) settle({ answered: false });
  process.onmessage = ({ data }) => {
    if (data.kind === "ready") { answered = Boolean(data.answered); settle({ answered: data.answered }); owner?.tell({ type: "ready", answered: data.answered }); return; }
    if (data.kind === "output") {
      owner?.tell({ type: "output", text: data.text });
      // The shell asks the terminal where its cursor is and waits for the answer; there is no terminal here.
      if (terminals === 0 && data.text.includes("\u001b[6n")) call("input", { text: "\u001b[1;1R", who: "page" }).catch(() => {});
      printed += data.text;
      for (const listener of listeners) listener(data.text);
      return;
    }
    if (data.kind === "halted") { printed += "\n[the machine powered off]\n"; return; }
    // The emulator failed in its own run: kept, so the page's status and a test can say how.
    if (data.kind === "crashed") { lastCrash = { error: data.error, stack: data.stack, at: data.at }; printed += `\n[the machine stopped: ${data.error}]\n`; for (const listener of listeners) listener(`\r\n[the machine stopped: ${data.error}]\r\n`); return; }
    // What another page did on this machine, shown on every view of its console as that page marked it (Q's commands).
    if (data.kind === "note") { printed += data.text; for (const listener of listeners) listener(data.text); owner?.tell({ type: "note", text: data.text }); return; }
    if (data.kind === "typed") { for (const f of typedBy) f(); owner?.tell({ type: "typed" }); return; }
    // The guest's network asks the page to fetch a URL it may not (machine-net.mjs): the whole request, through
    // `fetchOut` (the router extension's CORS-free fetch), or not at all; the whole answer goes back, or why not.
    if (data.kind === "fetch-out") {
      const init = { method: data.method ?? "GET", headers: data.headers ?? [], body: data.body ? new Uint8Array(data.body) : undefined };
      Promise.resolve(fetchOut ? fetchOut(data.url, init) : null).then((answer) => {
        const body = answer?.body ? new Uint8Array(answer.body).slice().buffer : null;
        const headers = Array.isArray(answer?.headers) ? answer.headers : [];
        const sent = body ? { status: answer.status, statusText: answer.statusText ?? "", headers, body, url: answer.url ?? null, redirected: Boolean(answer.redirected) } : null;
        call("fetchedOut", { fid: data.fid, answer: sent }, body ? [body] : []).catch(() => {});
      }, (error) => call("fetchedOut", { fid: data.fid, answer: { error: String(error?.message ?? error) } }).catch(() => {}));
      return;
    }
    const done = waiting.get(data.id);
    waiting.delete(data.id);
    if (done) data.ok ? done.resolve(data.value) : done.reject(Object.assign(new Error(data.stack ? `${data.error}
(in the machine's worker, during ${data.kind ?? "a request"})
${data.stack}` : data.error), { code: data.code }));
  };
  const call = (kind, payload = {}, transfer = []) => new Promise((resolve, reject) => {
    const id = ++next;
    waiting.set(id, { resolve, reject });
    process.postMessage({ id, kind, ...payload }, transfer);
  });
  const wasm = machine.wasm.slice().buffer;
  let started;
  if (machine.manifest) {
    const manifest = machine.manifest.slice().buffer;
    const packs = Object.fromEntries(Object.entries(machine.packs ?? {}).map(([l, b]) => [l, b.slice().buffer]));
    const mine = ownManifest ? new Uint8Array(ownManifest).slice().buffer : null;
    started = await call("startLazy", { module: moduleUrl, wasm, manifest, packs, named: machine.record.named, from: machine.places ?? machine.from, mirror: machine.record.mirror ?? null, blocks, compiled: compiled ? machine.record.compiled ?? null : null, setClock: Boolean(machine.record.prompt), authority, own: mine, runner: tasks && machine.record.prompt ? RUNNER_SCRIPT : null, keep, emulator: machine.record.emulator?.wasm ?? null, plan: await machinePlan(kernels).catch(() => null) }, [wasm, manifest, ...Object.values(packs), ...(mine ? [mine] : [])]);
  } else {
    const snapshot = machine.snapshot.slice().buffer;
    started = await call("start", { module: moduleUrl, wasm, snapshot, arch: machine.record.arch }, [wasm, snapshot]);
  }
  // The prompt as the screen shows it, as what was printed is compared: Debian's bash puts a control sequence
  // (bracketed paste on, ESC [?2004h) before each prompt, which Alpine's shell does not.
  const prompt = typeof machine.record.prompt === "string" ? plain(machine.record.prompt) : null;
  let queue = Promise.resolve();

  // The echo of a command typed at `from`, then what it printed, then the prompt again.
  const backAfter = (from, line) => {
    const seen = plain(printed.slice(from));
    const echoed = echoEnd(seen, line);
    const back = typeof prompt === "string" && prompt !== "" ? seen.lastIndexOf(prompt) : -1;
    return { seen, echoed, back, done: echoed >= 0 && back > echoed };
  };
  // A command that outlived its answer's time is still running: until its prompt is back, what is typed next would be
  // echoed ahead of its output (a terminal echoes type-ahead at once) and taken for the next answer, every answer
  // after it one behind. So the next command waits for that prompt first (four times as long as an answer), then is typed.
  let behind = null;
  async function answer(command) {
    const line = String(command).replace(/\r?\n+$/, "").replace(/\r?\n/g, " ; ");
    if (behind !== null) {
      const until = performance.now() + 4 * timeoutMs;
      while (!backAfter(behind.from, behind.line).done && performance.now() < until) await new Promise((done) => setTimeout(done, 15));
      behind = null;
    }
    const from = printed.length;
    await call("input", { text: line + "\n" });
    const deadline = performance.now() + timeoutMs;
    for (;;) {
      const { seen, echoed, back, done } = backAfter(from, line);
      if (done) return clip(answerBetween(seen, echoed, back));
      // Out of time: what it has printed so far, its line endings dropped as an answer's are (the prompt may be a
      // moment away: a slow guest in a slow browser), and the next command waits for that prompt.
      if (performance.now() > deadline) {
        behind = { from, line };
        return clip((echoed >= 0 ? seen.slice(echoed + 1) : seen).replace(/\n+$/, ""));
      }
      await new Promise((done) => setTimeout(done, 15));
    }
  }
  const clip = (text) => { const bytes = enc.encode(text); return bytes.length <= maximum ? text : new TextDecoder().decode(bytes.subarray(bytes.length - maximum)).replace(/^�+/, ""); };

  // This page owns it: other pages of the origin that open it attach here.
  if (share) owner = await own(share, { call: (kind, payload) => call(kind, payload), recent: () => printed, answered: () => answered, terminals: (d) => { terminals = Math.max(0, terminals + d); } });
  const folder = Object.freeze({
    list: (path) => call("wsList", { path }),
    read: async (path) => { const bytes = await call("wsRead", { path }); return bytes ? new Uint8Array(bytes) : undefined; },
    write: (path, bytes) => { const copy = new Uint8Array(bytes).slice(); return call("wsWrite", { path, bytes: copy.buffer }, [copy.buffer]); },
    remove: (path) => call("wsDelete", { path }),
  });
  return {
    loadMs: started.loadMs,
    resumeMs: started.resumeMs,
    hotBytes: started.hotBytes ?? null,
    /** Whether the task runner was written at this wake, and how many pieces the browser held when it began. */
    runner: Boolean(started.runner),
    stored: started.stored ?? null,
    /** For a machine resumed by name: what has arrived so far, and how. */
    lazyStatus: () => call("lazyStatus"),
    /** How the emulator failed in its own run, if it did: { error, stack, at }, else null. */
    crash: () => lastCrash,
    /** Settles with { answered } once the guest's shell answers at its prompt (answered: false if it did not in time). */
    ready,
    /** The machine's shared folder (the guest's /workspace), as machine-workspace.mjs's `guest`. */
    shared: folder,
    /** `f()` is told each time the person types at the machine, from any page; gives a function that stops it. */
    onTyped: (f) => { typedBy.add(f); return () => typedBy.delete(f); },
    /** Keys from an agent: typed at the console, and not taken for the person's. */
    agentType: (text) => call("input", { text: String(text), who: "agent" }),
    /** What its console printed lately, as this page has it. */
    recent: () => printed,
    /** A line for every page's view of this machine's console, shown and not typed (what Q ran there). */
    note: (text) => call("note", { text }),
    /** A command run through the shared folder, with its output and exit code (machine-tasks.mjs runTask's options). */
    task: (command, options = {}) => (started.runner ? runTask(folder, command, options) : Promise.reject(Object.assign(new Error("this machine runs no tasks: it has no shared folder or no shell"), { code: "machine.tasks" }))),
    /** To sleep by name: { manifest, pieces, fresh, ms }. The worker is ended after. */
    sleep: async () => { const slept = await call("sleep"); end(); return { ...slept, manifest: new Uint8Array(slept.manifest) }; },
    run: (command) => (queue = queue.then(() => answer(command), () => answer(command))),
    output: (listener) => { listeners.add(listener); return () => listeners.delete(listener); },
    /**
     * A terminal on the machine's console, for an editor's terminal panel: `write(text)` sends keys as they
     * are, and `listener(text)` is given what the machine prints, starting with the last of what it has
     * printed so far (its boot included, when the build kept it), so a terminal opened late shows the prompt. While one is open it answers the shell's
     * cursor question itself, so this module stops answering it. `resize(cols, rows)` tells the guest's console the
     * terminal's size (stty, hidden), once no line is being typed.
     */
    terminal: (listener) => {
      terminals++;
      listeners.add(listener);
      listener(printed.slice(-65536));
      return {
        write: (text) => call("input", { text: String(text) }),
        resize: (cols, rows) => call("size", { cols, rows }).catch(() => false),
        close: () => { if (listeners.delete(listener)) terminals--; },
      };
    },
    /**
     * The machine's display and its input (machine-display.mjs draws one): `frame({ full })` resolves to
     * { width, height, y0, rows, pixels } when the screen changed, else null: the rows y0 to y0 + rows that
     * changed, pixels as the guest keeps them (B, G, R, unused); a new mode or `full` gives all of them.
     * `send(events)` hands the keyboard (device 0) and tablet (1) evdev events, [device, kind, code, value] each.
     */
    display: {
      frame: ({ full = false } = {}) => call("frame", { full }),
      send: (events) => call("inputs", { events }),
    },
    /** False: this page runs the machine (an attached page's face says true). */
    attached: false,
    stop: () => end(),
  };
}
