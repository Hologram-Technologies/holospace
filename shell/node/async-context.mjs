// The async context of the in-tab runtime: which store each AsyncLocalStorage holds now, carried to the callbacks
// scheduled while it holds it, as Node's async hooks carry it. A frame is a Map from storage to store; it is never
// changed in place, so a callback keeps the frame it was scheduled in.
//
// The engine resumes an await of a native promise in a microtask it schedules itself, unseen here. So a scheduled
// callback (a timer, setImmediate, process.nextTick, queueMicrotask, a promise reaction) enters its frame and leaves it
// current when it returns: the awaits it started resume, in the same microtask checkpoint, in that frame. Each message
// from the page (a connection's bytes, a request, input) starts from the root frame, as Node's events do (rootFrame,
// called by node-worker.mjs). Until a store is first set, nothing is wrapped.
let frame = new Map();
let used = false;
let rawThen = globalThis.Promise.prototype.then;
const ROOT = new Map();

export const current = () => frame;
export const enter = (next) => { const before = frame; frame = next; if (next.size > 0) used = true; return before; };
export const leave = (before) => { frame = before; };
export const rootFrame = () => { frame = ROOT; };

/** Calls `fn` when `promise` settles, outside any frame's binding (the engine's own then). */
export const whenSettled = (promise, fn) => { rawThen.call(Promise.resolve(promise), fn, fn); };

/** `fn`, to run in the frame current now, whenever it is called; the frame it was in is current again after it. */
export function bind(fn) {
  if (typeof fn !== "function" || !used) return fn;
  const captured = frame;
  return function bound(...args) {
    const before = frame;
    frame = captured;
    try { return fn.apply(this, args); } finally { frame = before; }
  };
}

/**
 * `fn` as a scheduled callback: it runs in the frame current now. One that carries a store leaves its frame current
 * when it returns (see above); one in the root frame gives back the frame it found, so it never takes a store from an
 * await still to resume.
 */
export function bindTask(fn) {
  if (typeof fn !== "function") return fn;
  const captured = used ? frame : ROOT;
  if (captured.size === 0) return function task(...args) { const before = frame; frame = ROOT; try { return fn.apply(this, args); } finally { frame = before; } };
  return function task(...args) { frame = captured; return fn.apply(this, args); };
}

/** Promise reactions run in the frame their then() was called in. Done once per worker. */
export function bindPromises() {
  const P = globalThis.Promise.prototype;
  if (P.then.__holospaceBound) return;
  const then = P.then;
  rawThen = then;
  // Before any store is set, a reaction is left as it is: promises are many, and one waiting across that first set is rare.
  const bound = { then(onFulfilled, onRejected) { return used ? then.call(this, bindTask(onFulfilled), bindTask(onRejected)) : then.call(this, onFulfilled, onRejected); } }.then;
  Object.defineProperty(bound, "__holospaceBound", { value: true });
  Object.defineProperty(P, "then", { value: bound, writable: true, configurable: true });
}
