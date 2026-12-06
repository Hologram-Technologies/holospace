// node:net for the in-tab runtime: Server and Socket over the container's loopback network (network.mjs), reached
// through `transport` (node-worker.mjs carries it to the page). A server listens on a port of the container; a socket
// connects to one, from this process or another, and carries bytes both ways with Node's events: connect, ready,
// data, end (half-close, allowHalfOpen), finish, close, error. Only the loopback is reached: a connection to any other
// host is refused (EHOSTUNREACH), never sent out. IPC paths (a listen or connect on a path) are not provided.
//
// `transport` is { listen(port, accept) -> Promise<{ id, port }>, unlisten(id), connect(port, handlers) -> handle },
// where `accept(handle)` and `connect`'s `handlers` are { connected?, refused?, data, end, close } and a handle is
// { write(bytes), end(), destroy() }.
const LOOPBACK = new Set(["localhost", "127.0.0.1", "::1", "::", "0.0.0.0", "::ffff:127.0.0.1", "[::1]"]);

const isIPv4 = (s) => /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/.test(String(s));
const isIPv6 = (s) => { s = String(s); if (!/^[0-9a-fA-F:.]+$/.test(s) || !s.includes(":")) return false; try { new URL(`http://[${s}]/`); return true; } catch { return false; } };
const isIP = (s) => (isIPv4(s) ? 4 : isIPv6(s) ? 6 : 0);

export function netModule({ EventEmitter, stream, Buffer, transport, keepAlive, nextTick }) {
  const { Duplex } = stream;
  const notProvided = (what) => Object.assign(new Error(`${what} is not provided here`), { code: "ERR_NOT_PROVIDED" });
  const needTransport = () => { if (!transport) throw notProvided("the network (this process was started without one)"); return transport; };
  const addressOf = (host) => (host === "localhost" || host === undefined || host === null ? "127.0.0.1" : String(host).replace(/^\[|\]$/g, ""));

  class Socket extends Duplex {
    constructor(options = {}) {
      super({ allowHalfOpen: Boolean(options.allowHalfOpen), autoDestroy: false });
      this.connecting = false;
      this.pending = true;
      this.bytesRead = 0;
      this.bytesWritten = 0;
      this._handle = null;
      this._queued = [];
      this._readEnded = false;
      this._writeFinished = false;
      this._closed = false;
      this._release = null;
      this._refd = true;
      this.on("end", () => { this._readEnded = true; this._maybeClose(); });
      this.on("finish", () => { this._writeFinished = true; this._maybeClose(); });
    }
    get readyState() { return this.connecting ? "opening" : this._closed ? "closed" : this._readEnded ? "writeOnly" : this._writeFinished ? "readOnly" : "open"; }
    get remoteFamily() { return this.remoteAddress === undefined ? undefined : this.remoteAddress.includes(":") ? "IPv6" : "IPv4"; }
    address() { return this.localAddress === undefined ? {} : { address: this.localAddress, family: this.localAddress.includes(":") ? "IPv6" : "IPv4", port: this.localPort }; }
    _read() {}
    _write(chunk, encoding, cb) {
      const bytes = typeof chunk === "string" ? Buffer.from(chunk, encoding) : chunk;
      this.bytesWritten += bytes.length;
      if (this._handle) this._handle.write(bytes); else this._queued.push(bytes);
      cb();
    }
    _final(cb) { if (this._handle) this._handle.end(); else this._queued.push(null); cb(); }
    _destroy(error, cb) {
      this._handle?.destroy();
      this._handle = null;
      this._done();
      cb(error);
    }
    _done() { this._closed = true; this.connecting = false; this._release?.(); this._release = null; }
    _maybeClose() {
      if (this._closed || !this._readEnded || !this._writeFinished) return;
      this._done();
      // Both ways ended: the connection is let go of.
      this._handle?.destroy();
      this._handle = null;
      nextTick(() => this.emit("close", false));
    }
    // What the other end sends: bytes, its end, or the connection gone.
    _handlers() {
      return {
        data: (bytes) => { if (this._closed) return; this.bytesRead += bytes.length; this.push(Buffer.from(bytes)); },
        end: () => { if (!this._closed) this.push(null); },
        close: () => { if (this._closed) return; this._handle = null; if (!this._readEnded) this.push(null); if (!this._writeFinished) this.destroy(); },
      };
    }
    _attach(handle, remotePort) {
      this._handle = handle;
      this.connecting = false;
      this.pending = false;
      this.remoteAddress = "127.0.0.1";
      this.remotePort = remotePort;
      this.localAddress = "127.0.0.1";
      if (this._refd) this._release = keepAlive();
      for (const bytes of this._queued) if (bytes === null) handle.end(); else handle.write(bytes);
      this._queued = [];
    }
    connect(...args) {
      const [options, cb] = connectArgs(args);
      if (cb) this.once("connect", cb);
      if (options.path !== undefined) { nextTick(() => this.destroy(notProvided("a connection to an IPC path"))); return this; }
      const host = options.host ?? "localhost", port = Number(options.port);
      if (!Number.isInteger(port) || port < 0 || port > 65535) throw Object.assign(new RangeError(`Port should be >= 0 and < 65536. Received ${options.port}.`), { code: "ERR_SOCKET_BAD_PORT" });
      this.connecting = true;
      this.remoteAddress = addressOf(host);
      this.remotePort = port;
      if (!LOOPBACK.has(String(host))) {
        // Egress: only the container's own loopback is reached from here.
        nextTick(() => this.destroy(Object.assign(new Error(`connect EHOSTUNREACH ${host}:${port}: only this container's own ports are reached here`), { code: "EHOSTUNREACH", errno: -113, syscall: "connect", address: String(host), port })));
        return this;
      }
      const handlers = this._handlers();
      const handle = needTransport().connect(port, {
        ...handlers,
        connected: () => {
          if (this._closed) return;
          this.connecting = false;
          this.pending = false;
          this.localAddress = "127.0.0.1";
          this.localPort = 50000 + (port % 10000);
          this.emit("connect");
          this.emit("ready");
        },
        refused: (code = "ECONNREFUSED") => {
          if (this._closed) return;
          this.destroy(Object.assign(new Error(`connect ${code} ${this.remoteAddress}:${port}`), { code, errno: -111, syscall: "connect", address: this.remoteAddress, port }));
        },
      });
      this._attach(handle, port);
      this.connecting = true;
      this.pending = true;
      return this;
    }
    setEncoding(encoding) { return super.setEncoding(encoding); }
    setTimeout(ms, cb) { if (cb) this.once("timeout", cb); return this; }
    setNoDelay() { return this; }
    setKeepAlive() { return this; }
    ref() { if (!this._refd) { this._refd = true; if (!this._closed && (this._handle || this.connecting)) this._release = keepAlive(); } return this; }
    unref() { this._refd = false; this._release?.(); this._release = null; return this; }
    resetAndDestroy() { return this.destroy(); }
  }

  class Server extends EventEmitter {
    constructor(options = {}, listener) {
      super();
      if (typeof options === "function") [listener, options] = [options, {}];
      if (listener) this.on("connection", listener);
      this.allowHalfOpen = Boolean(options?.allowHalfOpen);
      this._listening = false;
      this._closing = false;
      this._id = null;
      this._port = null;
      this._host = undefined;
      this._connections = new Set();
      this._release = null;
      this._refd = true;
      this.maxConnections = undefined;
    }
    get listening() { return this._listening; }
    listen(...args) {
      const cb = typeof args[args.length - 1] === "function" ? args.pop() : null;
      let options;
      if (args[0] !== null && typeof args[0] === "object") options = args[0];
      else if (typeof args[0] === "string" && !/^\d+$/.test(args[0])) options = { path: args[0] };
      else options = { port: args[0], host: typeof args[1] === "string" ? args[1] : undefined };
      if (cb) this.once("listening", cb);
      if (this._listening) throw Object.assign(new Error("Listen method has been called more than once without closing."), { code: "ERR_SERVER_ALREADY_LISTEN" });
      if (options.path !== undefined) { nextTick(() => this.emit("error", notProvided("a server on an IPC path"))); return this; }
      const port = options.port === undefined || options.port === null ? 0 : Number(options.port);
      if (!Number.isInteger(port) || port < 0 || port > 65535) throw Object.assign(new RangeError(`options.port should be >= 0 and < 65536. Received ${options.port}.`), { code: "ERR_SOCKET_BAD_PORT" });
      this._host = options.host;
      if (this._refd) this._release = keepAlive();
      const release = () => { this._release?.(); this._release = null; };
      // The bind is asked of the page and answered later; in Node it is done at once. So the bind itself keeps the
      // process alive until it is answered, even for a server unref'd first (get-port-please, under Nuxt, unrefs its
      // probe, then listens, then closes): otherwise the process ended while the answer was on its way.
      const binding = keepAlive();
      needTransport().listen(port, (handle, remotePort) => this._accept(handle, remotePort)).finally(binding).then(({ id, port: given }) => {
        this._id = id;
        this._port = given;
        this._listening = true;
        this.emit("listening");
      }, (error) => { release(); this.emit("error", Object.assign(error, { syscall: "listen", address: "::", port })); });
      return this;
    }
    _accept(handle, remotePort) {
      if (!this._listening) { handle.destroy(); return null; }
      const socket = new Socket({ allowHalfOpen: this.allowHalfOpen });
      socket.server = this;
      socket._attach(handle, remotePort ?? 50000);
      socket.localPort = this._port;
      this._connections.add(socket);
      socket.once("close", () => { this._connections.delete(socket); this._maybeClosed(); });
      this.emit("connection", socket);
      return socket._handlers();
    }
    address() {
      if (!this._listening) return null;
      const h = this._host;
      if (h === undefined || h === null || h === "::" || h === "") return { address: "::", family: "IPv6", port: this._port };
      const address = addressOf(h);
      return { address, family: address.includes(":") ? "IPv6" : "IPv4", port: this._port };
    }
    close(cb) {
      if (!this._listening) {
        if (cb) nextTick(() => cb(Object.assign(new Error("Server is not running."), { code: "ERR_SERVER_NOT_RUNNING" })));
        return this;
      }
      if (cb) this.once("close", cb);
      transport.unlisten(this._id);
      this._listening = false;
      this._release?.();
      this._release = null;
      this._closing = true;
      this._maybeClosed();
      return this;
    }
    _maybeClosed() { if (this._closing && this._connections.size === 0) { this._closing = false; nextTick(() => this.emit("close")); } }
    getConnections(cb) { const n = this._connections.size; nextTick(() => cb(null, n)); return this; }
    ref() { if (!this._refd) { this._refd = true; if (this._listening) this._release = keepAlive(); } return this; }
    unref() { this._refd = false; this._release?.(); this._release = null; return this; }
    [Symbol.asyncDispose]() { return new Promise((resolve) => (this._listening ? this.close(() => resolve()) : resolve())); }
  }

  const createServer = (options, listener) => new Server(options, listener);
  const connect = (...args) => {
    const [options] = connectArgs(args);
    const socket = new Socket(options);
    if (options.timeout) socket.setTimeout(options.timeout);
    return socket.connect(...args);
  };
  return {
    Socket, Stream: Socket, Server, createServer, connect, createConnection: connect, isIP, isIPv4, isIPv6,
    getDefaultAutoSelectFamily: () => true, setDefaultAutoSelectFamily() {}, getDefaultAutoSelectFamilyAttemptTimeout: () => 250, setDefaultAutoSelectFamilyAttemptTimeout() {},
  };
}

/** connect's arguments as Node takes them: (options, cb), (port, host?, cb?), or (path, cb?). */
function connectArgs(args) {
  const cb = typeof args[args.length - 1] === "function" ? args[args.length - 1] : null;
  const first = args[0];
  if (first !== null && typeof first === "object") return [first, cb];
  if (typeof first === "string" && !/^\d+$/.test(first)) return [{ path: first }, cb];
  return [{ port: first, host: typeof args[1] === "string" ? args[1] : undefined }, cb];
}

export { isIP, isIPv4, isIPv6 };
