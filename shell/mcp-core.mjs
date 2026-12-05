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

/**
 * One JSON-RPC message answered by the core inside a page or a process with no HTTP of its own (the tab's
 * `hologram.mcp`, stdio): the request is written as the Streamable HTTP POST a 2026-07-28 client would send, with the
 * headers the core checks taken from the message itself (MCP-Protocol-Version, Mcp-Method, Mcp-Name), so the core's
 * own checks run as they do over HTTP. `host` is the name the core is told it is served at. Gives the JSON-RPC answer,
 * or null for a notification. The task table and the key are `state`'s, kept between messages.
 */
export async function answerMessage(core, message, { effects = {}, host = "localhost", state, now = () => Date.now(), storeTag = 4 } = {}) {
  const version = message?.params?._meta?.["io.modelcontextprotocol/protocolVersion"] ?? "2026-07-28";
  const p = message?.params ?? {};
  const name = message?.method === "tools/call" || message?.method === "prompts/get" ? p.name : message?.method === "resources/read" ? p.uri : undefined;
  const headers = [["host", host], ["content-type", "application/json"], ["accept", "application/json, text/event-stream"], ["mcp-protocol-version", String(version)], ["mcp-method", String(message?.method ?? "")], ...(typeof name === "string" ? [["mcp-name", name]] : [])];
  state.calls ??= 0; state.table ??= new Uint8Array(0); state.tasks ??= 0;
  const frame = requestFrame({ method: "POST", target: "/mcp", headers, body: enc.encode(JSON.stringify(message)), toolCalls: state.calls, nowMs: Math.floor(globalThis.performance?.now?.() ?? 0), nowIso: isoOf(now()), taskId: `task-${String(++state.tasks).padStart(4, "0")}`, table: state.table, key: state.key ?? null });
  if (message?.method === "tools/call") state.calls += 1;
  const out = await serve(core, frame, async (tag, payload) => {
    if (tag === storeTag) { const n = new DataView(payload.buffer, payload.byteOffset).getUint32(0); state.table = payload.slice(4, 4 + n); return new Uint8Array(4); }
    if (!Object.hasOwn(effects, tag)) throw Object.assign(new Error(`the core asked for effect ${tag}, which this host does not carry out`), { code: "core.effect" });
    return effects[tag](payload);
  });
  if (out.status === 202 || out.body.length === 0) return null;
  const text = dec.decode(out.body);
  const type = out.headers.find(([k]) => k.toLowerCase() === "content-type")?.[1] ?? "";
  if (type.startsWith("text/event-stream")) {
    // The result is the last event of the stream; notifications before it are progress.
    const data = text.split(/\n\n/).map((e) => e.split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim()).join("\n")).filter(Boolean);
    return data.length ? JSON.parse(data[data.length - 1]) : null;
  }
  return JSON.parse(text);
}
