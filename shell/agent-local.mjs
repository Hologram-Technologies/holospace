// The local Tab model (docs/CURSOR-PARITY.md 2.7; D18, D21; HK-63 weights, HK-25 model): Qwen2.5-Coder-0.5B (Apache-2.0,
// base, fill-in-the-middle), Q4_0 GGUF (bartowski, at 01c1b807), run by wllama 4.0.0 (MIT: llama.cpp in WebAssembly,
// SIMD), in this tab, with nothing sent anywhere: the only model a "local" holospace may call.
//
// Every file is pinned by the BLAKE3 label of its piece table, and each table is a file named by its own label
// (models/<64 hex>.json), held to it when read. Pieces come by Range from any source (Hugging Face, the npm CDNs),
// none trusted, each admitted by its own label and kept in the store (agent-pieces.mjs); the weights word decides
// whether they may be fetched (the person's yes, the size shown first) and whether the model may run (every piece
// admitted, the engine pinned, the licence checked). wllama is imported from its own verified bytes and given its
// verified WebAssembly by a blob: address and the model as a Blob of verified bytes: it fetches nothing itself.
import { ask } from "./agent-kernel.mjs";
import { canonical } from "./agent-context.mjs";
import { openPieces } from "./agent-pieces.mjs";
import { prefixStates } from "./agent-prefix.mjs";
import { labelOf } from "./store.mjs";
import { scriptURL } from "./trusted-types.mjs";

/**
 * `work()` with every Worker it starts given its address through the page's Trusted Types policy (trusted-types.mjs:
 * this origin, or a blob: it made, and nothing else). wllama starts its worker from a blob it makes of its own verified
 * module, with a plain string, which a page that requires Trusted Types refuses ("This document requires
 * 'TrustedScriptURL' assignment": found in the built-in browser). Only for the length of `work`.
 */
export async function withTrustedWorkers(work) {
  const Plain = globalThis.Worker;
  if (typeof Plain !== "function" || !globalThis.trustedTypes) return work();
  globalThis.Worker = class extends Plain { constructor(url, options) { super(scriptURL(url), options); } };
  try { return await work(); } finally { globalThis.Worker = Plain; }
}

const HF = "https://huggingface.co/bartowski/Qwen2.5-Coder-0.5B-GGUF/resolve/01c1b8072277dfbfd0d051ec95b7a43bb23d2f6a/";
const NPM = ["https://cdn.jsdelivr.net/npm/@wllama/wllama@4.0.0/esm/", "https://unpkg.com/@wllama/wllama@4.0.0/esm/"];

/** The Tab model: each file by its piece table's label, and the sources that serve it. */
export const LOCAL_TAB = Object.freeze({
  name: "Qwen2.5-Coder-0.5B Q4_0", licence: "Apache-2.0", engine: "wllama 4.0.0 (MIT)",
  files: {
    model: { label: "blake3:8d5c0c31770e7cb7d0f2c6da0495b4400ba0fc2d21cd70dcf13484ee88f1871c", sources: [`${HF}Qwen2.5-Coder-0.5B-Q4_0.gguf`] },
    module: { label: "blake3:6ad42dbd01ef399aa0c7ee8c20d97cd097f030c8d5ccbbea571e0922fea13585", sources: NPM.map((b) => `${b}index.js`) },
    wasm: { label: "blake3:220c9830f7c99d32ebcdb12c733fc6050b2d6797e4906310265ad8a63e72893d", sources: NPM.map((b) => `${b}wasm/wllama.wasm`) },
  },
});

/**
 * wllama's compat build (@wllama/wllama-compat 4.0.0, MIT): for a browser without JSPI or relaxed SIMD (Safari). wllama
 * would fetch it from jsDelivr itself; here it is pinned and given, or, where it is not needed, switched off, so the
 * engine never fetches anything.
 */
export const LOCAL_TAB_COMPAT = Object.freeze({
  name: "wllama compat build", licence: "MIT",
  files: { compat: { label: "blake3:6f46471d3c7ac07a35019751d7aa29877033632710836f8895dece6e39c728bf", sources: ["https://cdn.jsdelivr.net/npm/@wllama/wllama-compat@4.0.0/wasm/wllama.wasm", "https://unpkg.com/@wllama/wllama-compat@4.0.0/wasm/wllama.wasm"] } },
});
/** Whether wllama needs its compat build here: no JSPI, or no relaxed SIMD (a probe module of relaxed-SIMD opcodes). */
const RELAXED = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 15, 1, 13, 0, 65, 1, 253, 15, 65, 2, 253, 15, 253, 128, 2, 11]);
export const needsCompat = () => !("Suspending" in WebAssembly) || !WebAssembly.validate(RELAXED);

const enc = new TextEncoder();
const dec = new TextDecoder();

/** A piece table by its label, from `tables` (a base URL of models/<hex>.json), held to the label. */
async function tableOf(label, { tables, fetch }) {
  const text = await (await fetch(`${tables}${label.slice(7)}.json`)).text();
  const table = JSON.parse(text);
  if (labelOf(enc.encode(canonical(table))) !== label) throw Object.assign(new Error("a piece table that is not its label"), { code: "pieces.table" });
  return table;
}

/**
 * Every file of a pinned model, decided by the weights word: { answer, size, bytes? }. "ask": missing pieces and no
 * yes (size is what would be fetched); "run": every file's bytes, each piece admitted by its label; "refuse": a pin
 * did not hold. `fetch` reaches the sources (and the tables, under `tables`).
 */
export async function openPinned({ kernels, store, fetch = globalThis.fetch, approval = false, model, tables = "models/" }) {
  const opened = {};
  let table = "pinned";
  for (const [k, f] of Object.entries(model.files)) {
    try { const t = f.table ?? (await tableOf(f.label, { tables, fetch })); opened[k] = { pieces: openPieces({ label: f.label, table: t, sources: f.sources, fetch, store }), table: t }; } catch { table = "other"; }
  }
  const held = async (t) => (await Promise.all(t.pieces.map((p) => store.getBlob(p).then((b) => b !== null).catch(() => false)))).every(Boolean);
  const all = table === "pinned" && (await Promise.all(Object.values(opened).map((o) => held(o.table)))).every(Boolean);
  const facts = (pieces) => ({ table, pieces, engine: table, licence: model.licence ? "checked" : "unknown", approval: approval ? "person" : "none" });
  let answer = await ask(kernels, "weights", facts(all ? "all" : "missing"));
  const size = all ? 0 : Object.values(opened).reduce((n, o) => n + o.table.size, 0);
  if (answer !== "run" && answer !== "fetch") return { answer, size };
  const bytes = {};
  for (const [k, o] of Object.entries(opened)) bytes[k] = await o.pieces.bytes();
  if (answer === "fetch") answer = await ask(kernels, "weights", facts("all"));
  return answer === "run" ? { answer, size, bytes } : { answer, size };
}

/**
 * The verified model as a file the engine can read in parts: in the origin's private file system (OPFS), named by its
 * label, written once and checked by its size after (a browser may keep a large Blob in temporary storage it cannot
 * read back); a Blob of the bytes where there is no OPFS.
 */
export async function modelFile(bytes, label) {
  const root = await globalThis.navigator?.storage?.getDirectory?.().catch(() => null);
  if (!root) return new Blob([bytes]);
  try {
    const dir = await root.getDirectoryHandle("holospace-models", { create: true });
    const name = `${label.slice(7)}.gguf`;
    let handle = await dir.getFileHandle(name).catch(() => null);
    if (!handle || (await handle.getFile()).size !== bytes.length) {
      handle = await dir.getFileHandle(name, { create: true });
      const w = await handle.createWritable();
      await w.write(bytes); await w.close();
    }
    const file = await handle.getFile();
    return file.size === bytes.length ? file : new Blob([bytes]);
  } catch { return new Blob([bytes]); }
}

/**
 * The local Tab engine: { answer, size, engine? }, engine = { complete({ prefix, suffix, maxTokens }), stats, exit }.
 * Fill-in-the-middle as Qwen2.5-Coder takes it, greedy. Only in a page (wllama runs in a worker of its own).
 */
/** A fixed fill-in-the-middle whose greedy answer is known (the CPU's, measured in all three engines). */
const CANARY = Object.freeze({ prefix: "def is_legal(board, square):\n    \"\"\"A move is legal only to an empty square.\"\"\"\n    return ", suffix: "\n", maxTokens: 24, answer: "board[square] == 0" });

/** Threads the engine may use (D22): several only where the page is cross-origin isolated (shared memory), else one. */
// WebKit (Safari) is kept to one: wllama's main build runs its threads in Chromium and Firefox, and its own guide sends
// Safari to a compat build; threaded, both builds stalled in Playwright's WebKit though the page was isolated (2026-12-01).
const webkit = () => /AppleWebKit/.test(globalThis.navigator?.userAgent ?? "") && !/Chrome|Chromium|Edg|Firefox/.test(globalThis.navigator?.userAgent ?? "");
export const threadsHere = () => (globalThis.crossOriginIsolated === true && !webkit() ? Math.max(1, Math.min(4, (globalThis.navigator?.hardwareConcurrency ?? 2) - 1)) : 1);

export async function openLocalTab({ kernels, store, fetch = globalThis.fetch, approval = false, tables = "models/", threads = threadsHere(), context = 2048, memo = null }) {
  const got = await openPinned({ kernels, store, fetch, approval, model: LOCAL_TAB, tables });
  if (got.answer !== "run") return got;
  const moduleUrl = URL.createObjectURL(new Blob([got.bytes.module], { type: "text/javascript" }));
  const wasmUrl = URL.createObjectURL(new Blob([got.bytes.wasm], { type: "application/wasm" }));
  const { Wllama } = await import(moduleUrl);
  URL.revokeObjectURL(moduleUrl);
  // wllama downloads and caches nothing here: the store is the cache, so its own managers are stand-ins (and a
  // browser without OPFS or Cache Storage still runs it).
  const none = { list: async () => [], open: async () => null };
  // The compat build: pinned and given where it is needed (its own yes and its own size, by the weights word), else
  // switched off. wllama never fetches it.
  let compatUrl = null;
  if (needsCompat()) {
    const c = await openPinned({ kernels, store, fetch, approval, model: LOCAL_TAB_COMPAT, tables });
    if (c.answer !== "run") return { answer: c.answer, size: got.size + c.size };
    compatUrl = URL.createObjectURL(new Blob([c.bytes.compat], { type: "application/wasm" }));
  }
  const file = await modelFile(got.bytes.model, LOCAL_TAB.files.model.label);
  const load = async (gpu) => {
    const w = await withTrustedWorkers(async () => {
      const made = new Wllama({ default: wasmUrl }, { suppressNativeLog: true, cacheManager: none, modelManager: { cacheManager: none } });
      made.setCompat(compatUrl ? { wasm: compatUrl } : null);
      await made.loadModel([file], { n_ctx: context, n_threads: threads, ...(gpu ? {} : { n_gpu_layers: 0 }) });
      return made;
    });
    return w;
  };
  // `prompt`, when given, is sent as it is (a prefix the engine may hold already, then what follows it).
  const completeWith = (w) => async ({ prefix, suffix = "", maxTokens = 32, prompt = `<|fim_prefix|>${prefix}<|fim_suffix|>${suffix}<|fim_middle|>` }) => {
    const t = performance.now();
    let first = null, text = "", tokens = 0;
    await w.createCompletion({ prompt, max_tokens: maxTokens, temperature: 0, stream: true, onData: (chunk) => { first ??= performance.now() - t; tokens += 1; text += chunk?.choices?.[0]?.text ?? ""; } });
    return { text: text.split("<|endoftext|>")[0].split("<|file_sep|>")[0], firstTokenMs: first, ms: performance.now() - t, tokens };
  };
  const t0 = performance.now();
  // The GPU, where there is one, only if it answers the canary as the CPU does: a GPU path that computes wrong
  // answers (measured: Firefox's, 2026-12-01) falls back to the CPU before it serves one suggestion.
  const gpu = Boolean(await globalThis.navigator?.gpu?.requestAdapter?.().catch(() => null));
  let wllama = await load(gpu);
  let canary = gpu ? (await completeWith(wllama)(CANARY)).text : null;
  let onGpu = gpu && canary === CANARY.answer;
  if (gpu && !onGpu) { await wllama.exit(); wllama = await load(false); }
  const stats = { loadMs: performance.now() - t0, threads, gpu: onGpu, canary, compat: compatUrl !== null };
  const complete = completeWith(wllama);
  // A prefix's KV state, kept by κ (agent-prefix.mjs): `ready(text)` makes the engine's slot hold `text` read,
  // restoring a kept state when the memo word allows it. Only with a memo to decide by.
  const kv = memo ? prefixStates({ store, memo, engine: LOCAL_TAB.files.wasm.label, model: LOCAL_TAB.files.model.label,
    prime: (text) => wllama.createCompletion({ prompt: text, max_tokens: 1, temperature: 0 }),
    save: async () => new Uint8Array(await wllama.saveSlotState(0)),
    restore: (bytes) => wllama.restoreSlotState(bytes, 0) }) : null;
  return { answer: "run", size: got.size, engine: { complete, stats, ...(kv ? { ready: kv.ready, kv: kv.stats } : {}), exit: async () => { await wllama.exit(); URL.revokeObjectURL(wasmUrl); } } };
}
