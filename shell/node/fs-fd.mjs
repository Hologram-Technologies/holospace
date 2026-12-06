// node:fs's file descriptors, streams and watchers for the in-tab runtime (builtins.mjs's fsModule takes them): open,
// close, read, write, fstat and the rest by number, over the process's tree; 0, 1 and 2 are its stdin, stdout and
// stderr, as Node's are (a read of 0 waits for what the process is given; a synchronous one cannot wait and is
// refused, EAGAIN, as Node's is on a non-blocking pipe). createReadStream and createWriteStream; watch gives an
// FSWatcher and watchFile polls by the tree's own change events. Held to Node by test/node.test.mjs.
const FLAG = {
  r: { read: true }, rs: { read: true }, sr: { read: true }, "r+": { read: true, write: true }, "rs+": { read: true, write: true }, "sr+": { read: true, write: true },
  w: { write: true, create: true, truncate: true }, wx: { write: true, create: true, truncate: true, excl: true }, xw: { write: true, create: true, truncate: true, excl: true },
  "w+": { read: true, write: true, create: true, truncate: true }, "wx+": { read: true, write: true, create: true, truncate: true, excl: true }, "xw+": { read: true, write: true, create: true, truncate: true, excl: true },
  a: { write: true, create: true, append: true }, ax: { write: true, create: true, append: true, excl: true }, xa: { write: true, create: true, append: true, excl: true }, as: { write: true, create: true, append: true }, sa: { write: true, create: true, append: true },
  "a+": { read: true, write: true, create: true, append: true }, "ax+": { read: true, write: true, create: true, append: true, excl: true }, "xa+": { read: true, write: true, create: true, append: true, excl: true }, "as+": { read: true, write: true, create: true, append: true }, "sa+": { read: true, write: true, create: true, append: true },
};
export const O = Object.freeze({ O_RDONLY: 0, O_WRONLY: 1, O_RDWR: 2, O_CREAT: 64, O_EXCL: 128, O_NOCTTY: 256, O_TRUNC: 512, O_APPEND: 1024, O_DIRECTORY: 65536, O_NOFOLLOW: 131072, O_SYNC: 1052672, O_DSYNC: 4096, O_NONBLOCK: 2048 });
const flagsOf = (flags) => {
  if (flags === undefined || flags === null) return FLAG.r;
  if (typeof flags === "number") {
    const access = flags & 3;
    return { read: access === 0 || access === 2, write: access === 1 || access === 2, create: Boolean(flags & O.O_CREAT), excl: Boolean(flags & O.O_EXCL), truncate: Boolean(flags & O.O_TRUNC), append: Boolean(flags & O.O_APPEND) };
  }
  const f = FLAG[flags];
  if (!f) throw Object.assign(new TypeError(`The value "${flags}" is invalid for option "flags"`), { code: "ERR_INVALID_ARG_VALUE" });
  return f;
};

/**
 * The descriptor layer over `vfs` for one process: `at(path)` makes a path absolute, `process` is the process (its
 * stdout, stderr and stdin), `Buffer` its Buffer, `statOf` makes a Stats. Gives the sync, callback and promise forms
 * and the streams and watchers, to be merged into the fs module.
 */
export function descriptors({ vfs, at, process, Buffer, statOf, EventEmitter, stream, keepAlive = () => () => {} }) {
  const open = new Map(); // fd -> { path, flags, position }
  let next = 3;
  const badf = (fd, syscall) => Object.assign(new Error(`EBADF: bad file descriptor, ${syscall}`), { code: "EBADF", errno: -9, syscall });
  const fileOf = (fd, syscall) => { const f = open.get(fd); if (!f) throw badf(fd, syscall); return f; };
  const bytesOf = (data, encoding) => (typeof data === "string" ? Buffer.from(data, encoding ?? "utf8") : data instanceof Uint8Array ? data : new Uint8Array(data.buffer ?? data, data.byteOffset ?? 0, data.byteLength));

  function openSync(path, flags = "r", mode) {
    const full = at(path);
    const f = flagsOf(flags);
    let exists = vfs.fs.exists(full);
    if (exists && f.create && f.excl) throw Object.assign(new Error(`EEXIST: file already exists, open '${path}'`), { code: "EEXIST", errno: -17, syscall: "open", path: String(path) });
    if (!exists && !f.create) vfs.fs.stat(full); // ENOENT, as Node words it
    if (!exists || f.truncate) { if (exists && vfs.fs.stat(full).isDirectory()) throw Object.assign(new Error(`EISDIR: illegal operation on a directory, open '${path}'`), { code: "EISDIR", errno: -21, syscall: "open", path: String(path) }); vfs.fs.writeFile(full, new Uint8Array(0), mode === undefined ? undefined : { mode: typeof mode === "string" ? parseInt(mode, 8) : mode }); exists = true; }
    const fd = next++;
    open.set(fd, { path: full, flags: f, position: 0 });
    return fd;
  }
  function closeSync(fd) { if (fd >= 0 && fd <= 2) return; fileOf(fd, "close"); open.delete(fd); }
  // (fd, buffer, offset, length, position) or (fd, buffer, { offset, length, position })
  const readArgs = (buffer, offset, length, position) => {
    if (offset !== null && typeof offset === "object") ({ offset = 0, length = buffer.byteLength - offset, position = null } = offset);
    offset ??= 0; length ??= buffer.byteLength - offset;
    return [offset, length, typeof position === "bigint" ? Number(position) : position ?? null];
  };
  function readSync(fd, buffer, offset, length, position) {
    if (fd === 0) throw Object.assign(new Error("EAGAIN: resource temporarily unavailable, read"), { code: "EAGAIN", errno: -11, syscall: "read" });
    [offset, length, position] = readArgs(buffer, offset, length, position);
    const f = fileOf(fd, "read");
    if (!f.flags.read) throw badf(fd, "read");
    // The bytes as held (no copy of the whole file for each part read).
    const bytes = vfs.fs.view(f.path);
    const from = position === null || position < 0 ? f.position : position;
    const n = Math.max(0, Math.min(length, bytes.length - from));
    buffer.set(bytes.subarray(from, from + n), offset);
    if (position === null || position < 0) f.position += n;
    return n;
  }
  // (fd, buffer, offset?, length?, position?) or (fd, string, position?, encoding?)
  function writeSync(fd, data, a, b, c) {
    let bytes, position;
    if (typeof data === "string") { bytes = Buffer.from(data, typeof b === "string" ? b : "utf8"); position = typeof a === "number" ? a : null; }
    else { const view = bytesOf(data); const offset = typeof a === "number" ? a : a?.offset ?? 0; const length = typeof b === "number" ? b : a?.length ?? view.byteLength - offset; bytes = view.subarray(offset, offset + length); position = typeof c === "number" ? c : a?.position ?? null; }
    if (fd === 1 || fd === 2) { (fd === 1 ? process.stdout : process.stderr).write(Buffer.from(bytes)); return bytes.length; }
    const f = fileOf(fd, "write");
    if (!f.flags.write) throw badf(fd, "write");
    const now = vfs.fs.readFile(f.path);
    const at = f.flags.append ? now.length : position ?? f.position;
    const out = new Uint8Array(Math.max(now.length, at + bytes.length));
    out.set(now); out.set(bytes, at);
    vfs.fs.writeFile(f.path, out);
    if (!f.flags.append && position === null) f.position = at + bytes.length;
    return bytes.length;
  }
  const stdio = (fd) => ({ dev: 0, ino: fd, mode: 0o20620, nlink: 1, uid: 1000, gid: 1000, rdev: 0, size: 0, blksize: 4096, blocks: 0, atimeMs: 0, mtimeMs: 0, ctimeMs: 0, birthtimeMs: 0, isFile: () => false, isDirectory: () => false, isSymbolicLink: () => false, isBlockDevice: () => false, isCharacterDevice: () => true, isFIFO: () => false, isSocket: () => false });
  const fstatSync = (fd) => statOf(fd >= 0 && fd <= 2 ? stdio(fd) : vfs.fs.stat(fileOf(fd, "fstat").path));
  const ftruncateSync = (fd, length = 0) => vfs.fs.truncate(fileOf(fd, "ftruncate").path, length);
  const futimesSync = (fd, a, m) => vfs.fs.utimes(fileOf(fd, "futime").path, a, m);
  const fchmodSync = (fd, mode) => vfs.fs.chmod(fileOf(fd, "fchmod").path, typeof mode === "string" ? parseInt(mode, 8) : mode);
  const noop = (fd) => { if (!(fd >= 0 && fd <= 2)) fileOf(fd, "fsync"); };
  // Vectored: the buffers in order, as one write or as reads that fill each in turn.
  const concat = (buffers) => { const out = new Uint8Array(buffers.reduce((n, b) => n + b.byteLength, 0)); let at = 0; for (const b of buffers) { out.set(bytesOf(b), at); at += b.byteLength; } return out; };
  const writevSync = (fd, buffers, position = null) => { const all = concat(buffers); return writeSync(fd, all, 0, all.length, typeof position === "number" ? position : null); };
  const readvSync = (fd, buffers, position = null) => {
    let total = 0;
    for (const b of buffers) { const n = readSync(fd, b, 0, b.byteLength, typeof position === "number" ? position + total : null); total += n; if (n < b.byteLength) break; }
    return total;
  };
  const sync = { openSync, closeSync, readSync, writeSync, writevSync, readvSync, fstatSync, ftruncateSync, futimesSync, fchmodSync, fsyncSync: noop, fdatasyncSync: noop, fchownSync: noop };

  // A read of stdin (fd 0) waits for what the process is given; at its end, 0 bytes. Its callback is never called
  // during the read itself, even when bytes are already waiting: Node never does, and Go's WebAssembly runtime (esbuild's)
  // parks for the callback after the call returns, so one given early is lost and Go reports a deadlock. Only its own
  // listeners are removed: a program's own "end" listeners on stdin stay.
  const readStdin = (buffer, offset, length, done) => {
    const stdin = process.stdin;
    const cb = (...args) => later(() => done(...args));
    const onEnd = () => { stdin.removeListener("readable", attempt); cb(null, 0, buffer); };
    const attempt = () => {
      const chunk = stdin.read();
      if (chunk === null) {
        if (stdin._readableState.ended) { cb(null, 0, buffer); return; }
        stdin.once("readable", attempt);
        if (!stdin.listeners("end").includes(onEnd)) stdin.once("end", onEnd);
        return;
      }
      const bytes = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
      const n = Math.min(length, bytes.length);
      buffer.set(bytes.subarray(0, n), offset);
      if (n < bytes.length) stdin.unshift(bytes.subarray(n));
      stdin.removeListener("end", onEnd);
      cb(null, n, buffer);
    };
    attempt();
  };
  const later = (fn) => queueMicrotask(fn);
  const callbacks = {
    open(path, flags, mode, cb) { if (typeof flags === "function") [cb, flags, mode] = [flags, "r", undefined]; else if (typeof mode === "function") [cb, mode] = [mode, undefined]; try { const fd = openSync(path, flags, mode); later(() => cb(null, fd)); } catch (e) { later(() => cb(e)); } },
    close(fd, cb = () => {}) { try { closeSync(fd); later(() => cb(null)); } catch (e) { later(() => cb(e)); } },
    read(fd, buffer, offset, length, position, cb) {
      if (typeof offset === "function") [cb, offset] = [offset, undefined];
      else if (typeof length === "function") [cb, length] = [length, undefined];
      else if (typeof position === "function") [cb, position] = [position, undefined];
      if (fd === 0) { const [o, l] = readArgs(buffer, offset, length, position); readStdin(buffer, o, l, cb); return; }
      try { const n = readSync(fd, buffer, offset, length, position); later(() => cb(null, n, buffer)); } catch (e) { later(() => cb(e)); }
    },
    write(fd, data, ...rest) { const cb = typeof rest[rest.length - 1] === "function" ? rest.pop() : () => {}; try { const n = writeSync(fd, data, ...rest); later(() => cb(null, n, data)); } catch (e) { later(() => cb(e)); } },
  };
  callbacks.writev = (fd, buffers, position, cb) => { if (typeof position === "function") [cb, position] = [position, null]; try { const n = writevSync(fd, buffers, position); later(() => cb(null, n, buffers)); } catch (e) { later(() => cb(e)); } };
  callbacks.readv = (fd, buffers, position, cb) => { if (typeof position === "function") [cb, position] = [position, null]; try { const n = readvSync(fd, buffers, position); later(() => cb(null, n, buffers)); } catch (e) { later(() => cb(e)); } };
  for (const name of ["fstat", "ftruncate", "futimes", "fchmod", "fsync", "fdatasync", "fchown"]) callbacks[name] = (...args) => { const cb = typeof args[args.length - 1] === "function" ? args.pop() : () => {}; try { const r = sync[`${name}Sync`](...args); later(() => cb(null, r)); } catch (e) { later(() => cb(e)); } };

  // fs.promises.open: a FileHandle.
  class FileHandle extends EventEmitter {
    constructor(fd) { super(); this.fd = fd; }
    async read(buffer, offset, length, position) { if (buffer === undefined || (buffer !== null && typeof buffer === "object" && !ArrayBuffer.isView(buffer))) { const o = buffer ?? {}; buffer = o.buffer ?? Buffer.alloc(16384); ({ offset, length, position } = o); } return { bytesRead: readSync(this.fd, buffer, offset, length, position), buffer }; }
    async write(data, ...rest) { return { bytesWritten: writeSync(this.fd, data, ...rest), buffer: data }; }
    async writev(buffers, position) { return { bytesWritten: writevSync(this.fd, buffers, position), buffers }; }
    async readv(buffers, position) { return { bytesRead: readvSync(this.fd, buffers, position), buffers }; }
    async readFile(options) { const bytes = Buffer.from(vfs.fs.readFile(fileOf(this.fd, "read").path)); const e = typeof options === "string" ? options : options?.encoding; return e ? bytes.toString(e) : bytes; }
    async writeFile(data, options) { const f = fileOf(this.fd, "write"); vfs.fs.writeFile(f.path, bytesOf(data, typeof options === "string" ? options : options?.encoding)); }
    async appendFile(data, options) { vfs.fs.appendFile(fileOf(this.fd, "write").path, bytesOf(data, typeof options === "string" ? options : options?.encoding)); }
    async stat() { return fstatSync(this.fd); }
    async truncate(length) { ftruncateSync(this.fd, length); }
    async sync() {} async datasync() {}
    async close() { if (open.has(this.fd)) closeSync(this.fd); this.emit("close"); }
    async [Symbol.asyncDispose]() { await this.close(); }
  }
  const promises = { open: async (path, flags, mode) => new FileHandle(openSync(path, flags, mode)), FileHandle };

  // Streams over a file.
  function createReadStream(path, options = {}) {
    if (typeof options === "string") options = { encoding: options };
    const { start = 0, end = Infinity, highWaterMark = 64 * 1024, encoding = null } = options;
    let fd = options.fd ?? null, position = start, failed = null;
    const r = new stream.Readable({ highWaterMark, read() {
      if (failed) return;
      try {
        if (fd === null) { fd = openSync(path, options.flags ?? "r"); r.fd = fd; queueMicrotask(() => { r.emit("open", fd); r.emit("ready"); }); }
        const want = Math.min(highWaterMark, end + 1 - position);
        if (want <= 0) { this.push(null); return; }
        const buffer = Buffer.alloc(want);
        const n = readSync(fd, buffer, 0, want, position);
        position += n;
        r.bytesRead += n;
        this.push(n === 0 ? null : buffer.subarray(0, n));
      } catch (error) { failed = error; this.destroy(error); }
    }, destroy(error, cb) { if (fd !== null && options.autoClose !== false) { try { closeSync(fd); } catch { /* closed */ } } cb(error); } });
    if (encoding) r.setEncoding(encoding);
    Object.assign(r, { path: String(path), bytesRead: 0, pending: true, fd: options.fd ?? null });
    r.close = (cb) => { r.destroy(); if (cb) r.once("close", cb); };
    return r;
  }
  function createWriteStream(path, options = {}) {
    if (typeof options === "string") options = { encoding: options };
    let fd = null;
    const w = new stream.Writable({ write(chunk, encoding, cb) {
      try { fd ??= options.fd ?? openSync(path, options.flags ?? "w", options.mode); const n = writeSync(fd, typeof chunk === "string" ? Buffer.from(chunk, encoding) : chunk); w.bytesWritten += n; cb(); } catch (error) { cb(error); }
    }, final(cb) { try { fd ??= options.fd ?? openSync(path, options.flags ?? "w", options.mode); if (options.autoClose !== false) closeSync(fd); cb(); } catch (error) { cb(error); } } });
    Object.assign(w, { path: String(path), bytesWritten: 0, pending: true });
    w.close = (cb) => { w.end(); if (cb) w.once("finish", cb); };
    w.on("finish", () => queueMicrotask(() => w.emit("close")));
    queueMicrotask(() => { try { fd ??= options.fd ?? openSync(path, options.flags ?? "w", options.mode); w.fd = fd; w.pending = false; w.emit("open", fd); w.emit("ready"); } catch (error) { w.destroy(error); } });
    return w;
  }

  // fs.watch: an FSWatcher (change and rename events, close); watchFile: (current, previous) Stats on each change.
  // Each keeps the process alive while it is open, as in Node, unless it is `persistent: false` or unref'd: a dev
  // server that unrefs its own servers (Nuxt's) stays up by its watcher.
  class FSWatcher extends EventEmitter {
    #handle;
    #held = null;
    constructor(path, options, listener) {
      super();
      if (typeof options === "function") [listener, options] = [options, {}];
      if (typeof options === "string") options = { encoding: options };
      if (listener) this.on("change", listener);
      const full = at(path);
      const name = (n) => (options?.encoding === "buffer" ? Buffer.from(n) : n);
      this.#handle = vfs.fs.watch(full, { recursive: Boolean(options?.recursive) }, (event, filename) => this.emit("change", event, filename === null || filename === undefined ? filename : name(filename)));
      if (options?.persistent !== false) this.#held = keepAlive();
    }
    close() { if (!this.#handle) return; this.#handle.close(); this.#handle = null; this.#held?.(); this.#held = null; queueMicrotask(() => this.emit("close")); }
    ref() { if (this.#handle && !this.#held) this.#held = keepAlive(); return this; }
    unref() { this.#held?.(); this.#held = null; return this; }
  }
  const polled = new Map(); // path -> { handle, listeners, last }
  const missing = () => statOf({ dev: 0, ino: 0, mode: 0, nlink: 0, uid: 0, gid: 0, rdev: 0, size: 0, blksize: 0, blocks: 0, atimeMs: 0, mtimeMs: 0, ctimeMs: 0, birthtimeMs: 0, isFile: () => false, isDirectory: () => false, isSymbolicLink: () => false, isBlockDevice: () => false, isCharacterDevice: () => false, isFIFO: () => false, isSocket: () => false });
  const statNow = (full) => { try { return statOf(vfs.fs.stat(full)); } catch { return missing(); } };
  function watchFile(path, options, listener) {
    if (typeof options === "function") [listener, options] = [options, {}];
    const full = at(path);
    let entry = polled.get(full);
    if (!entry) {
      const parent = full.slice(0, full.lastIndexOf("/")) || "/";
      entry = { listeners: new Set(), last: statNow(full), handle: null, held: null };
      const check = () => { const now = statNow(full); if (now.mtimeMs !== entry.last.mtimeMs || now.size !== entry.last.size || now.ino !== entry.last.ino) { const before = entry.last; entry.last = now; for (const l of entry.listeners) l(now, before); } };
      try { entry.handle = vfs.fs.watch(vfs.fs.exists(full) ? full : parent, { recursive: false }, check); } catch { entry.handle = { close() {} }; }
      polled.set(full, entry);
    }
    entry.listeners.add(listener);
    // Polling a file keeps the process alive, as in Node, unless `persistent: false` or unref'd.
    if (options?.persistent !== false) entry.held ??= keepAlive();
    const watcher = new EventEmitter();
    watcher.ref = () => { if (polled.get(full) === entry) entry.held ??= keepAlive(); return watcher; };
    watcher.unref = () => { entry.held?.(); entry.held = null; return watcher; };
    return watcher;
  }
  function unwatchFile(path, listener) {
    const full = at(path);
    const entry = polled.get(full);
    if (!entry) return;
    if (listener) entry.listeners.delete(listener); else entry.listeners.clear();
    if (entry.listeners.size === 0) { entry.handle.close(); entry.held?.(); entry.held = null; polled.delete(full); }
  }
  const watch = (path, options, listener) => new FSWatcher(path, options, listener);

  return { sync, callbacks, promises, createReadStream, createWriteStream, watch, watchFile, unwatchFile, FSWatcher, FileHandle, constants: O };
}
