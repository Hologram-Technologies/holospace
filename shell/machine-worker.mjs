// The Linux machine's own worker. It holds the emulator (Hologram's, as published) and the machine's
// network (machine-net.mjs), and nothing else: no kernel of ours, no storage. It starts either by resuming a snapshot the shell fetched
// or took from its store and checked, or by booting Holo Linux from a kernel and root the shell fetched
// and checked; it suspends and resumes only when told to.
// Whether a suspend or resume is allowed is decided before a message reaches this worker, by the
// lifecycle kernel. A snapshot it takes is handed to the shell to keep; nothing is kept here.
import { checkPath } from "./workspace.mjs";
import { machinePieces } from "./machine-pieces.mjs";
import { openPieceStore } from "./machine-store.mjs";
import { RUNNER, RUNNER_START, TASKS } from "./machine-tasks.mjs";
import { machineNet } from "./machine-net.mjs";
import { guestTls } from "./machine-tls.mjs";
import { pemOf } from "./machine-ca.mjs";
import { labelOf } from "./store.mjs";
import { openCompiled } from "./machine-compiled.mjs";
import { nextBand } from "./display-rows.mjs";

const enc = new TextEncoder();
// The pages this machine answers. As a dedicated worker, its one page; as a shared worker (machine-app.mjs `shared`),
// every page of the origin that opened it by its name: the home's Computer tab and Q's tools, and the IDE's terminal,
// drive one machine. What the machine says (its output, that it is ready, that it stopped) is told to all of them.
const pages = new Set();
const tell = (message, transfer = []) => { for (const port of pages) { try { port.postMessage(message, port === [...pages][0] ? transfer : []); } catch { /* a page that left */ } } };
// What the console printed lately, and whether its shell answered: given to a page that joins a running machine.
let recent = "";
let readySaid = null;
const CURSOR_QUERY = "\u001b[6n";
const refuse = (code, message) => { throw Object.assign(new Error(message), { code }); };

let emulator = null;
// Which of the emulator's machines this worker runs: the riscv64 one, or the x86-64 one, which takes
// the same requests. It is set when the machine is started and holds for a later resume.
let arch = "riscv64";
let machine = null;
let decoder = null;
let timer = null;
// Holo Linux: the emulator's boot script starts a BusyBox shell. At its first prompt the machine is
// told to replace it with Debian's login bash, as Holo Linux runs it. What the guest printed until then
// is watched for that prompt.
const BUSYBOX_PROMPT = /holospace:\/workspace# $/;
let toBash = null;
// The machine's network (machine-net.mjs), when its machine has a card; its fetches out go to the page.
let net = null;
const outbound = new Map();
let nextOut = 0;
/**
 * An object by its BLAKE3 label from the first of `from`'s places (one folder, or several) that serves it as
 * that label; a place that refuses, lacks it or serves other bytes is passed over, and once all have, the
 * round is tried again after 1 s, 2 s, 4 s.
 */
async function byLabelFrom(from, label) {
  const places = [].concat(from);
  let last = "no place";
  for (let round = 0; round < 4; round++) {
    if (round > 0) await new Promise((done) => setTimeout(done, 1000 * 2 ** (round - 1)));
    for (const place of places) {
      const response = await fetch(new URL(label.slice(7), place).href).catch(() => null);
      if (!response?.ok) { last = `${place} answered ${response?.status ?? "nothing"}`; continue; }
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (labelOf(bytes) === label) return bytes;
      last = `${place} served other bytes`;
    }
  }
  throw new Error(`${label}: ${last}`);
}
// The browser's pieces by label (machine-store.mjs), opened once for this worker; null where it keeps none.
let pieceStore;
const storeOf = async () => (pieceStore === undefined ? (pieceStore = await openPieceStore()) : pieceStore);
// Whether the page wrote the task runner into the shared folder at this wake (machine-tasks.mjs): started with the clock.
let runnerWritten = false;
// Settles once the rest of RAM has streamed in: a sleep waits for it, so it never fetches page by page.
let streamed = Promise.resolve();
// The running machine's pieces (machine-pieces.mjs), for a sleep to fetch what the store lacks first.
let currentPieces = null;
// Whether the page ends the guest's HTTPS (an authority came with the machine and the TLS module loaded): then, at
// resume, the guest is told to trust that authority as its clock is set.
let https = false;
/**
 * The guest's network. `authority`: the holospace's certificate authority (machine-ca.mjs storedAuthority), its key a
 * CryptoKey that signs here and cannot be exported; with it the guest's HTTPS is ended here (machine-tls.mjs), and
 * without it port 443 is refused as before.
 */
async function connectNet(mirror, from, authority = null) {
  if (typeof machine?.egress_outbound !== "function") return;
  const object = (label) => byLabelFrom(from, label);
  // The page fetches out (the router extension lives on the page's thread, not a worker's): the whole request, and
  // the whole answer back; a refusal comes back as why.
  const fetchOut = (url, { method = "GET", headers = [], body } = {}) => new Promise((resolve, reject) => {
    const fid = ++nextOut;
    outbound.set(fid, { resolve, reject });
    const sent = body?.length ? new Uint8Array(body).slice().buffer : null;
    // One page answers it: the first that is there (the router extension is a page's).
    const first = [...pages][0];
    first?.postMessage({ kind: "fetch-out", fid, url, method, headers, body: sent }, sent ? [sent] : []);
  });
  let tls = null;
  if (authority) {
    try {
      const module = await WebAssembly.compileStreaming(fetch(new URL("./machine-tls.wasm", import.meta.url)));
      tls = await guestTls(module, authority);
    } catch (error) {
      tlsError = String(error?.message ?? error);
    }
  }
  https = tls !== null;
  net = machineNet({ send: (frame) => { machine?.egress_inbound(frame); busyUntil = performance.now() + QUIET_MS; soon(); }, mirror, object, fetchOut, tls, authority: tls ? pemOf(authority.cert) : null });
}
let tlsError = null;
/**
 * The machine's published compiled code (holospace/machine/2 `compiled`, machine/build-x64.mjs): the
 * module gzipped and its index, each fetched by its BLAKE3 label and taken only if it is that label, the
 * module once more after it is unpacked. Compiled off this thread, then installed: each function runs
 * only once the guest code it was made from is found in memory. `heat`: how hot code must be to be
 * compiled here as well (by default LOCAL_HEAT).
 */
const LOCAL_HEAT = 256;
async function installCompiled(compiled, from, heat) {
  const started = performance.now();
  const fetchLabel = (label) => byLabelFrom(from, label);
  // Unpacked by promises alone: a source stream of ours, read in a loop. A Response's body is fed by tasks,
  // one hop per chunk, and in Firefox each waited behind a slice of the running machine: 45 MB never got through.
  // Its size is gzip's last four bytes, so it is written into one buffer as it comes, never held twice.
  const unpack = async (bytes) => {
    const whole = new Uint8Array(new DataView(bytes.buffer, bytes.byteOffset + bytes.length - 4, 4).getUint32(0, true));
    const reader = new ReadableStream({ start(c) { c.enqueue(bytes); c.close(); } }).pipeThrough(new DecompressionStream("gzip")).getReader();
    let at = 0;
    for (let read = await reader.read(); !read.done; read = await reader.read()) {
      if (at + read.value.length > whole.length) throw new Error("the compiled code unpacks to more than gzip says");
      whole.set(read.value, at);
      at += read.value.length;
    }
    return whole.subarray(0, at);
  };
  // Each stage's time, in the machine's status, so a browser that is slow at one of them says which.
  const stage = (name) => { compiledStats[`compiled${name}At`] = Math.round(performance.now() - started); };
  const [packed, packedIndex] = await Promise.all([fetchLabel(compiled.module), fetchLabel(compiled.index)]);
  stage("Fetched");
  const [wasm, index] = await Promise.all([unpack(packed), unpack(packedIndex)]);
  stage("Unpacked");
  if (labelOf(wasm) !== compiled.wasm || labelOf(index) !== compiled.indexRaw) throw new Error("the compiled code unpacked is not what its record names");
  const module = await WebAssembly.compile(wasm);
  stage("Module");
  if (!machine) return;
  // What it does not hold (the build trained on one run; a visitor's differs in where it starts
  // pieces) is compiled here, once hot: published and local together ran apk add in half the time.
  if (!heat) machine.enableCompiledBlocks(LOCAL_HEAT);
  if (!(await whenFree(() => machine && machine.installCompiled(module, index)))) throw new Error("the compiled code could not be installed");
  compiledStats.compiledAt = Math.round(performance.now() - started);
  compiledStats.compiledBytes = packed.length + packedIndex.length;
}
/**
 * The guest code this browser's earlier sessions compiled (machine-compiled.mjs), kept by label under the emulator's
 * label: installed after the published module, each function used only once its guest code is found in memory.
 */
async function installOwn(emulatorLabel, heat, plan) {
  const started = performance.now();
  const store = await openCompiled();
  const kept = store ? await store.load(emulatorLabel) : [];
  compiledStats.ownModules = kept.length;
  if (!kept.length || !machine) return;
  if (!heat) machine.enableCompiledBlocks(LOCAL_HEAT);
  let installed = 0;
  let bytes = 0;
  for (const { module, index, matches } of kept) {
    // Bytes read back are admitted as their label by the admission word (the store's own, asked by the page for each
    // request when the machine started): bytes that are not what was kept are never installed.
    const admitted = (plan?.admission ?? ADMIT)[`${matches ? "matches" : "differs"} blake3 runtime none`];
    if (admitted !== "accept") { compiledStats.ownRefused = (compiledStats.ownRefused ?? 0) + 1; continue; }
    const compiledModule = await WebAssembly.compile(module);
    if (!machine) return;
    if (await whenFree(() => machine && machine.installCompiled(compiledModule, index))) installed += 1;
    bytes += module.length + index.length;
  }
  compiledStats.ownInstalled = installed;
  compiledStats.ownBytes = bytes;
  compiledStats.ownAt = Math.round(performance.now() - started);
}
// The admission word's answers where the page asked none (a page with no kernel): what the word is proved to answer.
const ADMIT = Object.freeze({ "matches blake3 runtime none": "accept", "differs blake3 runtime none": "reject" });
// The emulator's label, which the compiled code this session keeps at sleep is filed under.
let compiledKey = null;
function pumpNet() {
  if (!net) return;
  for (let frame = machine.egress_outbound(); frame !== undefined; frame = machine.egress_outbound()) net.frame(frame);
}
// A machine resumed by name: what its pieces cost (machine-pieces.mjs), and how its compiled code came in.
let lazyStats = null;
let compiledStats = {};
// How the machine has been run: milliseconds inside the emulator, slices, and slices that ended idle.
const runStats = { ms: 0, slices: 0, idle: 0 };
// The display as the page last drew it (the guest's own pixels, packed), to hand over only the rows that changed.
const shown = { previous: null, width: 0, height: 0 };

// Run the guest in slices of about SLICE_MS and yield between them, so input and messages are never
// starved. The yield is a message to this worker itself, which no browser delays the way it delays a
// timer. An emulator that says when its guest went idle (runUntilIdle: an idle HLT, nothing typed
// waiting) gets its slices back to back while the guest has work, and IDLE_GAP_MS apart only once it
// waits, so a silent computation runs at full speed and a prompt nobody types at holds a fifth of a
// core. One that does not say is run back to back for QUIET_MS after it was typed to or printed, then
// IDLE_GAP_MS apart. A key, or the network's answer, ends a gap at once.
// The guest's clock is its own: its TSC runs with its instructions, and an idle HLT jumps it to its next
// timer at once. Left alone, an idle desktop's clock would run many times faster than the visitor's. So
// a guest that is idle and ahead of this page's clock (from when it was resumed) is not run until the
// page's clock catches up, unless a key, the network or its own output calls it sooner; one that fell
// behind (a slow device, a hidden page) runs its idle slices back to back while that moves its clock,
// and one more than CATCH_UP_MS behind is taken as it is.
const CATCH_UP_MS = 60_000;
const MAX_REST_MS = 10_000;
let clock = null;
let wasIdle = false;
function anchorClock() {
  clock = typeof machine?.guestMillis === "function" ? { guest: machine.guestMillis(), wall: performance.now() } : null;
}
function ahead() {
  if (!clock) return 0;
  const by = machine.guestMillis() - clock.guest - (performance.now() - clock.wall);
  if (by < -CATCH_UP_MS) { anchorClock(); return 0; }
  return by;
}
// A resumed machine's date is the snapshot's: it is set to the page's once, at the prompt, and what the
// shell prints for that (its echo, the marker, the next prompt) is not shown.
const CLOCK_SET = /hs-clock-set\r?\n[^\n]*?[#$] /;
// A terminal's size, told the guest's console as a terminal tells its tty (stty rows and cols), hidden the same way:
// a full-screen program (vim, htop, less) then draws to the terminal's size, not to 80 by 24.
const SIZE_SET = /hs-size-set\r?\n[^\n]*?[#$] /;
let hiding = null;
// The size asked for while something else was hidden, or while a line was being typed: told once that is over.
let wantSize = null;
// Whether what was typed last left a line open (no Enter yet): a size is not typed into the middle of someone's line.
let lineOpen = false;
let shellPrompt = false;
function tellSize() {
  if (wantSize === null || hiding !== null || lineOpen || !machine) return;
  const { cols, rows } = wantSize;
  wantSize = null;
  hiding = { text: "", until: performance.now() + 30_000, done: SIZE_SET };
  machine.feed_input(enc.encode(`stty rows ${rows} cols ${cols}; echo hs-size-""set\n`));
  busyUntil = performance.now() + QUIET_MS;
  soon();
}
// What was typed while the clock was being set: held, and typed once its marker is back, so nothing a visitor or
// an app types can land between the clock's command and its prompt, however slow the guest is.
let held = [];
function setDate() {
  // A machine whose clock is not set here is ready as soon as it runs.
  if (arch !== "x86_64" || typeof machine?.guestMillis !== "function") { readySaid = { kind: "ready", answered: false }; tell(readySaid); return; }
  // A long limit, for a guest that is slow to answer (an interpreter in a loaded browser): until then, input waits.
  shellPrompt = true;
  hiding = { text: "", until: performance.now() + 120_000, done: CLOCK_SET };
  // With HTTPS ended here, the guest trusts the holospace's authority in the same breath (machine/debian/net/
  // holospace-trust; a root without it skips it), so nothing typed after can reach a site before it does.
  const trust = https ? "command -v holospace-trust >/dev/null && holospace-trust >/dev/null 2>&1; " : "";
  // The agent's task runner, written into the shared folder at this wake, starts in the same hidden line.
  const tasks = runnerWritten ? RUNNER_START : "";
  // UTF-8 for the console's shell and the runner it starts: in the C locale readline reads each byte of a
  // character as a Meta key, so a typed 日本語 or ✓ became commands and octal escapes. `stty sane`: the serial line
  // came up -icrnl, so Enter (CR) never ended a line a program read itself (read, head, a Y/n prompt), and ^C did not show.
  machine.feed_input(enc.encode(`export LANG=C.UTF-8; stty sane 2>/dev/null; date -s @${Math.round(Date.now() / 1000)} >/dev/null; ${trust}${tasks}echo hs-clock-""set\n`));
}
const SLICE_MS = 8;
const QUIET_MS = 400;
const IDLE_GAP_MS = 8;
let budget = 250_000;
let busyUntil = 0;
let queued = false;
const beat = new MessageChannel();
beat.port1.onmessage = () => { queued = false; pump(); };
function soon() {
  if (timer !== null) clearTimeout(timer);
  timer = null;
  if (queued || !machine) return;
  queued = true;
  beat.port2.postMessage(0);
}
// The emulator is not re-entrant. A piece it asks for mid-run is fetched synchronously (machine-pieces.mjs), and
// Firefox runs other tasks of this worker inside a synchronous request: a page's message, a timer, a promise. Any of
// them that touched the machine then would call into it while it is busy ("recursive use of an object ... unsafe
// aliasing in rust"), and the machine was lost. So while the emulator runs, whatever else would touch it waits here,
// and runs, in order, as soon as the emulator returns.
let inEmulator = 0;
// How the emulator failed in its own run, if it did (pump): the page is told, and lazyStatus says so after.
let crashed = null;
const waiting = [];
const whenFree = (f) => (inEmulator ? new Promise((done, fail) => waiting.push(() => { try { done(f()); } catch (error) { fail(error); } })) : f());
// Every call into the machine goes through the gate: the machine is held behind a guard whose every method runs
// inside(), however it is reached (a handler, a timer, a promise). The gate's count nests, so a call within a call is
// fine; only a call from outside, while one is on the stack, waits.
const guard = (m) => new Proxy(m, { get(target, key) { const v = target[key]; return typeof v === "function" ? (...args) => inside(() => v.apply(target, args)) : v; } });
const inside = (f) => { inEmulator++; try { return f(); } finally { inEmulator--; if (!inEmulator && waiting.length) for (const next of waiting.splice(0)) next(); } };
function pump() {
  timer = null;
  if (!machine) return;
  // A slice asked for while the emulator runs (Firefox fires this worker's timers inside a synchronous fetch): later.
  if (inEmulator) { timer = setTimeout(pump, 1); return; }
  // Idle, ahead of the page's clock, and nothing calls for it: rest until the page's clock gets there.
  // A guest with work runs at full speed, whatever its clock says.
  const early = !wasIdle || performance.now() < busyUntil ? 0 : ahead();
  if (early > IDLE_GAP_MS) { timer = setTimeout(pump, Math.min(early, MAX_REST_MS)); return; }
  const guestBefore = machine.guestMillis?.() ?? 0;
  const started = performance.now();
  // 0: the budget was spent, the guest has work; 1: it went idle; 2: it halted.
  const idleAware = typeof machine.runUntilIdle === "function";
  let state;
  try {
    state = inside(() => (idleAware ? machine.runUntilIdle(budget) : machine.run(budget) ? 2 : 0));
  } catch (error) {
    // The emulator failed in its own run (a panic leaves it unusable): said to the page with its stack, never silent.
    crashed = { error: String(error?.message ?? error), stack: String(error?.stack ?? "").slice(0, 3000), at: Math.round(performance.now()) };
    tell({ kind: "crashed", ...crashed });
    machine = null;
    return;
  }
  const halted = state === 2;
  wasIdle = state === 1;
  pumpNet();
  const took = performance.now() - started;
  runStats.ms += took;
  runStats.slices++;
  if (state === 1) runStats.idle++;
  // Aim the next slice at SLICE_MS, whatever this device's speed; a slice cut short by idleness says
  // nothing of the speed.
  if (state === 0 && took > 0.1) budget = Math.max(50_000, Math.min(20_000_000, Math.round((budget * SLICE_MS) / took)));
  let text = decoder.decode(machine.terminal_delta(), { stream: true });
  // The shell's line editor asks where the cursor is and waits; a terminal answers.
  if (text.includes(CURSOR_QUERY)) {
    machine.feed_input(enc.encode("\u001b[1;1R"));
    text = text.replaceAll(CURSOR_QUERY, "");
    busyUntil = performance.now() + QUIET_MS;
  }
  if (toBash !== null && text) {
    toBash = (toBash + text).slice(-200);
    if (BUSYBOX_PROMPT.test(toBash)) {
      toBash = null;
      machine.feed_input(enc.encode("exec bash -l\n"));
    }
  }
  if (hiding !== null) {
    hiding.text += text;
    text = "";
    const set = hiding.done.exec(hiding.text);
    if (set || performance.now() > hiding.until) {
      text = set ? hiding.text.slice(set.index + set[0].length) : hiding.text;
      // The clock's prompt back: the guest's shell answers, the first moment a person could type to it.
      if (hiding.done === CLOCK_SET) { readySaid = { kind: "ready", answered: Boolean(set) }; tell(readySaid); }
      hiding = null;
      // A size asked for meanwhile is told before what was typed: it is one more hidden line.
      tellSize();
      if (hiding === null) for (const bytes of held.splice(0)) machine.feed_input(bytes);
    }
  }
  if (text) {
    recent = (recent + text).slice(-65_536);
    tell({ kind: "output", text });
    busyUntil = performance.now() + QUIET_MS;
    lastOutAt = performance.now();
    atLineEnd = text.endsWith("\n");
    if (notes.length) flushNotes();
  }
  if (halted) return tell({ kind: "halted", missing: machine.missingPage?.() });
  // Behind the page's clock and catching up: the next idle slice at once.
  const catching = state === 1 && ahead() < 0 && (machine.guestMillis?.() ?? 0) > guestBefore;
  if (idleAware ? state === 0 || catching : performance.now() < busyUntil) soon();
  else timer = setTimeout(pump, IDLE_GAP_MS);
}
function stop() {
  if (timer !== null) clearTimeout(timer);
  timer = null;
}
function run(snapshot) {
  machine = guard(inside(() => (arch === "x86_64" ? emulator.X64Workspace.resume(snapshot) : emulator.Workspace.resume_devcontainer(snapshot))));
  // A resumed x86-64 machine hands back its whole console, from the first line of its boot. What was
  // printed before the suspend is not printed again: the page shows the prompt the machine waits at.
  if (arch === "x86_64") machine.terminal_delta();
  toBash = null;
  decoder = new TextDecoder();
  anchorClock();
  setDate();
  busyUntil = performance.now() + QUIET_MS;
  soon();
}

async function load(module, wasm) {
  if (emulator) return;
  emulator = await import(module);
  await emulator.default({ module_or_path: wasm });
}
const LAYER = "application/vnd.oci.image.layer.v1.tar+gzip";

const handlers = {
  /**
   * Resume an x86-64 machine by name (holospace/machine/2, machine-pieces.mjs): the manifest only, then
   * the hot pack before it runs; the rest of its RAM is pushed in as it arrives, and anything reached
   * before then is fetched on the spot. Every piece is checked against its name by the emulator.
   */
  async startLazy({ module, wasm, manifest, packs, named, from, mirror = null, blocks = null, compiled = null, setClock = true, authority = null, own = null, runner = null, keep = true, emulator: emulatorLabel = null, plan = null }) {
    if (machine) refuse("machine.running", "the machine is already running");
    compiledKey = keep ? emulatorLabel : null;
    const started = performance.now();
    const store = keep ? await storeOf() : null;
    // A hot pack published gzipped, fetched here only when the store lacks some of it: unpacked and held to its label.
    const unpack = async (packed) => {
      const bytes = new Uint8Array(await new Response(new Blob([packed]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer());
      if (labelOf(bytes) !== named.hot.pack) refuse("machine.altered", "the hot pack, unpacked, is not the one the record names");
      return bytes;
    };
    const pieces = machinePieces(named, from, packs, { store, unpack, plan });
    currentPieces = pieces;
    // The hot pack's fetch overlaps the emulator's load; a failure is the hot() below's to report.
    pieces.begin().catch(() => {});
    await load(module, wasm);
    if (typeof emulator.X64Workspace?.resumeLazy !== "function") refuse("machine.emulator", "this emulator cannot resume a machine by name");
    arch = "x86_64";
    const loaded = performance.now();
    const ask = (label) => pieces.piece(label);
    if (own) {
      // A machine woken from its own sleep: its manifest is the person's, its pieces mostly the published machine's.
      // Where each of those is published comes from the published manifest's own list of names, read and let go.
      const published = emulator.X64Workspace.resumeLazy(new Uint8Array(manifest), () => undefined, () => undefined);
      const names = published.names();
      published.free();
      machine = guard(inside(() => emulator.X64Workspace.resumeLazy(new Uint8Array(own), ask, (_index, label) => ask(label))));
      pieces.learn(machine.names());
      pieces.placeBy(names);
    } else {
      machine = guard(inside(() => emulator.X64Workspace.resumeLazy(new Uint8Array(manifest), ask, (_index, label) => ask(label))));
      pieces.learn(machine.names());
    }
    // The agent's task runner (machine-tasks.mjs), into the shared folder before the clock's line starts it.
    runnerWritten = false;
    if (runner && typeof machine.ws_write_path === "function") {
      try { machine.ws_mkdir_path(TASKS); machine.ws_write_path(RUNNER, enc.encode(runner)); runnerWritten = true; } catch { /* a machine with no shared folder runs no tasks */ }
    }
    await connectNet(mirror, from, authority);
    // Compiled code by page (#167), when asked: a page of guest code run `blocks` times becomes WebAssembly.
    if (blocks) machine.enableCompiledBlocks?.(blocks);
    // The machine's own compiled code, published with it: installed once it is here, the machine running meanwhile.
    const published = compiled && typeof machine.installCompiled === "function"
      ? installCompiled(compiled, from, blocks).catch((error) => { compiledStats.compiledError = String(error?.message ?? error); })
      : Promise.resolve();
    // Then what this browser compiled before, kept by label: the person's own hot code, WebAssembly at once.
    if (compiledKey && typeof machine.installCompiled === "function") {
      published.then(() => installOwn(compiledKey, blocks, plan)).catch((error) => { compiledStats.ownError = String(error?.message ?? error); });
    }
    const hotPages = await pieces.hot();
    await pieces.preload();
    for (const label of hotPages) for (const index of pieces.pagesOf(label)) machine.providePage(index, pieces.haveOf(label));
    const ready = performance.now();
    machine.terminal_delta();
    toBash = null;
    decoder = new TextDecoder();
    anchorClock();
    // A machine with a shell on its console has its date set there; a PC whose screen is its console has not.
    if (setClock) setDate();
    busyUntil = performance.now() + QUIET_MS;
    soon();
    // The rest of RAM, in the background, a pack at a time, the machine running between.
    lazyStats = pieces.stats;
    streamed = pieces.stream((index, bytes) => whenFree(() => machine && machine.providePage(index, bytes)), () => new Promise((done) => setTimeout(done, 0)))
      .then(() => { lazyStats.streamedAt = Math.round(performance.now() - started); })
      .catch((error) => { lazyStats.streamError = String(error?.message ?? error); });
    return { loadMs: Math.round(loaded - started), resumeMs: Math.round(ready - loaded), hotBytes: pieces.stats.hotBytes, hotPages: hotPages.length, stored: store ? store.count : null, runner: runnerWritten };
  },
  /** How a machine resumed by name is getting on: what arrived, how, and what is still absent. */
  lazyStatus() {
    const blocks = machine?.blockStats ? JSON.parse(machine.blockStats()) : null;
    return { ...(lazyStats ?? {}), ...compiledStats, ...(crashed ? { crashed } : {}), store: pieceStore ? { backing: pieceStore.backing, pieces: pieceStore.count, ...pieceStore.stats } : null, absent: machine?.absentPages?.() ?? null, net: net ? { ...net.stats, https, ...(tlsError ? { tlsError } : {}) } : null, blocks, run: { ...runStats, ms: Math.round(runStats.ms), insns: machine?.insns?.() ?? null } };
  },
  /** The page's answer to a fetch out: { status, statusText, headers, body, url, redirected }, or null, or { error }. */
  fetchedOut({ fid, answer }) {
    const done = outbound.get(fid);
    outbound.delete(fid);
    if (!done) return true;
    if (answer?.error) done.reject(new Error(answer.error));
    else done.resolve(answer ? { ...answer, body: new Uint8Array(answer.body ?? new ArrayBuffer(0)) } : null);
    return true;
  },
  /** Load the emulator from bytes the shell checked, if it is not loaded yet, and resume a snapshot the shell checked. */
  async start({ module, wasm, snapshot, arch: wanted = "riscv64" }) {
    if (machine) refuse("machine.running", "the machine is already running");
    if (wanted !== "riscv64" && wanted !== "x86_64") refuse("machine.arch", `this worker runs no ${wanted} machine`);
    const started = performance.now();
    await load(module, wasm);
    if (wanted === "x86_64" && typeof emulator.X64Workspace?.resume !== "function") refuse("machine.emulator", "this emulator cannot resume an x86-64 machine");
    arch = wanted;
    const loaded = performance.now();
    run(new Uint8Array(snapshot));
    return { loadMs: Math.round(loaded - started), resumeMs: Math.round(performance.now() - loaded) };
  },
  /**
   * Boot Holo Linux: the root's layers are put together into a disk here, in this worker, and the
   * kernel is started on it. Its messages are printed as it boots. All bytes were checked by the shell.
   */
  async boot({ module, wasm, kernel, layers, diskBytes }) {
    if (machine) refuse("machine.running", "the machine is already running");
    const started = performance.now();
    await load(module, wasm);
    const loaded = performance.now();
    const image = new emulator.DevcontainerImage();
    for (const layer of layers) image.add_layer(LAYER, new Uint8Array(layer));
    const disk = image.assemble_bootable(diskBytes);
    image.free();
    const assembled = performance.now();
    machine = guard(inside(() => emulator.Workspace.boot_devcontainer(new Uint8Array(kernel), disk)));
    decoder = new TextDecoder();
    toBash = "";
    busyUntil = performance.now() + QUIET_MS;
    soon();
    return { loadMs: Math.round(loaded - started), assembleMs: Math.round(assembled - loaded), bootMs: Math.round(performance.now() - assembled) };
  },
  input({ text, who = "person" }) {
    if (!machine) refuse("machine.not-running", "the machine is not running");
    // Every page is told the person typed: the hold word, which a page keeps, gives them the machine wherever they typed.
    // A terminal's own answers (where its cursor is, its focus) are not the person typing.
    if (who === "person" && text && !/^(?:\u001b\[\d+;\d+R|\u001b\[[IO])+$/.test(text)) tell({ kind: "typed" });
    if (hiding !== null) held.push(enc.encode(text));
    else machine.feed_input(enc.encode(text));
    if (text) lineOpen = !/[\r\n]$/.test(text);
    // Do not wait out an idle gap: the next slice carries this key.
    busyUntil = performance.now() + QUIET_MS;
    soon();
    tellSize();
    return true;
  },
  /** A terminal's size for the console (a machine with a shell at its prompt only): told as soon as no line is open. */
  size({ cols, rows }) {
    if (!machine || !shellPrompt) return false;
    if (!(Number.isInteger(cols) && Number.isInteger(rows) && cols > 0 && rows > 0 && cols <= 1000 && rows <= 1000)) refuse("machine.size", "a terminal's size is whole columns and rows, 1 to 1000");
    wantSize = { cols, rows };
    tellSize();
    return true;
  },
  // The machine's shared folder (the guest's /workspace, 9p), for the page to keep it as the holospace's workspace
  // (machine-workspace.mjs): a folder's entries, a file's bytes, a file written (parents made), a path removed.
  wsList({ path = "" }) {
    if (!machine || typeof machine.ws_list_path !== "function") return null;
    const listed = path ? machine.ws_list_path(path) : machine.ws_list();
    return listed ? JSON.parse(listed) : null;
  },
  wsRead({ path }) { return machine?.ws_read_path?.(path) ?? null; },
  wsWrite({ path, bytes }) { if (!machine) refuse("machine.not-running", "the machine is not running"); machine.ws_write_path(path, new Uint8Array(bytes)); return true; },
  wsDelete({ path }) { return machine?.ws_delete_path?.(path) ?? false; },
  /**
   * What changed on the machine's display since the last frame asked for: { width, height, y0, rows, pixels }, the
   * band of rows from the first that changed to the last, pixels as the guest keeps them (B, G, R, unused), handed
   * over. A new mode, or `full`, gives the whole screen. Null without a display, or with nothing new.
   */
  frame({ full = false } = {}) {
    // A legacy PC draws its text, CGA, EGA and VGA modes into a frame of its own on request; a machine
    // whose guest draws its frame itself has nothing to do here.
    machine?.refreshDisplay?.();
    const mode = machine?.displayMode?.();
    if (!mode) return null;
    const [width, height, bpp, line, first] = mode;
    if (bpp !== 32) return null;
    // The framebuffer is a view of the emulator's memory, read at once: compared where it is, and only the rows
    // that changed are copied out (display-rows.mjs). A view not on a 4-byte boundary is copied first.
    const fb = machine.framebuffer();
    if (!fb) return null;
    const start = first * line * 4;
    const words = Math.floor((fb.byteLength - start) / 4);
    if (words < (height - 1) * line + width) return null;
    const raw = (fb.byteOffset + start) % 4 === 0 ? new Uint32Array(fb.buffer, fb.byteOffset + start, words) : new Uint32Array(fb.slice(start, start + words * 4).buffer);
    if (full) shown.previous = null;
    const band = nextBand(shown, raw, line, width, height);
    return band && { ...band, transfer: [band.pixels] };
  },
  /** Keyboard and tablet events for the display's input: [device, kind, code, value] each (evdev's). */
  inputs({ events }) {
    if (!machine) refuse("machine.not-running", "the machine is not running");
    for (const [device, kind, code, value] of events) machine.inputEvent(device, kind, code, value);
    busyUntil = performance.now() + QUIET_MS;
    soon();
    return true;
  },
  /**
   * Put the machine to sleep by name: its state as a manifest, every piece of RAM and disk kept in the browser's store
   * by its label (only the ones it does not hold already are written), the machine then let go. Gives the manifest,
   * which names everything, for the page to keep; waking it is startLazy with `own` set to it.
   */
  async sleep() {
    if (!machine) refuse("machine.not-running", "the machine is not running");
    const store = await storeOf();
    if (!store) refuse("machine.store", "this browser gives the machine no store for its pieces, so it cannot sleep by name");
    // All of RAM first, streamed as it was going to be: fetching what is left page by page would take far longer.
    await streamed;
    const fetchedAt = performance.now();
    const prefetched = currentPieces ? await currentPieces.prefetchDisk() : { packs: 0 };
    const prefetchMs = Math.round(performance.now() - fetchedAt);
    stop();
    const started = performance.now();
    let total = 0;
    let fresh = 0;
    let manifest;
    if (typeof machine.suspendNamedTo === "function") {
      manifest = inside(() => machine.suspendNamedTo((label, bytes) => { total++; if (store.put(String(label), bytes)) fresh++; }));
    } else {
      const [m, labels, pieces] = inside(() => machine.suspendNamed());
      manifest = m;
      for (let i = 0; i < labels.length; i++) { total++; if (store.put(String(labels[i]), pieces[i])) fresh++; }
    }
    await store.flush();
    // What this session compiled, kept by label for the next wake (machine-compiled.mjs).
    let compiledKept = null;
    if (compiledKey && typeof machine.compiledModule === "function") {
      try {
        const made = machine.compiledModule();
        const kept = made ? await (await openCompiled())?.keep(compiledKey, made[0], made[1]) : null;
        compiledKept = kept ? { modules: kept.length, bytes: made[0].length + made[1].length } : null;
      } catch (error) { compiledKept = { error: String(error?.message ?? error) }; }
    }
    machine.free();
    machine = null;
    net = null;
    const bytes = new Uint8Array(manifest).slice();
    currentPieces = null;
    return { manifest: bytes.buffer, pieces: total, fresh, ms: Math.round(performance.now() - started), prefetchMs, prefetchedPacks: prefetched.packs, compiledKept, transfer: [bytes.buffer] };
  },
  /** Take the machine's whole state, stop it, and hand the bytes to the shell to keep. */
  suspend() {
    if (!machine) refuse("machine.not-running", "the machine is not running");
    stop();
    const started = performance.now();
    const snapshot = machine.suspend();
    machine.free();
    machine = null;
    return { snapshot: snapshot.buffer, bytes: snapshot.length, ms: Math.round(performance.now() - started), transfer: [snapshot.buffer] };
  },
  /** Resume from a snapshot the shell took from its store, after the lifecycle kernel allowed it. */
  resume({ snapshot }) {
    if (machine) refuse("machine.running", "the machine is already running");
    if (!emulator) refuse("machine.emulator", "the emulator is not loaded");
    const started = performance.now();
    run(new Uint8Array(snapshot));
    return { ms: Math.round(performance.now() - started) };
  },
  terminate() {
    stop();
    if (machine) machine.free();
    machine = null;
    return true;
  },
  /** The shared workspace: a file written here is /workspace/<name> in the guest, and the reverse. */
  write({ name, text }) {
    if (!machine) refuse("machine.not-running", "the machine is not running");
    machine.ws_write(name, enc.encode(text));
    return true;
  },
  read({ name }) {
    if (!machine) refuse("machine.not-running", "the machine is not running");
    return new TextDecoder().decode(machine.ws_read(name));
  },
  /**
   * The workspace by path, for an editor: workspace.mjs is the provider that calls this. Paths arrive
   * already checked there and are checked again here, because this worker is what touches the guest.
   */
  fs({ op, path, to, data, files }) {
    if (!machine) refuse("machine.not-running", "the machine is not running");
    // checkPath refuses anything that could name a place outside the folder.
    const inside = (value) => checkPath(value) || refuse("fs.path", "not a path inside the workspace");
    if (op === "writeAll") {
      // Many files, one after another: the guest's folder has no single change to make them in.
      const checked = files.map(([name, content]) => [inside(name), new Uint8Array(content)]);
      for (const [name, content] of checked) {
        if (name.includes("/")) machine.ws_mkdir_path(name.slice(0, name.lastIndexOf("/")));
        machine.ws_write_path(name, content);
      }
      return true;
    }
    const at = path === "" ? "" : inside(path);
    if (op === "stat") return at === "" ? { dir: true, size: 0 } : JSON.parse(machine.ws_stat_path(at) ?? "null");
    if (op === "list") return JSON.parse((at === "" ? machine.ws_list() : machine.ws_list_path(at)) ?? "null");
    if (op === "read") {
      const bytes = at === "" ? undefined : machine.ws_read_path(at);
      return bytes === undefined ? null : { bytes: bytes.buffer, transfer: [bytes.buffer] };
    }
    if (at === "") refuse("fs.path", "the workspace itself is not changed");
    if (op === "write") return machine.ws_write_path(at, new Uint8Array(data)), true;
    if (op === "mkdir") return machine.ws_mkdir_path(at), true;
    if (op === "delete") return machine.ws_delete_path(at);
    if (op === "rename") return machine.ws_rename_path(at, inside(to));
    refuse("fs.request", `unknown file request ${op}`);
  },
};

// Requests come from the page (input, the shared files) and, over a port the page hands in, from the
// shell's worker (start, suspend, resume, terminate). Snapshots travel on that port, worker to worker,
// so the page's own thread never holds one.
function serve(target) {
  const handle = async ({ data }) => {
    // A request that arrives while the emulator runs (Firefox, inside a synchronous fetch) waits for it to return.
    if (inEmulator) { waiting.push(() => handle({ data })); return; }
    const { id, kind } = data;
    try {
      if (kind === "connect") {
        data.port.onmessage = serve(data.port);
        return target.postMessage({ id, ok: true, value: true });
      }
      if (!handlers[kind]) refuse("machine.request", `unknown request ${kind}`);
      const value = await handlers[kind](data);
      // Large buffers are handed over, not copied.
      const transfer = value?.transfer ?? [];
      if (value?.transfer) delete value.transfer;
      target.postMessage({ id, ok: true, value }, transfer);
    } catch (error) {
      // The worker's own stack goes with it: what failed in here is otherwise invisible to the page.
      target.postMessage({ id, ok: false, error: error?.message ?? String(error), code: error?.code, kind, stack: String(error?.stack ?? "").slice(0, 3000) });
    }
  };
  return handle;
}
/**
 * A note from one page for every page's view of the console (what Q ran, marked as Q's): shown, never typed. It waits
 * for the console to be at a line's end, or quiet for NOTE_QUIET_MS: shown mid-line, it would split what the guest was
 * printing (its prompt, half drawn) around Q's line.
 */
const NOTE_QUIET_MS = 150;
const notes = [];
let lastOutAt = 0;
let atLineEnd = true;
let noteTimer = null;
function flushNotes() {
  if (noteTimer !== null) { clearTimeout(noteTimer); noteTimer = null; }
  if (!notes.length) return;
  const quiet = performance.now() - lastOutAt;
  if (!atLineEnd && quiet < NOTE_QUIET_MS) { noteTimer = setTimeout(flushNotes, NOTE_QUIET_MS - quiet + 1); return; }
  for (const text of notes.splice(0)) tell({ kind: "note", text });
  atLineEnd = true;
}
handlers.note = ({ text }) => { notes.push(String(text)); flushNotes(); return true; };

pages.add(self);
self.onmessage = serve(self);
