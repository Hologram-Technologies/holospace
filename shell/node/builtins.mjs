// Node's core modules for the in-tab runtime (runtime.mjs), as far as they are provided: each is a factory taking the
// process's context ({ vfs, process, cwd }) and giving the module's exports. What is here is listed in PROVIDED;
// anything else Node has (dgram, worker_threads and the rest) is not provided, and requiring it is
// the runtime kernel's to refuse (HK-20, `builtin no ...`), never answered by a stand-in.
//
// The behaviour is Node 22's where it is written, held to Node by test/node.test.mjs; where a function takes options
// this does not read, they are ignored as documented beside it.
import { normalize } from "../vfs.mjs";
import { sha256HexSync, blake3Hex } from "../hash.mjs";
import { streamModule } from "./stream.mjs";
import { zlibModule } from "./zlib.mjs";
import { childProcessModule } from "./child_process.mjs";
import { netModule } from "./net.mjs";
import { httpModule } from "./http.mjs";
import { httpsModule, tlsModule } from "./https.mjs";
import { sha1Hex } from "./sha1.mjs";
import { descriptors, O } from "./fs-fd.mjs";
import { diagnosticsChannelModule, dnsModule, http2Module, inspectorModule, perfHooksModule, querystringModule, v8Module } from "./more.mjs";
import { workerThreadsModule } from "./worker-threads.mjs";
import { md5Hex, sha512Hex } from "./digests.mjs";
import { cpSync, cryptoExtras, parseArgs } from "./extras.mjs";
import { bind as bindContext, current as currentContext, enter as enterContext, leave as leaveContext, whenSettled } from "./async-context.mjs";

const enc = new TextEncoder();
const dec = new TextDecoder();

// ---- path (POSIX) ----
function pathModule() {
  const normalizeString = (path, allowAbove) => {
    const out = [];
    for (const part of path.split("/")) {
      if (part === "" || part === ".") continue;
      if (part === "..") { if (out.length && out[out.length - 1] !== "..") out.pop(); else if (allowAbove) out.push(".."); }
      else out.push(part);
    }
    return out.join("/");
  };
  const p = {
    sep: "/", delimiter: ":",
    normalize(path) {
      if (path === "") return ".";
      const absolute = path.startsWith("/"), trailing = path.endsWith("/");
      let out = normalizeString(path, !absolute);
      if (out === "" && !absolute) out = ".";
      if (out !== "" && trailing) out += "/";
      return absolute ? `/${out}` : out;
    },
    join(...parts) { const joined = parts.filter((x) => { if (typeof x !== "string") throw typeError("path", x); return x !== ""; }).join("/"); return joined === "" ? "." : p.normalize(joined); },
    resolve(...parts) {
      let resolved = "";
      for (let i = parts.length - 1; i >= -1 && !resolved.startsWith("/"); i -= 1) {
        const part = i >= 0 ? parts[i] : globalThis.process?.cwd?.() ?? "/";
        if (typeof part !== "string") throw typeError("paths[" + i + "]", part);
        if (part === "") continue;
        resolved = resolved === "" ? part : `${part}/${resolved}`;
      }
      const out = normalizeString(resolved, false);
      return `/${out}`;
    },
    isAbsolute: (path) => path.startsWith("/"),
    dirname(path) {
      if (path === "") return ".";
      const trimmed = path.replace(/\/+$/, "");
      if (trimmed === "") return "/";
      const at = trimmed.lastIndexOf("/");
      if (at === -1) return ".";
      if (at === 0) return "/";
      return trimmed.slice(0, at).replace(/\/+$/, "") || "/";
    },
    basename(path, ext) {
      const trimmed = path.replace(/\/+$/, "");
      let base = trimmed.slice(trimmed.lastIndexOf("/") + 1);
      if (ext && base.endsWith(ext) && base !== ext) base = base.slice(0, -ext.length);
      return base;
    },
    extname(path) {
      const base = p.basename(path);
      const at = base.lastIndexOf(".");
      return at <= 0 ? "" : base.slice(at);
    },
    relative(from, to) {
      const a = p.resolve(from).split("/").filter(Boolean), b = p.resolve(to).split("/").filter(Boolean);
      let i = 0;
      while (i < a.length && i < b.length && a[i] === b[i]) i += 1;
      return [...a.slice(i).map(() => ".."), ...b.slice(i)].join("/");
    },
    parse(path) {
      const root = path.startsWith("/") ? "/" : "";
      const base = p.basename(path), ext = p.extname(path);
      const dir = path.includes("/") ? p.dirname(path) : "";
      return { root, dir, base, ext, name: ext ? base.slice(0, -ext.length) : base };
    },
    format({ root = "", dir, base, name = "", ext = "" }) { const b = base ?? `${name}${ext}`; return dir ? (dir === root ? `${dir}${b}` : `${dir}/${b}`) : `${root}${b}`; },
    toNamespacedPath: (path) => path,
  };
  p.posix = p;
  // Windows paths, for code that reads them (a holospace's own are POSIX): the same operations on backslashes, a drive
  // ("C:") kept as the root it is.
  const toPosix = (s) => String(s).replace(/\\/g, "/");
  const drive = (s) => /^[a-zA-Z]:/.exec(toPosix(s))?.[0] ?? "";
  const back = (s) => s.replace(/\//g, "\\");
  const onPosix = (fn) => (...args) => { const d = drive(args[0] ?? ""); const out = fn(...args.map((a) => (typeof a === "string" ? toPosix(a).replace(/^[a-zA-Z]:/, "") : a))); return typeof out === "string" ? back(`${d && out.startsWith("/") ? d : ""}${out}`) : out; };
  const win32 = {
    sep: "\\", delimiter: ";",
    basename: (s, ext) => p.basename(toPosix(s), ext), extname: (s) => p.extname(toPosix(s)),
    dirname: onPosix(p.dirname), normalize: onPosix(p.normalize), join: onPosix(p.join), resolve: onPosix(p.resolve), relative: (a, b) => back(p.relative(toPosix(a).replace(/^[a-zA-Z]:/, ""), toPosix(b).replace(/^[a-zA-Z]:/, ""))),
    isAbsolute: (s) => /^([a-zA-Z]:)?[\\/]/.test(String(s)),
    parse: (s) => { const parsed = p.parse(toPosix(s).replace(/^[a-zA-Z]:/, "")); const d = drive(s); return { ...parsed, root: back(`${d}${parsed.root}`), dir: back(`${parsed.dir.startsWith("/") ? d : ""}${parsed.dir}`) }; },
    format: (o) => back(p.format(o)), toNamespacedPath: (s) => s, matchesGlob: p.matchesGlob,
  };
  win32.win32 = win32; win32.posix = p;
  p.win32 = win32;
  return p;
}
const typeError = (name, value) => Object.assign(new TypeError(`The "${name}" argument must be of type string. Received ${describe(value)}`), { code: "ERR_INVALID_ARG_TYPE" });
const describe = (value) => (value === null ? "null" : value === undefined ? "undefined" : typeof value === "object" ? `an instance of ${value.constructor?.name ?? "Object"}` : `type ${typeof value} (${String(value)})`);

// util.styleText's names, as util.inspect.colors gives them: [open, close].
const STYLES = Object.freeze({ reset: [0, 0], bold: [1, 22], dim: [2, 22], italic: [3, 23], underline: [4, 24], blink: [5, 25], inverse: [7, 27], hidden: [8, 28], strikethrough: [9, 29], doubleunderline: [21, 24], black: [30, 39], red: [31, 39], green: [32, 39], yellow: [33, 39], blue: [34, 39], magenta: [35, 39], cyan: [36, 39], white: [37, 39], bgBlack: [40, 49], bgRed: [41, 49], bgGreen: [42, 49], bgYellow: [43, 49], bgBlue: [44, 49], bgMagenta: [45, 49], bgCyan: [46, 49], bgWhite: [47, 49], framed: [51, 54], overlined: [53, 55], gray: [90, 39], grey: [90, 39], redBright: [91, 39], greenBright: [92, 39], yellowBright: [93, 39], blueBright: [94, 39], magentaBright: [95, 39], cyanBright: [96, 39], whiteBright: [97, 39], bgGray: [100, 49], bgRedBright: [101, 49], bgGreenBright: [102, 49], bgYellowBright: [103, 49], bgBlueBright: [104, 49], bgMagentaBright: [105, 49], bgCyanBright: [106, 49], bgWhiteBright: [107, 49] });

// ---- events ----
function eventsModule() {
  // As Node's: a function constructor (old code calls EventEmitter.call(this) and util.inherits; classes extend it), its
  // listeners in `_events`, a null-prototype object holding one listener as a function and several as an array, which
  // some packages read directly.
  function EventEmitter(options) { EventEmitter.init.call(this, options); }
  EventEmitter.init = function init() {
    if (this._events === undefined || this._events === Object.getPrototypeOf(this)._events) { this._events = Object.create(null); this._eventsCount = 0; }
    this._maxListeners = this._maxListeners || undefined;
  };
  const eventsOf = (self) => { if (!self._events) { self._events = Object.create(null); self._eventsCount = 0; } return self._events; };
  const add = (self, name, fn, prepend) => {
    if (typeof fn !== "function") throw Object.assign(new TypeError(`The "listener" argument must be of type function. Received ${fn === null ? "null" : typeof fn}`), { code: "ERR_INVALID_ARG_TYPE" });
    const events = eventsOf(self);
    if (events.newListener !== undefined && name !== "newListener") self.emit("newListener", name, fn.listener ?? fn);
    const now = events[name];
    if (now === undefined) { events[name] = fn; self._eventsCount += 1; }
    else if (typeof now === "function") events[name] = prepend ? [fn, now] : [now, fn];
    else if (prepend) now.unshift(fn); else now.push(fn);
    return self;
  };
  const onceWrap = (self, name, fn) => { const wrapped = function (...args) { self.removeListener(name, wrapped); return fn.apply(this, args); }; wrapped.listener = fn; return wrapped; };
  Object.assign(EventEmitter.prototype, {
    _events: undefined, _eventsCount: 0, _maxListeners: undefined,
    // once and addListener go through this.on, as Node's do: a subclass that overrides on (a Readable starts reading
    // when "readable" or "data" is listened for) sees every listener, however it was added.
    on(name, fn) { return add(this, name, fn, false); },
    addListener(name, fn) { return this.on(name, fn); },
    prependListener(name, fn) { return add(this, name, fn, true); },
    once(name, fn) { return this.on(name, onceWrap(this, name, fn)); },
    prependOnceListener(name, fn) { return this.prependListener(name, onceWrap(this, name, fn)); },
    removeListener(name, fn) {
      const events = eventsOf(this);
      const now = events[name];
      if (now === undefined) return this;
      if (now === fn || now.listener === fn) { delete events[name]; this._eventsCount -= 1; if (events.removeListener) this.emit("removeListener", name, now.listener ?? now); return this; }
      if (typeof now !== "function") {
        for (let i = now.length - 1; i >= 0; i -= 1) {
          if (now[i] === fn || now[i].listener === fn) {
            const [gone] = now.splice(i, 1);
            if (now.length === 1) events[name] = now[0];
            if (events.removeListener) this.emit("removeListener", name, gone.listener ?? gone);
            break;
          }
        }
      }
      return this;
    },
    off(name, fn) { return this.removeListener(name, fn); },
    removeAllListeners(name) {
      const events = eventsOf(this);
      if (name === undefined) { this._events = Object.create(null); this._eventsCount = 0; }
      else if (events[name] !== undefined) { delete events[name]; this._eventsCount -= 1; }
      return this;
    },
    emit(name, ...args) {
      const handler = eventsOf(this)[name];
      if (handler === undefined) {
        if (name === "error") { const error = args[0]; if (error instanceof Error) throw error; throw Object.assign(new Error(`Unhandled error. (${error})`), { code: "ERR_UNHANDLED_ERROR", context: error }); }
        return false;
      }
      if (typeof handler === "function") handler.apply(this, args);
      else for (const fn of [...handler]) fn.apply(this, args);
      return true;
    },
    listeners(name) { const h = eventsOf(this)[name]; return h === undefined ? [] : typeof h === "function" ? [h.listener ?? h] : h.map((f) => f.listener ?? f); },
    rawListeners(name) { const h = eventsOf(this)[name]; return h === undefined ? [] : typeof h === "function" ? [h] : [...h]; },
    listenerCount(name) { const h = eventsOf(this)[name]; return h === undefined ? 0 : typeof h === "function" ? 1 : h.length; },
    eventNames() { return Reflect.ownKeys(eventsOf(this)); },
    setMaxListeners(n) { this._maxListeners = n; return this; },
    getMaxListeners() { return this._maxListeners === undefined ? EventEmitter.defaultMaxListeners : this._maxListeners; },
  });
  EventEmitter.prototype.constructor = EventEmitter;
  EventEmitter.defaultMaxListeners = 10;
  EventEmitter.EventEmitter = EventEmitter;
  EventEmitter.listenerCount = (emitter, name) => emitter.listenerCount(name);
  EventEmitter.once = (emitter, name) => new Promise((resolve, reject) => { const ok = (...args) => { if (name !== "error") emitter.removeListener("error", fail); resolve(args); }; const fail = (error) => { emitter.removeListener(name, ok); reject(error); }; emitter.once(name, ok); if (name !== "error") emitter.once("error", fail); });
  EventEmitter.on = (emitter, name) => { const queue = [], waiting = []; emitter.on(name, (...args) => { const w = waiting.shift(); if (w) w({ value: args, done: false }); else queue.push(args); }); return { [Symbol.asyncIterator]() { return this; }, next: () => (queue.length ? Promise.resolve({ value: queue.shift(), done: false }) : new Promise((r) => waiting.push(r))), return: () => Promise.resolve({ value: undefined, done: true }) }; };
  EventEmitter.errorMonitor = Symbol("events.errorMonitor");
  EventEmitter.captureRejections = false;
  EventEmitter.getEventListeners = (emitter, name) => (typeof emitter.listeners === "function" ? emitter.listeners(name) : []);
  EventEmitter.setMaxListeners = () => {};
  return EventEmitter;
}

// ---- buffer ----
function bufferModule() {
  const b64 = (bytes) => { let s = ""; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); };
  const fromB64 = (text) => Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/").replace(/[^A-Za-z0-9+/]/g, "") .padEnd(Math.ceil(text.replace(/[^A-Za-z0-9+/_-]/g, "").length / 4) * 4, "=")), (c) => c.charCodeAt(0));
  const encodingOf = (e) => { const v = String(e ?? "utf8").toLowerCase(); return v === "utf-8" ? "utf8" : v === "binary" ? "latin1" : v === "ucs2" || v === "ucs-2" || v === "utf-16le" ? "utf16le" : v; };
  const bytesOf = (text, encoding) => {
    switch (encodingOf(encoding)) {
      case "utf8": return enc.encode(text);
      case "hex": { const out = new Uint8Array(Math.floor(text.length / 2)); for (let i = 0; i < out.length; i += 1) { const v = parseInt(text.substr(i * 2, 2), 16); if (Number.isNaN(v)) return out.subarray(0, i); out[i] = v; } return out; }
      case "base64": case "base64url": return fromB64(text);
      case "latin1": case "ascii": return Uint8Array.from(text, (c) => c.charCodeAt(0) & 0xff);
      case "utf16le": { const out = new Uint8Array(text.length * 2); for (let i = 0; i < text.length; i += 1) { const c = text.charCodeAt(i); out[i * 2] = c & 0xff; out[i * 2 + 1] = c >> 8; } return out; }
      default: throw Object.assign(new TypeError(`Unknown encoding: ${encoding}`), { code: "ERR_UNKNOWN_ENCODING" });
    }
  };
  class Buffer extends Uint8Array {
    static from(value, encodingOrOffset, length) {
      if (typeof value === "string") return Buffer.adopt(bytesOf(value, encodingOrOffset));
      if (value instanceof ArrayBuffer) return new Buffer(value, encodingOrOffset ?? 0, length ?? value.byteLength - (encodingOrOffset ?? 0));
      if (ArrayBuffer.isView(value)) { const out = Buffer.alloc(value.byteLength); out.set(new Uint8Array(value.buffer, value.byteOffset, value.byteLength)); return out; }
      if (Array.isArray(value) || (value && typeof value.length === "number")) { const out = Buffer.alloc(value.length); for (let i = 0; i < value.length; i += 1) out[i] = value[i] & 0xff; return out; }
      if (value?.type === "Buffer" && Array.isArray(value.data)) return Buffer.from(value.data);
      throw Object.assign(new TypeError(`The first argument must be of type string or an instance of Buffer, ArrayBuffer, or Array or an Array-like Object. Received ${describe(value)}`), { code: "ERR_INVALID_ARG_TYPE" });
    }
    static adopt(bytes) { return new Buffer(bytes.buffer, bytes.byteOffset, bytes.byteLength); }
    static alloc(size, fill, encoding) { const out = new Buffer(size); if (fill !== undefined) out.fill(fill, 0, size, encoding); return out; }
    static allocUnsafe(size) { return new Buffer(size); }
    static allocUnsafeSlow(size) { return new Buffer(size); }
    static isBuffer(value) { return value instanceof Buffer; }
    static isEncoding(e) { return ["utf8", "hex", "base64", "base64url", "latin1", "ascii", "utf16le"].includes(encodingOf(e)); }
    static byteLength(value, encoding) { return typeof value === "string" ? bytesOf(value, encoding).length : value.byteLength; }
    static concat(list, total) { const length = total ?? list.reduce((n, b) => n + b.length, 0); const out = Buffer.alloc(length); let at = 0; for (const b of list) { if (at >= length) break; out.set(b.subarray(0, length - at), at); at += b.length; } return out; }
    static compare(a, b) { return a.compare(b); }
    toString(encoding = "utf8", start = 0, end = this.length) {
      const bytes = this.subarray(start, end);
      switch (encodingOf(encoding)) {
        case "utf8": return dec.decode(bytes);
        case "hex": return Array.from(bytes, (x) => x.toString(16).padStart(2, "0")).join("");
        case "base64": return b64(bytes);
        case "base64url": return b64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
        case "latin1": return String.fromCharCode(...bytes);
        case "ascii": return String.fromCharCode(...Array.from(bytes, (x) => x & 0x7f));
        case "utf16le": { let s = ""; for (let i = 0; i + 1 < bytes.length; i += 2) s += String.fromCharCode(bytes[i] | (bytes[i + 1] << 8)); return s; }
        default: throw Object.assign(new TypeError(`Unknown encoding: ${encoding}`), { code: "ERR_UNKNOWN_ENCODING" });
      }
    }
    toJSON() { return { type: "Buffer", data: Array.from(this) }; }
    equals(other) { return this.length === other.length && this.every((x, i) => x === other[i]); }
    compare(other) { const n = Math.min(this.length, other.length); for (let i = 0; i < n; i += 1) if (this[i] !== other[i]) return this[i] < other[i] ? -1 : 1; return this.length === other.length ? 0 : this.length < other.length ? -1 : 1; }
    slice(start, end) { return this.subarray(start, end); }
    subarray(start, end) { const s = super.subarray(start, end); return new Buffer(s.buffer, s.byteOffset, s.byteLength); }
    write(text, offset = 0, length, encoding) { if (typeof offset === "string") [encoding, offset] = [offset, 0]; const bytes = bytesOf(text, encoding).subarray(0, length ?? this.length - offset); this.set(bytes.subarray(0, this.length - offset), offset); return Math.min(bytes.length, this.length - offset); }
    fill(value, offset = 0, end = this.length, encoding) { if (typeof value === "string") { const bytes = bytesOf(value, encoding); if (!bytes.length) return super.fill(0, offset, end); for (let i = offset; i < end; i += 1) this[i] = bytes[(i - offset) % bytes.length]; return this; } return super.fill(value, offset, end); }
    indexOf(value, from = 0) { if (typeof value === "number") return super.indexOf(value, from); const needle = typeof value === "string" ? enc.encode(value) : value; outer: for (let i = from; i <= this.length - needle.length; i += 1) { for (let j = 0; j < needle.length; j += 1) if (this[i + j] !== needle[j]) continue outer; return i; } return -1; }
    includes(value, from) { return this.indexOf(value, from) !== -1; }
    copy(target, targetStart = 0, start = 0, end = this.length) { const part = this.subarray(start, end).subarray(0, target.length - targetStart); target.set(part, targetStart); return part.length; }
    // Variable-width integers of 1 to 6 bytes, as Node reads and writes them.
    readUIntBE(at, size) { let v = 0; for (let i = 0; i < size; i += 1) v = v * 256 + this.#byte(at + i); return v; }
    readUIntLE(at, size) { let v = 0; for (let i = size - 1; i >= 0; i -= 1) v = v * 256 + this.#byte(at + i); return v; }
    readIntBE(at, size) { const v = this.readUIntBE(at, size); return v >= 2 ** (8 * size - 1) ? v - 2 ** (8 * size) : v; }
    readIntLE(at, size) { const v = this.readUIntLE(at, size); return v >= 2 ** (8 * size - 1) ? v - 2 ** (8 * size) : v; }
    writeUIntBE(v, at, size) { this.#byte(at + size - 1); for (let i = size - 1; i >= 0; i -= 1) { this[at + i] = v % 256; v = Math.floor(v / 256); } return at + size; }
    writeUIntLE(v, at, size) { this.#byte(at + size - 1); for (let i = 0; i < size; i += 1) { this[at + i] = v % 256; v = Math.floor(v / 256); } return at + size; }
    writeIntBE(v, at, size) { return this.writeUIntBE(v < 0 ? v + 2 ** (8 * size) : v, at, size); }
    writeIntLE(v, at, size) { return this.writeUIntLE(v < 0 ? v + 2 ** (8 * size) : v, at, size); }
    #byte(at) { if (!Number.isInteger(at) || at < 0 || at >= this.length) throw Object.assign(new RangeError(`The value of "offset" is out of range. It must be >= 0 and <= ${this.length - 1}. Received ${at}`), { code: "ERR_OUT_OF_RANGE" }); return this[at]; }
  }
  // The fixed-width reads and writes, both byte orders, each bounded by the buffer (ERR_OUT_OF_RANGE past its end).
  const FIXED = [["UInt8", 1, "Uint8"], ["Int8", 1, "Int8"], ["UInt16", 2, "Uint16"], ["Int16", 2, "Int16"], ["UInt32", 4, "Uint32"], ["Int32", 4, "Int32"], ["Float", 4, "Float32"], ["Double", 8, "Float64"], ["BigUInt64", 8, "BigUint64"], ["BigInt64", 8, "BigInt64"]];
  const view = (b, at, size) => {
    // As Node: ERR_BUFFER_OUT_OF_BOUNDS when the buffer is shorter than the value, else ERR_OUT_OF_RANGE for the offset.
    if (!Number.isInteger(at) || at < 0 || at + size > b.length) throw Object.assign(new RangeError(b.length < size ? "Attempt to access memory outside buffer bounds" : `The value of "offset" is out of range. It must be >= 0 and <= ${b.length - size}. Received ${at}`), { code: b.length < size ? "ERR_BUFFER_OUT_OF_BOUNDS" : "ERR_OUT_OF_RANGE" });
    return new DataView(b.buffer, b.byteOffset, b.byteLength);
  };
  for (const [name, size, kind] of FIXED) {
    for (const order of size === 1 ? [""] : ["LE", "BE"]) {
      const little = order === "LE";
      Buffer.prototype[`read${name}${order}`] = function (at = 0) { return view(this, at, size)[`get${kind}`](at, little); };
      Buffer.prototype[`write${name}${order}`] = function (value, at = 0) { view(this, at, size)[`set${kind}`](at, value, little); return at + size; };
      // Node's lowercase aliases: readUint16BE and the rest.
      if (name.includes("UInt")) { const alias = name.replace("UInt", "Uint"); Buffer.prototype[`read${alias}${order}`] = Buffer.prototype[`read${name}${order}`]; Buffer.prototype[`write${alias}${order}`] = Buffer.prototype[`write${name}${order}`]; }
    }
  }
  for (const name of ["UIntBE", "UIntLE"]) { Buffer.prototype[`read${name.replace("UInt", "Uint")}`] = Buffer.prototype[`read${name}`]; Buffer.prototype[`write${name.replace("UInt", "Uint")}`] = Buffer.prototype[`write${name}`]; }
  Object.defineProperty(Buffer.prototype, "parent", { get() { return this.buffer; } });
  return { Buffer, kMaxLength: 2 ** 32, constants: { MAX_LENGTH: 2 ** 32, MAX_STRING_LENGTH: 2 ** 29 - 24 }, isUtf8: (b) => { try { new TextDecoder("utf-8", { fatal: true }).decode(b); return true; } catch { return false; } } };
}

// ---- util ----
function utilModule() {
  const inspect = (value, options = {}) => show(value, typeof options === "object" ? options : {}, 0, new Set());
  inspect.custom = Symbol.for("nodejs.util.inspect.custom");
  inspect.defaultOptions = { depth: 2 };
  const quote = (s) => `'${s.replace(/\\/g, "\\\\").replace(/'/g, "\\'").replace(/\n/g, "\\n")}'`;
  function show(value, options, depth, seen) {
    if (value === null) return "null";
    if (value === undefined) return "undefined";
    if (typeof value === "string") return quote(value);
    if (typeof value === "number") return Object.is(value, -0) ? "-0" : String(value);
    if (typeof value === "bigint") return `${value}n`;
    if (typeof value === "boolean") return String(value);
    if (typeof value === "symbol") return value.toString();
    if (typeof value === "function") { const name = value.name ? `: ${value.name}` : " (anonymous)"; return /^class\s/.test(Function.prototype.toString.call(value)) ? `[class ${value.name || "(anonymous)"}]` : `[Function${name}]`; }
    if (typeof value[inspect.custom] === "function") return String(value[inspect.custom](options.depth ?? 2, options, inspect));
    if (seen.has(value)) return "[Circular *1]";
    if (value instanceof Error) return value.stack ?? `${value.name}: ${value.message}`;
    if (value instanceof Date) return Number.isNaN(value.getTime()) ? "Invalid Date" : value.toISOString();
    if (value instanceof RegExp) return String(value);
    const maxDepth = options.depth === undefined ? 2 : options.depth === null ? Infinity : options.depth;
    const inner = (v) => show(v, options, depth + 1, new Set([...seen, value]));
    if (Array.isArray(value)) {
      if (depth > maxDepth) return "[Array]";
      if (value.length === 0) return "[]";
      return wrap(value.map((v) => (v === undefined ? "undefined" : inner(v))), "[", "]");
    }
    if (value instanceof Map) return depth > maxDepth ? "[Map]" : `Map(${value.size}) ${value.size ? wrap([...value].map(([k, v]) => `${inner(k)} => ${inner(v)}`), "{", "}") : "{}"}`;
    if (value instanceof Set) return depth > maxDepth ? "[Set]" : `Set(${value.size}) ${value.size ? wrap([...value].map(inner), "{", "}") : "{}"}`;
    if (ArrayBuffer.isView(value)) { const name = value.constructor?.name ?? "TypedArray"; if (name === "Buffer") return `<Buffer${Array.from(value.subarray(0, 50), (x) => ` ${x.toString(16).padStart(2, "0")}`).join("")}${value.length > 50 ? ` ... ${value.length - 50} more bytes` : ""}>`; return `${name}(${value.length}) ${wrap(Array.from(value, String), "[", "]")}`; }
    if (value instanceof Promise) return "Promise { <pending> }";
    const keys = Object.keys(value);
    const ctor = Object.getPrototypeOf(value) === null ? "[Object: null prototype] " : value.constructor && value.constructor !== Object ? `${value.constructor.name} ` : "";
    if (depth > maxDepth) return ctor ? `[${ctor.trim()}]` : "[Object]";
    if (keys.length === 0) return `${ctor}{}`;
    return ctor + wrap(keys.map((k) => `${/^[A-Za-z_$][\w$]*$/.test(k) ? k : quote(k)}: ${inner(value[k])}`), "{", "}");
  }
  const wrap = (items, open, close) => { const flat = `${open} ${items.join(", ")} ${close}`; return flat.length <= 72 && !items.some((i) => i.includes("\n")) ? flat : `${open}\n${items.map((i) => `  ${i.replace(/\n/g, "\n  ")}`).join(",\n")}\n${close}`; };
  const format = (first, ...args) => {
    if (typeof first === "string" && args.length === 0) return first;
    if (typeof first !== "string") return [first, ...args].map((v) => (typeof v === "string" ? v : inspect(v))).join(" ");
    let i = 0;
    const out = first.replace(/%([sdifjoOc%])/g, (m, f) => {
      if (f === "%") return "%";
      if (i >= args.length) return m;
      const v = args[i++];
      switch (f) {
        case "s": return typeof v === "string" ? v : typeof v === "bigint" ? `${v}n` : typeof v === "object" && v !== null ? inspect(v, { depth: 1 }) : String(v);
        case "d": case "i": return typeof v === "bigint" ? `${v}n` : String(f === "i" ? parseInt(v) : Number(v));
        case "f": return String(parseFloat(v));
        case "j": try { return JSON.stringify(v); } catch { return "[Circular]"; }
        case "o": case "O": return inspect(v);
        case "c": return "";
        default: return m;
      }
    });
    return [out, ...args.slice(i).map((v) => (typeof v === "string" ? v : inspect(v)))].join(" ");
  };
  const promisify = (fn) => { if (fn[promisify.custom]) return fn[promisify.custom]; return function (...args) { return new Promise((resolve, reject) => fn.call(this, ...args, (error, value) => (error ? reject(error) : resolve(value)))); }; };
  promisify.custom = Symbol.for("nodejs.util.promisify.custom");
  const isDeepStrictEqual = (a, b) => deepEqual(a, b, true);
  return {
    format, inspect, promisify, isDeepStrictEqual,
    formatWithOptions: (_options, ...args) => format(...args),
    inherits(ctor, superCtor) { Object.setPrototypeOf(ctor.prototype, superCtor.prototype); Object.setPrototypeOf(ctor, superCtor); ctor.super_ = superCtor; },
    deprecate(fn, message) { let warned = false; return function (...args) { if (!warned) { warned = true; globalThis.process?.emitWarning?.(message, "DeprecationWarning"); } return fn.apply(this, args); }; },
    callbackify: (fn) => (...args) => { const cb = args.pop(); fn(...args).then((v) => cb(null, v), (e) => cb(e)); },
    debuglog: () => Object.assign(() => {}, { enabled: false }),
    isArray: Array.isArray, isError: (e) => e instanceof Error, isFunction: (f) => typeof f === "function", isString: (s) => typeof s === "string", isObject: (o) => o !== null && typeof o === "object",
    types: { isPromise: (p) => p instanceof Promise, isDate: (d) => d instanceof Date, isRegExp: (r) => r instanceof RegExp, isUint8Array: (u) => u instanceof Uint8Array, isAnyArrayBuffer: (b) => b instanceof ArrayBuffer, isTypedArray: (t) => ArrayBuffer.isView(t) && !(t instanceof DataView), isNativeError: (e) => e instanceof Error, isAsyncFunction: (f) => typeof f === "function" && f.constructor?.name === "AsyncFunction", isGeneratorFunction: (f) => typeof f === "function" && /GeneratorFunction/.test(f.constructor?.name ?? "") },
    TextEncoder, TextDecoder, parseArgs,
    stripVTControlCharacters: (s) => s.replace(/\x1b\[[0-9;]*[A-Za-z]/g, ""),
    // As Node 22's: styled only for a stream that is a terminal (validateStream, the default, against process.stdout).
    styleText(format, text, { validateStream = true, stream = globalThis.process?.stdout } = {}) {
      if (typeof text !== "string") throw Object.assign(new TypeError(`The "text" argument must be of type string. Received ${typeof text}`), { code: "ERR_INVALID_ARG_TYPE" });
      const names = Array.isArray(format) ? format : [format];
      for (const name of names) if (!(name in STYLES)) throw Object.assign(new TypeError(`The argument 'format' must be one of: ${Object.keys(STYLES).join(", ")}. Received ${JSON.stringify(name)}`), { code: "ERR_INVALID_ARG_VALUE" });
      if (validateStream && !stream?.isTTY) return text;
      return names.reduce((t, name) => `\x1b[${STYLES[name][0]}m${t}\x1b[${STYLES[name][1]}m`, text);
    },
  };
}
function deepEqual(a, b, strict) {
  if (strict ? Object.is(a, b) : a == b) return true; // eslint-disable-line eqeqeq
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (strict && Object.getPrototypeOf(a) !== Object.getPrototypeOf(b)) return false;
  if (a instanceof Date) return b instanceof Date && a.getTime() === b.getTime();
  if (ArrayBuffer.isView(a)) return ArrayBuffer.isView(b) && a.length === b.length && a.every((x, i) => x === b[i]);
  if (a instanceof Map) return b instanceof Map && a.size === b.size && [...a].every(([k, v]) => b.has(k) && deepEqual(v, b.get(k), strict));
  if (a instanceof Set) return b instanceof Set && a.size === b.size && [...a].every((v) => b.has(v));
  const ka = Object.keys(a), kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k) => Object.hasOwn(b, k) && deepEqual(a[k], b[k], strict));
}

// ---- assert ----
function assertModule(util) {
  class AssertionError extends Error {
    constructor({ message, actual, expected, operator }) { super(message); this.name = "AssertionError"; this.code = "ERR_ASSERTION"; Object.assign(this, { actual, expected, operator, generatedMessage: false }); }
  }
  const fail = (message, actual, expected, operator, fallback) => { throw message instanceof Error ? message : new AssertionError({ message: message ?? fallback, actual, expected, operator }); };
  const assert = (value, message) => { if (!value) fail(message, value, true, "==", "The expression evaluated to a falsy value:\n\n  assert(" + util.inspect(value) + ")\n"); };
  Object.assign(assert, {
    AssertionError, ok: assert,
    equal: (a, b, m) => { if (a != b) fail(m, a, b, "==", `${util.inspect(a)} == ${util.inspect(b)}`); }, // eslint-disable-line eqeqeq
    notEqual: (a, b, m) => { if (a == b) fail(m, a, b, "!=", `${util.inspect(a)} != ${util.inspect(b)}`); }, // eslint-disable-line eqeqeq
    strictEqual: (a, b, m) => { if (!Object.is(a, b)) fail(m, a, b, "strictEqual", `Expected values to be strictly equal:\n\n${util.inspect(a)} !== ${util.inspect(b)}\n`); },
    notStrictEqual: (a, b, m) => { if (Object.is(a, b)) fail(m, a, b, "notStrictEqual", `Expected "actual" to be strictly unequal to: ${util.inspect(b)}`); },
    deepEqual: (a, b, m) => { if (!deepEqual(a, b, false)) fail(m, a, b, "deepEqual", "Expected values to be loosely deep-equal"); },
    deepStrictEqual: (a, b, m) => { if (!deepEqual(a, b, true)) fail(m, a, b, "deepStrictEqual", "Expected values to be strictly deep-equal"); },
    notDeepStrictEqual: (a, b, m) => { if (deepEqual(a, b, true)) fail(m, a, b, "notDeepStrictEqual", "Expected \"actual\" not to be strictly deep-equal to: " + util.inspect(b)); },
    throws(fn, expected, m) { try { fn(); } catch (error) { if (typeof expected === "function" && expected.prototype !== undefined && !(error instanceof expected)) throw error; if (expected && typeof expected === "object") for (const [k, v] of Object.entries(expected)) if (!(v instanceof RegExp ? v.test(error[k]) : deepEqual(error[k], v, true))) fail(m, error, expected, "throws", `Expected values to be strictly deep-equal: ${k}`); return; } fail(typeof expected === "string" ? expected : m, undefined, expected, "throws", "Missing expected exception."); },
    async rejects(p, expected, m) { try { await (typeof p === "function" ? p() : p); } catch { return; } fail(m, undefined, expected, "rejects", "Missing expected rejection."); },
    doesNotThrow(fn) { fn(); },
    match: (s, re, m) => { if (!re.test(s)) fail(m, s, re, "match", `The input did not match the regular expression ${re}. Input:\n\n${util.inspect(s)}\n`); },
    fail: (m) => fail(m ?? "Failed", undefined, undefined, "fail", "Failed"),
  });
  assert.strict = assert;
  return assert;
}

// ---- os, tty ----
function osModule() {
  return {
    EOL: "\n", platform: () => "linux", type: () => "Linux", arch: () => "x64", release: () => "6.0.0-holospace", version: () => "#1 Holospace",
    machine: () => "x86_64", endianness: () => "LE", hostname: () => "holospace", homedir: () => globalThis.process?.env?.HOME ?? "/home", tmpdir: () => "/tmp",
    cpus: () => [{ model: "Holospace", speed: 0, times: { user: 0, nice: 0, sys: 0, idle: 0, irq: 0 } }], availableParallelism: () => 1,
    totalmem: () => 2 ** 32, freemem: () => 2 ** 31, uptime: () => Math.floor(performance.now() / 1000), loadavg: () => [0, 0, 0],
    networkInterfaces: () => ({}), userInfo: () => ({ uid: 1000, gid: 1000, username: "holospace", homedir: globalThis.process?.env?.HOME ?? "/home", shell: "/bin/jsh" }),
    constants: { signals: { SIGHUP: 1, SIGINT: 2, SIGQUIT: 3, SIGKILL: 9, SIGUSR1: 10, SIGUSR2: 12, SIGPIPE: 13, SIGALRM: 14, SIGTERM: 15 }, errno: { EPERM: 1, ENOENT: 2, EINTR: 4, EIO: 5, EBADF: 9, EAGAIN: 11, ENOMEM: 12, EACCES: 13, EEXIST: 17, ENOTDIR: 20, EISDIR: 21, EINVAL: 22, EMFILE: 24, ENOSPC: 28, EPIPE: 32, ENOTEMPTY: 39, EADDRINUSE: 98, ECONNRESET: 104, ETIMEDOUT: 110, ECONNREFUSED: 111 } },
  };
}
function ttyModule() { return { isatty: () => false, ReadStream: class ReadStream {}, WriteStream: class WriteStream {} }; }

// ---- url ----
// The legacy url.parse, as Node's: no validation, every part kept as written but the protocol and host lowercased;
// a relative URL (a request's url) is its path, search and hash; with parseQueryString, query is an object ({} when
// there is no search, as Node gives it).
const SLASHED = new Set(["http:", "https:", "ftp:", "gopher:", "file:", "ws:", "wss:"]);
function Url() { Object.assign(this, { protocol: null, slashes: null, auth: null, host: null, port: null, hostname: null, hash: null, search: null, query: null, pathname: null, path: null, href: null }); }
Url.prototype.format = function () { return legacyFormat(this); };
function queryObject(text) {
  const out = Object.create(null);
  for (const [key, value] of new URLSearchParams(text)) out[key] = key in out ? [].concat(out[key], value) : value;
  return out;
}
function legacyParse(text, parseQueryString = false, slashesDenoteHost = false) {
  if (text instanceof Url) return text;
  if (typeof text !== "string") throw Object.assign(new TypeError(`The "url" argument must be of type string. Received ${text === null ? "null" : typeof text}`), { code: "ERR_INVALID_ARG_TYPE" });
  const u = new Url();
  // A backslash before the search or hash is a slash, as browsers and Node read it.
  const cut = text.trim().search(/[?#]/);
  let rest = cut === -1 ? text.trim().replace(/\\/g, "/") : text.trim().slice(0, cut).replace(/\\/g, "/") + text.trim().slice(cut);
  const hashAt = rest.indexOf("#");
  if (hashAt !== -1) { u.hash = rest.slice(hashAt); rest = rest.slice(0, hashAt); }
  const queryAt = rest.indexOf("?");
  if (queryAt !== -1) { u.search = rest.slice(queryAt); u.query = rest.slice(queryAt + 1); rest = rest.slice(0, queryAt); }
  const proto = /^[a-z0-9.+-]+:/i.exec(rest);
  if (proto) { u.protocol = proto[0].toLowerCase(); rest = rest.slice(proto[0].length); }
  if ((proto || slashesDenoteHost) && rest.startsWith("//") && u.protocol !== "javascript:") { u.slashes = true; rest = rest.slice(2); }
  // Node reads a host after "//", and for a protocol neither slashed nor hostless (mailto:) without one.
  if (u.slashes || (u.protocol && !SLASHED.has(u.protocol) && u.protocol !== "javascript:")) {
    const end = rest.search(/[/]/);
    let host = end === -1 ? rest : rest.slice(0, end);
    rest = end === -1 ? "" : rest.slice(end);
    const at = host.lastIndexOf("@");
    if (at !== -1) { u.auth = decodeURIComponent(host.slice(0, at)); host = host.slice(at + 1); }
    const port = /:(\d*)$/.exec(host);
    if (port) { if (port[1]) u.port = port[1]; host = host.slice(0, port.index); }
    u.hostname = host.replace(/^\[|\]$/g, "").toLowerCase();
    u.host = `${host.toLowerCase()}${u.port ? `:${u.port}` : ""}`;
  }
  if (rest) u.pathname = rest;
  else if (u.slashes && SLASHED.has(u.protocol)) u.pathname = "/";
  if (u.pathname !== null || u.search !== null) u.path = `${u.pathname ?? ""}${u.search ?? ""}`;
  if (parseQueryString) u.query = queryObject(u.query ?? "");
  u.href = legacyFormat(u);
  return u;
}
function legacyFormat(u) {
  const protocol = u.protocol ? (u.protocol.endsWith(":") ? u.protocol : `${u.protocol}:`) : "";
  let host = "";
  if (u.host) host = `${u.auth ? `${encodeURIComponent(u.auth).replace(/%3A/i, ":")}@` : ""}${u.host}`;
  else if (u.hostname) host = `${u.auth ? `${encodeURIComponent(u.auth).replace(/%3A/i, ":")}@` : ""}${u.hostname.includes(":") ? `[${u.hostname}]` : u.hostname}${u.port ? `:${u.port}` : ""}`;
  let pathname = u.pathname ?? "";
  const slashes = u.slashes || ((!protocol || SLASHED.has(protocol)) && host !== "");
  if (slashes && host !== "" && pathname && !pathname.startsWith("/")) pathname = `/${pathname}`;
  let search = u.search ?? "";
  if (!search && u.query && typeof u.query === "object" && Object.keys(u.query).length) search = `?${new URLSearchParams(Object.entries(u.query).flatMap(([k, v]) => [].concat(v).map((x) => [k, String(x)])))}`;
  if (search && !search.startsWith("?")) search = `?${search}`;
  const hash = u.hash ? (u.hash.startsWith("#") ? u.hash : `#${u.hash}`) : "";
  return `${protocol}${slashes ? "//" : ""}${host}${pathname}${search}${hash}`;
}
function urlModule() {
  return {
    URL, URLSearchParams,
    fileURLToPath(url) { const u = typeof url === "string" ? new URL(url) : url; if (u.protocol !== "file:") throw Object.assign(new TypeError("The URL must be of scheme file"), { code: "ERR_INVALID_URL_SCHEME" }); return decodeURIComponent(u.pathname); },
    // As Node's: a path that ends in a separator keeps it (a directory's URL, against which others resolve).
    pathToFileURL: (path) => { const full = normalize(String(path), globalThis.process?.cwd?.() ?? "/"); const slash = /\/$/.test(String(path)) && full !== "/" ? "/" : ""; return new URL(`file://${encodeURI(full + slash).replace(/[?#]/g, encodeURIComponent)}`); },
    Url, parse: legacyParse,
    // As Node's: against an absolute URL, the URL standard's resolution; against a relative one, the same, kept relative.
    resolve(from, to) {
      from = String(from); to = String(to);
      if (/^[a-z][a-z0-9.+-]*:/i.test(from)) return new URL(to, from).href;
      const out = new URL(to, new URL(from, "resolve://dummy/")).href.slice("resolve://dummy".length);
      return from.startsWith("/") || to.startsWith("/") ? out : out.slice(1);
    },
    format: (u, options) => (u instanceof URL ? (options && options.fragment === false ? u.href.replace(/#.*$/, "") : u.href) : typeof u === "string" ? legacyFormat(legacyParse(u)) : legacyFormat(u)),
  };
}

// ---- string_decoder ----
function stringDecoderModule(buffer) {
  class StringDecoder {
    constructor(encoding = "utf8") { this.encoding = encoding; this.decoder = ["utf8", "utf-8"].includes(String(encoding).toLowerCase()) ? new TextDecoder("utf-8") : null; }
    write(bytes) { return this.decoder ? this.decoder.decode(bytes, { stream: true }) : buffer.Buffer.from(bytes).toString(this.encoding); }
    end(bytes) { return (bytes ? this.write(bytes) : "") + (this.decoder ? this.decoder.decode() : ""); }
  }
  return { StringDecoder };
}

// ---- crypto (what can be answered synchronously here) ----
function cryptoModule(buffer) {
  const hashes = { sha256: (b) => sha256HexSync(b), sha512: (b) => sha512Hex(b), blake3: (b) => blake3Hex(b), sha1: (b) => sha1Hex(b), md5: (b) => md5Hex(b) };
  const cryptoApi = {
    // getRandomValues fills at most 65536 bytes a call.
    randomBytes(n, cb) { const out = buffer.Buffer.alloc(n); for (let at = 0; at < n; at += 65536) crypto.getRandomValues(out.subarray(at, Math.min(n, at + 65536))); if (cb) { queueMicrotask(() => cb(null, out)); return undefined; } return out; },
    // Fill a buffer (or a part of it) with random bytes, as Node's; getRandomValues takes at most 65536 a call.
    randomFillSync(view, offset = 0, size) {
      const bytes = new Uint8Array(view.buffer ?? view, view.byteOffset ?? 0, view.byteLength);
      const end = size === undefined ? bytes.length : offset + size;
      if (offset < 0 || end > bytes.length) throw Object.assign(new RangeError(`The value of "offset + size" is out of range. It must be <= ${bytes.length}. Received ${end}`), { code: "ERR_OUT_OF_RANGE" });
      for (let at = offset; at < end; at += 65536) crypto.getRandomValues(bytes.subarray(at, Math.min(end, at + 65536)));
      return view;
    },
    randomFill(view, offset, size, cb) { if (typeof offset === "function") [cb, offset, size] = [offset, 0, undefined]; else if (typeof size === "function") [cb, size] = [size, undefined]; try { cryptoApi.randomFillSync(view, offset, size); queueMicrotask(() => cb(null, view)); } catch (e) { queueMicrotask(() => cb(e)); } },
    randomUUID: () => crypto.randomUUID(),
    getRandomValues: (a) => crypto.getRandomValues(a),
    randomInt(min, max) { if (max === undefined) [min, max] = [0, min]; return min + Math.floor((crypto.getRandomValues(new Uint32Array(1))[0] / 2 ** 32) * (max - min)); },
    createHash(name) {
      const algorithm = String(name).toLowerCase();
      if (!hashes[algorithm]) throw Object.assign(new Error(`Digest method not supported here: ${name} (sha256, sha512, sha1, md5 and blake3 are)`), { code: "ERR_CRYPTO_INVALID_DIGEST" });
      const parts = [];
      const hash = {
        update(data, encoding) { parts.push(typeof data === "string" ? buffer.Buffer.from(data, encoding) : new Uint8Array(data.buffer ?? data, data.byteOffset ?? 0, data.byteLength)); return hash; },
        digest(encoding) { const hex = hashes[algorithm](buffer.Buffer.concat(parts)); const out = buffer.Buffer.from(hex, "hex"); return encoding ? out.toString(encoding) : out; },
      };
      return hash;
    },
    // Node 21.7's one-shot digest: hash(algorithm, data, outputEncoding = "hex").
    hash(algorithm, data, encoding = "hex") { const digest = cryptoApi.createHash(algorithm).update(data).digest(); return encoding === "buffer" ? digest : digest.toString(encoding); },
    getHashes: () => Object.keys(hashes),
    // HMAC over these hashes (block 64 bytes each), timingSafeEqual, and key objects named but refused (extras.mjs).
    ...cryptoExtras({ Buffer: buffer.Buffer, createHash: (name) => cryptoApi.createHash(name), blockSizes: { sha256: 64, sha512: 128, sha1: 64, md5: 64, blake3: 64 } }),
    webcrypto: globalThis.crypto, subtle: globalThis.crypto?.subtle,
  };
  return cryptoApi;
}

// ---- fs ----
function fsModule({ vfs, buffer, cwd, process: processOf, events, stream, keepAlive = () => () => {} }) {
  const at = (path) => {
    if (path instanceof URL) path = decodeURIComponent(path.pathname);
    if (ArrayBuffer.isView(path)) path = dec.decode(path);
    if (typeof path !== "string") throw Object.assign(new TypeError(`The "path" argument must be of type string or an instance of Buffer or URL. Received ${describe(path)}`), { code: "ERR_INVALID_ARG_TYPE" });
    return normalize(path, cwd());
  };
  const encodingOf = (options) => (typeof options === "string" ? options : options?.encoding ?? null);
  const asBuffer = (bytes) => buffer.Buffer.adopt(bytes);
  const stats = (s) => {
    const out = Object.assign(Object.create(Stats.prototype), s);
    for (const name of ["atime", "mtime", "ctime", "birthtime"]) out[name] = new Date(s[`${name}Ms`]);
    return out;
  };
  class Stats {}
  for (const k of ["isFile", "isDirectory", "isSymbolicLink", "isBlockDevice", "isCharacterDevice", "isFIFO", "isSocket"]) Stats.prototype[k] = function () { return this[`_${k}`]; };
  const statOf = (s) => { const out = stats(s); for (const k of ["isFile", "isDirectory", "isSymbolicLink", "isBlockDevice", "isCharacterDevice", "isFIFO", "isSocket"]) { out[`_${k}`] = s[k](); delete out[k]; } return out; };
  const sync = {
    existsSync: (p) => { try { return vfs.fs.exists(at(p)); } catch { return false; } },
    readFileSync(p, options) { const e = encodingOf(options); const bytes = vfs.fs.readFile(at(p)); return e ? buffer.Buffer.adopt(bytes).toString(e) : asBuffer(bytes); },
    writeFileSync(p, data, options) { vfs.fs.writeFile(at(p), typeof data === "string" ? buffer.Buffer.from(data, encodingOf(options) ?? "utf8") : data, { flag: options?.flag === "a" ? "a" : options?.flag === "wx" ? "wx" : "w", mode: options?.mode }); },
    appendFileSync(p, data, options) { vfs.fs.appendFile(at(p), typeof data === "string" ? buffer.Buffer.from(data, encodingOf(options) ?? "utf8") : data); },
    statSync(p, options) { try { return statOf(vfs.fs.stat(at(p))); } catch (error) { if (options?.throwIfNoEntry === false && error.code === "ENOENT") return undefined; throw error; } },
    lstatSync(p, options) { try { return statOf(vfs.fs.lstat(at(p))); } catch (error) { if (options?.throwIfNoEntry === false && error.code === "ENOENT") return undefined; throw error; } },
    readdirSync(p, options) {
      const names = vfs.fs.readdir(at(p));
      if (options?.withFileTypes) return vfs.fs.readdir(at(p), { withFileTypes: true }).map((d) => Object.assign(Object.create({ isFile() { return d.isFile(); }, isDirectory() { return d.isDirectory(); }, isSymbolicLink() { return d.isSymbolicLink(); } }), { name: d.name, parentPath: at(p), path: at(p) }));
      return encodingOf(options) === "buffer" ? names.map((n) => buffer.Buffer.from(n)) : names;
    },
    mkdirSync: (p, options) => vfs.fs.mkdir(at(p), { recursive: Boolean(typeof options === "object" ? options?.recursive : false) }),
    rmSync: (p, options) => vfs.fs.rm(at(p), { recursive: Boolean(options?.recursive), force: Boolean(options?.force) }),
    rmdirSync: (p, options) => (options?.recursive ? vfs.fs.rm(at(p), { recursive: true }) : vfs.fs.rmdir(at(p))),
    unlinkSync: (p) => vfs.fs.unlink(at(p)),
    renameSync: (a, b) => vfs.fs.rename(at(a), at(b)),
    copyFileSync: (a, b) => vfs.fs.copyFile(at(a), at(b)),
    realpathSync: Object.assign((p) => vfs.fs.realpath(at(p)), { native: (p) => vfs.fs.realpath(at(p)) }),
    readlinkSync: (p) => vfs.fs.readlink(at(p)),
    symlinkSync: (target, p) => vfs.fs.symlink(target, at(p)),
    linkSync: (a, b) => vfs.fs.link(at(a), at(b)),
    chmodSync: (p, mode) => vfs.fs.chmod(at(p), typeof mode === "string" ? parseInt(mode, 8) : mode),
    utimesSync: (p, a, m) => vfs.fs.utimes(at(p), a, m),
    truncateSync: (p, length) => vfs.fs.truncate(at(p), length),
    accessSync(p) { if (!vfs.fs.exists(at(p))) vfs.fs.stat(at(p)); },
    mkdtempSync(prefix) { const path = `${prefix}${Math.random().toString(36).slice(2, 8)}`; vfs.fs.mkdir(at(path)); return path; },
  };
  // opendir: a directory's entries read one at a time, as Node's Dir gives them (read, close, async iteration).
  const dirClosed = () => Object.assign(new Error("Directory handle was closed"), { code: "ERR_DIR_CLOSED" });
  class Dir {
    constructor(path, entries) { this.path = path; this._entries = entries; this._closed = false; }
    readSync() { if (this._closed) throw dirClosed(); return this._entries.shift() ?? null; }
    read(cb) { const p = Promise.resolve().then(() => this.readSync()); if (!cb) return p; p.then((d) => cb(null, d), cb); }
    closeSync() { if (this._closed) throw dirClosed(); this._closed = true; }
    close(cb) { const p = Promise.resolve().then(() => this.closeSync()); if (!cb) return p; p.then(() => cb(null), cb); }
    async *entries() { try { for (let d = this.readSync(); d !== null; d = this.readSync()) yield d; } finally { if (!this._closed) this.closeSync(); } }
    [Symbol.asyncIterator]() { return this.entries(); }
  }
  sync.opendirSync = (p) => new Dir(String(p), sync.readdirSync(p, { withFileTypes: true }));
  // Callback and promise forms of every synchronous one: the work is done at once, the answer given after it.
  const callbacks = {}, promises = {};
  for (const [name, fn] of Object.entries(sync)) {
    if (!name.endsWith("Sync")) continue;
    const base = name.slice(0, -4);
    callbacks[base] = (...args) => { const cb = typeof args[args.length - 1] === "function" ? args.pop() : null; let result, error = null; try { result = fn(...args); } catch (e) { error = e; } if (base === "exists") { cb?.(result); return; } if (cb) queueMicrotask(() => (error ? cb(error) : cb(null, result))); };
    if (base !== "exists") promises[base] = async (...args) => fn(...args);
  }
  promises.rm = async (p, options) => { try { sync.rmSync(p, options); } catch (error) { if (!(options?.force && error.code === "ENOENT")) throw error; } };
  sync.cpSync = (src, dest, options) => cpSync(vfs, at, src, dest, options);
  callbacks.cp = (src, dest, options, cb) => { if (typeof options === "function") [cb, options] = [options, {}]; try { sync.cpSync(src, dest, options); queueMicrotask(() => cb(null)); } catch (e) { queueMicrotask(() => cb(e)); } };
  promises.cp = async (src, dest, options) => sync.cpSync(src, dest, options);
  const constants = { F_OK: 0, R_OK: 4, W_OK: 2, X_OK: 1, ...O, S_IFMT: 0o170000, S_IFREG: 0o100000, S_IFDIR: 0o40000, S_IFLNK: 0o120000, COPYFILE_EXCL: 1 };
  // File descriptors, streams and watchers (fs-fd.mjs).
  const d = descriptors({ vfs, at, process: processOf, Buffer: buffer.Buffer, statOf, EventEmitter: events, stream, keepAlive });
  return {
    ...sync, ...d.sync, ...callbacks, ...d.callbacks,
    promises: { ...promises, ...d.promises, constants }, constants, Stats, Dir,
    createReadStream: d.createReadStream, createWriteStream: d.createWriteStream, watch: d.watch, watchFile: d.watchFile, unwatchFile: d.unwatchFile, FSWatcher: d.FSWatcher,
  };
}

// ---- readline ----
function readlineModule(EventEmitter) {
  class Interface extends EventEmitter {
    constructor(input, output) {
      super();
      if (input && !input.on) ({ input, output } = input);
      this.input = input; this.output = output; this.closed = false; this.line = "";
      let rest = "";
      this.pending = [];
      const deliver = (line) => { if (this.closed) return; const waiting = this.pending.shift(); if (waiting) waiting(line); else this.emit("line", line); };
      const take = (chunk) => {
        rest += typeof chunk === "string" ? chunk : new TextDecoder().decode(chunk);
        let at;
        while ((at = rest.indexOf("\n")) !== -1) {
          const line = rest.slice(0, at).replace(/\r$/, "");
          rest = rest.slice(at + 1);
          deliver(line);
        }
      };
      input?.on?.("data", take);
      input?.on?.("end", () => { if (rest) { const last = rest; rest = ""; deliver(last); } this.close(); });
    }
    question(query, options, cb) { if (typeof options === "function") cb = options; this.output?.write?.(query); this.pending.push(cb); }
    prompt() { this.output?.write?.(this._prompt ?? "> "); }
    setPrompt(p) { this._prompt = p; }
    getPrompt() { return this._prompt ?? "> "; }
    write(data) { this.output?.write?.(data); }
    // Closing pauses the input, as Node's does, so a process reading stdin through it can end.
    close() { if (this.closed) return; this.closed = true; this.input?.pause?.(); this.emit("close"); }
    pause() { this.input?.pause?.(); return this; }
    resume() { this.input?.resume?.(); return this; }
    async *[Symbol.asyncIterator]() {
      const lines = []; let done = this.closed, wake = null;
      this.on("line", (l) => { lines.push(l); wake?.(); });
      this.on("close", () => { done = true; wake?.(); });
      while (true) { if (lines.length) { yield lines.shift(); continue; } if (done) return; await new Promise((r) => { wake = r; }); wake = null; }
    }
  }
  const createInterface = (input, output) => new Interface(input, output);
  const promises = { createInterface: (...a) => { const i = createInterface(...a); const ask = i.question.bind(i); i.question = (query) => new Promise((r) => ask(query, r)); return i; }, Interface };
  return { createInterface, Interface, promises, clearLine: () => true, clearScreenDown: () => true, cursorTo: () => true, moveCursor: () => true, emitKeypressEvents: () => {} };
}

// ---- vm (one realm: a context is the object a program's names are looked up in first, not a separate global) ----
function vmModule() {
  // A context is the code's global: every name is looked up on it first, then among the engine's own globals (Object,
  // JSON, ...); what the code assigns, and globalThis, are the context itself, as in a new V8 context.
  const sandboxes = new WeakMap();
  const sandboxOf = (context) => {
    if (sandboxes.has(context)) return sandboxes.get(context);
    const self = new Proxy(context, {
      has: () => true,
      get: (target, key) => (key === Symbol.unscopables ? undefined : key in target ? target[key] : key === "globalThis" ? self : globalThis[key]),
      set: (target, key, value) => { target[key] = value; return true; },
    });
    sandboxes.set(context, self);
    return self;
  };
  const run = (code, context, filename) => {
    const scope = context === undefined || context === null || context === globalThis ? globalThis : sandboxOf(context);
    return new Function("__context", `with (__context) { return eval(${JSON.stringify(String(code))}); }${filename ? `\n//# sourceURL=${filename}` : ""}`).call(scope, scope);
  };
  class Script {
    constructor(code, options = {}) { this.code = code; this.filename = typeof options === "string" ? options : options.filename; }
    runInThisContext() { return (0, eval)(this.code); }
    runInNewContext(context = {}) { return run(this.code, context, this.filename); }
    runInContext(context) { return run(this.code, context, this.filename); }
  }
  return { Script, createContext: (o = {}) => o, isContext: (o) => typeof o === "object" && o !== null, runInThisContext: (code) => (0, eval)(code), runInNewContext: (code, context = {}) => run(code, context), runInContext: (code, context) => run(code, context), compileFunction: (code, params = []) => new Function(...params, code) };
}

// ---- async_hooks (a store held across synchronous calls and the awaits of run's own promise; no resource hooks) ----
function asyncHooksModule() {
  // Each storage's store is in the async context (async-context.mjs): set by run, carried to what is scheduled inside it.
  const inside = (frame, fn, self, args) => { const before = enterContext(frame); try { return fn.apply(self, args); } finally { leaveContext(before); } };
  const without = (storage) => { const next = new Map(currentContext()); next.delete(storage); return next; };
  class AsyncLocalStorage {
    getStore() { return currentContext().get(this); }
    run(store, fn, ...args) {
      const frame = new Map(currentContext()).set(this, store);
      const before = enterContext(frame);
      let result;
      try { result = fn(...args); } catch (error) { leaveContext(before); throw error; }
      // An async callback's awaits resume where the engine resumes them, unseen: its frame stays current until it settles.
      if (result && typeof result.then === "function") whenSettled(result, () => { if (currentContext() === frame) leaveContext(before); });
      else leaveContext(before);
      return result;
    }
    enterWith(store) { enterContext(new Map(currentContext()).set(this, store)); }
    exit(fn, ...args) { return inside(without(this), fn, undefined, args); }
    disable() { enterContext(without(this)); }
    static bind(fn) { return bindContext(fn); }
    static snapshot() { const frame = currentContext(); return (fn, ...args) => inside(frame, fn, undefined, args); }
  }
  class AsyncResource {
    #frame = currentContext();
    constructor(type) { this.type = type; }
    runInAsyncScope(fn, self, ...args) { return inside(this.#frame, fn, self, args); }
    emitDestroy() { return this; }
    bind(fn, self) { const resource = this; return function (...args) { return resource.runInAsyncScope(fn, self ?? this, ...args); }; }
    static bind(fn, type, self) { return new AsyncResource(type ?? "bound-anonymous-fn").bind(fn, self); }
  }
  // No async resources are tracked here: the resource of every execution is one object (executionAsyncResource), so a
  // package that keeps its context on it (Nuxt's unctx) keeps it for the run.
  const resource = {};
  return { AsyncLocalStorage, AsyncResource, executionAsyncId: () => 1, triggerAsyncId: () => 0, executionAsyncResource: () => resource, asyncWrapProviders: Object.freeze({}), createHook: () => ({ enable() { return this; }, disable() { return this; } }) };
}

/** The core modules this runtime provides, by name (without `node:`). */
export const PROVIDED = Object.freeze(["assert", "assert/strict", "async_hooks", "buffer", "child_process", "console", "constants", "crypto", "diagnostics_channel", "dns", "dns/promises", "events", "fs", "fs/promises", "http", "http2", "https", "inspector", "module", "net", "os", "path", "path/posix", "perf_hooks", "process", "querystring", "readline", "readline/promises", "stream", "stream/promises", "stream/web", "string_decoder", "timers", "timers/promises", "tls", "tty", "url", "util", "util/types", "v8", "vm", "worker_threads", "zlib"]);

/** Makes the provided core modules for one process: name -> exports, built when first required. */
export function coreModules(context) {
  const made = new Map();
  const get = (name) => {
    if (made.has(name)) return made.get(name);
    let value;
    switch (name) {
      case "path": case "path/posix": value = pathModule(); break;
      case "events": value = eventsModule(); break;
      case "stream": value = streamModule(get("events")); break;
      case "stream/promises": value = get("stream").promises; break;
      // The engine's own WHATWG streams, as Node's stream/web are the same classes as its globals.
      case "stream/web": value = Object.fromEntries(["ReadableStream", "ReadableStreamDefaultReader", "ReadableStreamBYOBReader", "ReadableStreamBYOBRequest", "ReadableByteStreamController", "ReadableStreamDefaultController", "TransformStream", "TransformStreamDefaultController", "WritableStream", "WritableStreamDefaultWriter", "WritableStreamDefaultController", "ByteLengthQueuingStrategy", "CountQueuingStrategy", "TextEncoderStream", "TextDecoderStream", "CompressionStream", "DecompressionStream"].map((n) => [n, globalThis[n]])); break;
      case "readline": value = readlineModule(get("events")); break;
      case "readline/promises": value = get("readline").promises; break;
      case "vm": value = vmModule(); break;
      case "async_hooks": value = asyncHooksModule(); break;
      case "child_process": value = childProcessModule({ EventEmitter: get("events"), stream: get("stream"), spawnChild: context.spawnChild ?? (() => { throw Object.assign(new Error("this process cannot start others"), { code: "ERR_NOT_PROVIDED" }); }), cwd: context.cwd, env: context.process?.env ?? {}, keepAlive: context.keepAlive ?? (() => () => {}), parent: () => context.process }); break;
      case "net": value = netModule({ EventEmitter: get("events"), stream: get("stream"), Buffer: get("buffer").Buffer, transport: context.transport ?? null, keepAlive: context.keepAlive ?? (() => () => {}), nextTick: (fn) => (context.process?.nextTick ?? queueMicrotask)(fn) }); break;
      case "http": value = httpModule({ EventEmitter: get("events"), stream: get("stream"), Buffer: get("buffer").Buffer, net: get("net"), nextTick: (fn) => (context.process?.nextTick ?? queueMicrotask)(fn), setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms) }); break;
      case "https": value = httpsModule({ http: get("http") }); break;
      case "tls": value = tlsModule({ net: get("net"), EventEmitter: get("events") }); break;
      case "perf_hooks": value = perfHooksModule({ EventEmitter: get("events") }); break;
      case "querystring": value = querystringModule(); break;
      case "dns": value = dnsModule({ nextTick: (fn) => (context.process?.nextTick ?? queueMicrotask)(fn) }); break;
      case "dns/promises": value = get("dns").promises; break;
      case "inspector": value = inspectorModule(); break;
      case "worker_threads": value = workerThreadsModule({ EventEmitter: get("events"), spawnChild: context.spawnChild ?? null, keepAlive: context.keepAlive ?? (() => () => {}), process: context.process, cwd: context.cwd, worker: context.worker ?? null, toPath: (f) => (f instanceof URL || String(f).startsWith("file:") ? decodeURIComponent(new URL(String(f)).pathname) : normalize(String(f), context.cwd())) }); break;
      case "v8": value = v8Module(); break;
      case "diagnostics_channel": value = diagnosticsChannelModule(); break;
      case "http2": value = http2Module({ EventEmitter: get("events") }); break;
      case "zlib": value = zlibModule({ Buffer: get("buffer").Buffer, Transform: get("stream").Transform }); break;
      case "buffer": value = bufferModule(); break;
      case "util": value = utilModule(); break;
      case "util/types": value = get("util").types; break;
      case "assert": case "assert/strict": value = assertModule(get("util")); break;
      case "os": value = osModule(); break;
      case "tty": value = ttyModule(); break;
      case "url": value = urlModule(); break;
      case "string_decoder": value = stringDecoderModule(get("buffer")); break;
      case "crypto": value = cryptoModule(get("buffer")); break;
      case "fs": value = fsModule({ ...context, buffer: get("buffer"), events: get("events"), stream: get("stream") }); break;
      case "fs/promises": value = get("fs").promises; break;
      case "process": value = context.process; break;
      case "console": value = context.console; break;
      case "timers": value = { setTimeout, clearTimeout, setInterval, clearInterval, setImmediate: context.setImmediate, clearImmediate: context.clearImmediate }; break;
      case "timers/promises": value = { setTimeout: (ms, v) => new Promise((r) => setTimeout(() => r(v), ms)), setImmediate: (v) => new Promise((r) => context.setImmediate(() => r(v))) }; break;
      case "module": value = context.moduleModule; break;
      // Deprecated in Node but still required (watchpack under Next.js): os errno and signals, fs and crypto constants.
      case "constants": value = Object.freeze({ ...get("os").constants.errno, ...get("os").constants.signals, ...get("fs").constants, ...(get("crypto").constants ?? {}) }); break;
      default: throw Object.assign(new Error(`Cannot find module 'node:${name}'`), { code: "ERR_UNKNOWN_BUILTIN_MODULE" });
    }
    made.set(name, value);
    return value;
  };
  return get;
}
