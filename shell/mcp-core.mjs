// The host of UOR-Foundation/mcp's protocol core (docs/AGENTS-MCP.md, decision A1, Phase 2b), in JavaScript, for a
// tab and for Node alike. The core is LexLean's export of a pure function, built to WebAssembly: one turn in, one step
// out. It keeps no state and performs nothing; the host gives it what it cannot compute (the clock, a task id, the
// task table, the request-state key, the count of tool calls) in the request frame, carries out each effect it asks
// for, and asks it again with the outcome. Everything about MCP's protocol is the core's, proved by its theorems; this
// file only moves bytes in the core's own wire formats (UOR-Foundation/mcp LIFECYCLE.md "The boundary encoding",
// PROVIDER-EFFECTS.md, StepServe.lex.tex) and decides nothing.

const enc = new TextEncoder();
const dec = new TextDecoder();
/** At most this many effects in one request: a core that keeps asking is answered 500 by the host. */
export const EFFECTS_MOST = 64;

const u32 = (n) => { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, n >>> 0); return b; };
const u64 = (n) => { const b = new Uint8Array(8); new DataView(b.buffer).setBigUint64(0, BigInt(n)); return b; };
const bytes = (x) => (x instanceof Uint8Array ? x : enc.encode(String(x ?? "")));
const chunk = (x) => { const b = bytes(x); return [u32(b.length), b]; };
const join = (parts) => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let at = 0; for (const p of parts) { out.set(p, at); at += p.length; } return out; };

/**
 * A request frame: `method`, `target`, `headers` ([name, value] in the order received), `body` (bytes), and the
 * host's sections: `toolCalls`, `nowMs`, `nowIso`, `taskId`, `table` (bytes, the JSON array the core last stored),
 * `key` (32 bytes or more, or null), `allow` (host names beyond loopback).
 */
export function requestFrame({ method, target = "/mcp", headers = [], body = new Uint8Array(0), toolCalls = 0, nowMs = 0, nowIso = "", taskId = "", table = new Uint8Array(0), key = null, allow = [] }) {
  const parts = [...chunk(method), ...chunk(target), u32(headers.length)];
  for (const [name, value] of headers) parts.push(...chunk(name), ...chunk(value));
  parts.push(...chunk(body), u32(toolCalls), u64(nowMs), ...chunk(nowIso), ...chunk(taskId), ...chunk(table));
  if (key !== null || allow.length) parts.push(...chunk(key ?? new Uint8Array(0)));
  if (allow.length) { parts.push(u32(allow.length)); for (const name of allow) parts.push(...chunk(name)); }
  return join(parts);
}

/** A turn: the request frame, then each effect completed so far as its tag and outcome. */
export const turnOf = (frame, completed) => join([...chunk(frame), u32(completed.length), ...completed.flatMap(({ tag, outcome }) => [u32(tag), ...chunk(outcome)])]);

/** A response frame read: { status, headers, body }. */
export function readResponse(frame) {
  const view = new DataView(frame.buffer, frame.byteOffset, frame.byteLength);
  let at = 0;
  const word = () => { if (at + 4 > frame.length) throw Object.assign(new Error("the core's response frame is cut short"), { code: "core.frame" }); const n = view.getUint32(at); at += 4; return n; };
  const take = () => { const n = word(); if (at + n > frame.length) throw Object.assign(new Error("the core's response frame is cut short"), { code: "core.frame" }); const b = frame.subarray(at, at + n); at += n; return b; };
  const status = word();
  const headers = [];
  for (let i = word(); i > 0; i -= 1) headers.push([dec.decode(take()), dec.decode(take())]);
  for (let i = word(); i > 0; i -= 1) take(); // notifications: reserved, always none
  const body = take();
  return { status, headers, body };
}

/** The core from its WebAssembly bytes: { step(turn) } giving the step's bytes. */
export async function openCore(wasm) {
  const { instance } = await WebAssembly.instantiate(wasm, {});
  const x = instance.exports;
  return {
    step(turn) {
      const at = x.alloc(turn.length);
      new Uint8Array(x.memory.buffer, at, turn.length).set(turn);
      const said = x.step(at, turn.length);
      if (said !== 0) throw Object.assign(new Error(said === 1 ? "the core overflowed" : "the core answered a word that is not a byte"), { code: "core.step" });
      return new Uint8Array(x.memory.buffer, x.out_ptr(), x.out_len()).slice();
    },
  };
}

/**
 * Serve one request: the core is stepped until it is done, each effect it asks for carried out by `perform(tag,
 * payload)`, which gives the outcome's bytes. Gives { status, headers, body, effects }.
 */
export async function serve(core, frame, perform) {
  const completed = [];
  for (;;) {
    const step = core.step(turnOf(frame, completed));
    const view = new DataView(step.buffer, step.byteOffset, step.byteLength);
    if (step.length < 4) throw Object.assign(new Error("the core's step is cut short"), { code: "core.step" });
    if (view.getUint32(0) === 0) return { ...readResponse(step.subarray(4)), effects: completed.length };
    if (view.getUint32(0) !== 1 || step.length < 8) throw Object.assign(new Error("the core's step is not done or perform"), { code: "core.step" });
    if (completed.length >= EFFECTS_MOST) throw Object.assign(new Error(`the core asked for more than ${EFFECTS_MOST} effects`), { code: "core.effects" });
    const tag = view.getUint32(4);
    completed.push({ tag, outcome: bytes(await perform(tag, step.subarray(8))) });
  }
}

/** ISO 8601 in UTC with milliseconds, as the core's own host writes it. */
export const isoOf = (ms) => new Date(ms).toISOString();
