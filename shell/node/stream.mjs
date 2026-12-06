// node:stream for the in-tab runtime: Readable, Writable, Duplex, Transform, PassThrough, pipeline, finished and
// Readable.from, over the runtime's EventEmitter. Flowing and paused reading, object mode, highWaterMark
// backpressure (write answers false past it, then 'drain'), end, finish, close, error and destroy, and async
// iteration. Held to Node by test/node.test.mjs; what Node's streams do beyond that (cork batching, the legacy
// 'readable' corner cases, Web stream adapters) is not provided.
export function streamModule(EventEmitter) {
  const queue = (fn) => queueMicrotask(fn);
  const byteLength = (chunk) => (typeof chunk === "string" ? new TextEncoder().encode(chunk).length : chunk?.length ?? 1);

  class Stream extends EventEmitter {
    pipe(dest, options = {}) {
      const ondata = (chunk) => { if (dest.write(chunk) === false && this.pause) { this.pause(); dest.once("drain", () => this.resume()); } };
      const onend = () => dest.end();
      const onerror = (error) => dest.emit("error", error);
      this.on("data", ondata);
      if (options.end !== false) this.on("end", onend);
      this.on("error", onerror);
      (this._pipes ??= []).push({ dest, ondata, onend, onerror });
      dest.emit("pipe", this);
      this.resume?.();
      return dest;
    }
    // Stops piping to `dest` (or to every destination): its listeners come off, and `dest` hears 'unpipe'.
    unpipe(dest) {
      for (const p of [...(this._pipes ?? [])]) {
        if (dest !== undefined && p.dest !== dest) continue;
        this.removeListener("data", p.ondata); this.removeListener("end", p.onend); this.removeListener("error", p.onerror);
        this._pipes.splice(this._pipes.indexOf(p), 1);
        p.dest.emit("unpipe", this);
      }
      return this;
    }
  }

  class Readable extends Stream {
    constructor(options = {}) {
      super();
      this._readableState = { buffer: [], length: 0, flowing: null, ended: false, endEmitted: false, reading: false, objectMode: Boolean(options.objectMode ?? options.readableObjectMode), highWaterMark: options.highWaterMark ?? (options.objectMode ? 16 : 16384), encoding: options.encoding ?? null, destroyed: false };
      if (typeof options.read === "function") this._read = options.read;
      if (typeof options.destroy === "function") this._destroy = options.destroy;
      this.readable = true;
    }
    get readableFlowing() { return this._readableState.flowing; }
    get readableEnded() { return this._readableState.endEmitted; }
    get readableLength() { return this._readableState.length; }
    get readableObjectMode() { return this._readableState.objectMode; }
    get destroyed() { return this._readableState.destroyed; }
    _read() { throw Object.assign(new Error("The _read() method is not implemented"), { code: "ERR_METHOD_NOT_IMPLEMENTED" }); }
    push(chunk, encoding) {
      const s = this._readableState;
      if (chunk === null) { s.ended = true; this.#maybeEnd(); return false; }
      if (!s.objectMode && typeof chunk === "string") chunk = s.encoding ? chunk : Buffer.from(chunk, encoding);
      s.buffer.push(chunk);
      s.length += s.objectMode ? 1 : byteLength(chunk);
      s.reading = false;
      if (s.flowing) queue(() => this.#flow());
      else this.emit("readable");
      return s.length < s.highWaterMark;
    }
    unshift(chunk) { const s = this._readableState; s.buffer.unshift(chunk); s.length += s.objectMode ? 1 : byteLength(chunk); }
    read() {
      const s = this._readableState;
      if (s.buffer.length === 0) { this.#pull(); this.#maybeEnd(); return null; }
      const chunk = s.buffer.shift();
      s.length -= s.objectMode ? 1 : byteLength(chunk);
      this.#pull();
      return s.encoding && typeof chunk !== "string" ? chunk.toString(s.encoding) : chunk;
    }
    setEncoding(encoding) { this._readableState.encoding = encoding; return this; }
    on(name, fn) {
      super.on(name, fn);
      if (name === "data" && this._readableState.flowing !== false) this.resume();
      if (name === "readable") queue(() => this.#pull());
      return this;
    }
    resume() { const s = this._readableState; s.flowing = true; queue(() => this.#flow()); return this; }
    pause() { this._readableState.flowing = false; return this; }
    isPaused() { return this._readableState.flowing === false; }
    destroy(error) {
      const s = this._readableState;
      if (s.destroyed) return this;
      s.destroyed = true;
      const done = (e) => queue(() => { if (e) this.emit("error", e); this.emit("close"); });
      if (this._destroy) this._destroy(error ?? null, done); else done(error);
      return this;
    }
    #pull() {
      const s = this._readableState;
      if (s.reading || s.ended || s.destroyed || s.length >= s.highWaterMark) return;
      s.reading = true;
      try { this._read(s.highWaterMark); } catch (error) { this.destroy(error); }
    }
    #flow() {
      const s = this._readableState;
      while (s.flowing && s.buffer.length) {
        const chunk = s.buffer.shift();
        s.length -= s.objectMode ? 1 : byteLength(chunk);
        this.emit("data", s.encoding && typeof chunk !== "string" ? chunk.toString(s.encoding) : chunk);
      }
      if (s.flowing) this.#pull();
      this.#maybeEnd();
    }
    #maybeEnd() {
      const s = this._readableState;
      if (s.ended && s.buffer.length === 0 && !s.endEmitted && (s.flowing || this.listenerCount("readable") > 0 || this.listenerCount("end") > 0)) {
        s.endEmitted = true;
        queue(() => { this.readable = false; this.emit("end"); if (this._autoClose !== false) this.emit("close"); });
      }
    }
    async *[Symbol.asyncIterator]() {
      const chunks = [];
      let done = false, failure = null, wake = null;
      this.on("data", (c) => { chunks.push(c); wake?.(); });
      this.on("end", () => { done = true; wake?.(); });
      this.on("error", (e) => { failure = e; wake?.(); });
      while (true) {
        if (failure) throw failure;
        if (chunks.length) { yield chunks.shift(); continue; }
        if (done) return;
        await new Promise((r) => { wake = r; });
        wake = null;
      }
    }
    static from(iterable, options = {}) {
      const iterator = (iterable[Symbol.asyncIterator] ?? iterable[Symbol.iterator]).call(iterable);
      const r = new Readable({ objectMode: true, ...options, async read() { try { const { value, done } = await iterator.next(); this.push(done ? null : value); } catch (error) { this.destroy(error); } } });
      return r;
    }
  }

  class Writable extends Stream {
    constructor(options = {}) {
      super();
      this._writableState = { length: 0, ending: false, ended: false, finished: false, writing: false, buffer: [], needDrain: false, objectMode: Boolean(options.objectMode ?? options.writableObjectMode), highWaterMark: options.highWaterMark ?? (options.objectMode ? 16 : 16384), decodeStrings: options.decodeStrings !== false, destroyed: false };
      if (typeof options.write === "function") this._write = options.write;
      if (typeof options.writev === "function") this._writev = options.writev;
      if (typeof options.final === "function") this._final = options.final;
      if (typeof options.destroy === "function") this._destroy = options.destroy;
      this.writable = true;
    }
    get writableLength() { return this._writableState.length; }
    get writableEnded() { return this._writableState.ending; }
    get writableFinished() { return this._writableState.finished; }
    get writableObjectMode() { return this._writableState.objectMode; }
    get writableHighWaterMark() { return this._writableState.highWaterMark; }
    get destroyed() { return this._writableState.destroyed; }
    _write() { throw Object.assign(new Error("The _write() method is not implemented"), { code: "ERR_METHOD_NOT_IMPLEMENTED" }); }
    write(chunk, encoding, cb) {
      if (typeof encoding === "function") [cb, encoding] = [encoding, undefined];
      const s = this._writableState;
      if (s.ending) { const error = Object.assign(new Error("write after end"), { code: "ERR_STREAM_WRITE_AFTER_END" }); queue(() => { cb?.(error); this.emit("error", error); }); return false; }
      if (!s.objectMode && typeof chunk === "string" && s.decodeStrings) chunk = Buffer.from(chunk, encoding);
      s.length += s.objectMode ? 1 : byteLength(chunk);
      const ok = s.length < s.highWaterMark;
      if (!ok) s.needDrain = true;
      s.buffer.push({ chunk, encoding: encoding ?? "buffer", cb });
      if (!s.writing) this.#next();
      return ok;
    }
    #next() {
      const s = this._writableState;
      const item = s.buffer.shift();
      if (!item) {
        s.writing = false;
        if (s.needDrain && s.length < s.highWaterMark) { s.needDrain = false; queue(() => this.emit("drain")); }
        if (s.ending && !s.finished) this.#finish();
        return;
      }
      s.writing = true;
      const after = (error) => {
        s.length -= s.objectMode ? 1 : byteLength(item.chunk);
        if (error) { queue(() => { item.cb?.(error); this.emit("error", error); }); return; }
        queue(() => { item.cb?.(); this.#next(); });
      };
      try { this._write(item.chunk, item.encoding, after); } catch (error) { after(error); }
    }
    end(chunk, encoding, cb) {
      if (typeof chunk === "function") [cb, chunk] = [chunk, undefined];
      if (typeof encoding === "function") [cb, encoding] = [encoding, undefined];
      const s = this._writableState;
      if (chunk !== undefined && chunk !== null) this.write(chunk, encoding);
      if (s.ending) { if (cb) queue(cb); return this; }
      s.ending = true;
      if (cb) this.once("finish", cb);
      if (!s.writing && s.buffer.length === 0) this.#finish();
      return this;
    }
    #finish() {
      const s = this._writableState;
      if (s.finished || s.ended) return;
      s.ended = true;
      const done = (error) => queue(() => { if (error) { this.emit("error", error); return; } s.finished = true; this.writable = false; this.emit("finish"); if (this._autoClose !== false) this.emit("close"); });
      if (this._final) { try { this._final(done); } catch (error) { done(error); } } else done();
    }
    destroy(error) {
      const s = this._writableState;
      if (s.destroyed) return this;
      s.destroyed = true;
      const done = (e) => queue(() => { if (e) this.emit("error", e); this.emit("close"); });
      if (this._destroy) this._destroy(error ?? null, done); else done(error);
      return this;
    }
    cork() {}
    uncork() {}
    setDefaultEncoding() { return this; }
  }

  // A Duplex is a Readable with a Writable's methods and state beside it.
  class Duplex extends Readable {
    constructor(options = {}) {
      super(options);
      const w = new Writable(options);
      this._writableState = w._writableState;
      for (const name of ["_write", "_writev", "_final"]) if (typeof options[name.slice(1)] === "function") this[name] = options[name.slice(1)];
      this.writable = true;
      this._autoClose = options.autoDestroy === false ? false : undefined;
      if (options.allowHalfOpen === false) this.once("end", () => this.end());
    }
  }
  for (const name of ["write", "end", "cork", "uncork", "setDefaultEncoding"]) Duplex.prototype[name] = Writable.prototype[name];
  for (const name of ["writableLength", "writableEnded", "writableFinished", "writableObjectMode", "writableHighWaterMark"]) Object.defineProperty(Duplex.prototype, name, Object.getOwnPropertyDescriptor(Writable.prototype, name));
  // Writable's private steps belong to Writable instances; a Duplex runs them through a Writable over its own state.
  Duplex.prototype.write = function (chunk, encoding, cb) { return writerOf(this).write(chunk, encoding, cb); };
  Duplex.prototype.end = function (chunk, encoding, cb) { writerOf(this).end(chunk, encoding, cb); return this; };
  const writers = new WeakMap();
  function writerOf(duplex) {
    if (writers.has(duplex)) return writers.get(duplex);
    const w = new Writable({ objectMode: duplex._writableState.objectMode, highWaterMark: duplex._writableState.highWaterMark, decodeStrings: duplex._writableState.decodeStrings });
    w._writableState = duplex._writableState;
    w._write = (chunk, encoding, cb) => duplex._write(chunk, encoding, cb);
    if (duplex._final) w._final = (cb) => duplex._final(cb);
    w._autoClose = false;
    for (const name of ["drain", "finish", "error"]) w.on(name, (...args) => duplex.emit(name, ...args));
    writers.set(duplex, w);
    return w;
  }

  class Transform extends Duplex {
    constructor(options = {}) {
      super(options);
      if (typeof options.transform === "function") this._transform = options.transform;
      if (typeof options.flush === "function") this._flush = options.flush;
      // A final of the caller's runs first; the transform's own end (flush, then the readable side ended) still follows,
      // as Node's does (React Router's server entry passes one, to clear a timer).
      if (typeof options.final === "function") { const own = Transform.prototype._final, theirs = options.final; this._final = (cb) => theirs.call(this, (error) => (error ? cb(error) : own.call(this, cb))); }
      this._read = () => {};
    }
    _transform() { throw Object.assign(new Error("The _transform() method is not implemented"), { code: "ERR_METHOD_NOT_IMPLEMENTED" }); }
    _write(chunk, encoding, cb) { this._transform(chunk, encoding, (error, data) => { if (data !== undefined && data !== null) this.push(data); cb(error); }); }
    _final(cb) { const done = (error, data) => { if (data !== undefined && data !== null) this.push(data); this.push(null); cb(error); }; if (this._flush) this._flush(done); else done(); }
  }
  class PassThrough extends Transform { constructor(options) { super(options); this._transform = (chunk, _e, cb) => cb(null, chunk); } }

  function finished(stream, options, cb) {
    if (typeof options === "function") cb = options;
    let called = false;
    const done = (error) => { if (!called) { called = true; cb(error); } };
    stream.on("end", () => done());
    stream.on("finish", () => done());
    stream.on("error", (error) => done(error));
    stream.on("close", () => queue(() => done()));
    return () => {};
  }
  function pipeline(...streams) {
    const cb = typeof streams[streams.length - 1] === "function" ? streams.pop() : null;
    if (Array.isArray(streams[0])) streams = streams[0];
    let failed = false;
    const fail = (error) => { if (failed) return; failed = true; for (const s of streams) s.destroy?.(); cb?.(error); };
    for (let i = 0; i < streams.length - 1; i += 1) streams[i].pipe(streams[i + 1]);
    for (const s of streams) s.on("error", fail);
    const last = streams[streams.length - 1];
    finished(last, (error) => { if (error) fail(error); else if (!failed) cb?.(); });
    return last;
  }
  const promises = {
    pipeline: (...streams) => new Promise((resolve, reject) => pipeline(...streams, (error) => (error ? reject(error) : resolve()))),
    finished: (stream) => new Promise((resolve, reject) => finished(stream, (error) => (error ? reject(error) : resolve()))),
  };
  Stream.Readable = Readable; Stream.Writable = Writable; Stream.Duplex = Duplex; Stream.Transform = Transform; Stream.PassThrough = PassThrough;
  Stream.Stream = Stream; Stream.pipeline = pipeline; Stream.finished = finished; Stream.promises = promises;
  Stream.isReadable = (s) => s instanceof Readable && !s.destroyed; Stream.isErrored = () => false;
  // stream.addAbortSignal(signal, stream): an abort destroys the stream with an AbortError, as Node's does (Nuxt's CLI
  // imports it). A signal already aborted destroys it at once.
  Stream.addAbortSignal = (signal, stream) => {
    if (!signal || typeof signal.aborted !== "boolean") throw Object.assign(new TypeError('The "signal" argument must be an instance of AbortSignal'), { code: "ERR_INVALID_ARG_TYPE" });
    if (!stream || typeof stream.destroy !== "function") throw Object.assign(new TypeError('The "stream" argument must be an instance of a stream'), { code: "ERR_INVALID_ARG_TYPE" });
    const abort = () => stream.destroy(Object.assign(new Error("The operation was aborted"), { name: "AbortError", code: "ABORT_ERR", cause: signal.reason }));
    if (signal.aborted) abort(); else { signal.addEventListener("abort", abort, { once: true }); stream.once?.("close", () => signal.removeEventListener("abort", abort)); }
    return stream;
  };
  return Stream;
}
