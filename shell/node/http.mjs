// node:http for the in-tab runtime: a server and a client speaking HTTP/1.1 over node:net (node/net.mjs), so a server
// here is reached by a client here, in another process, or from the page, all over the container's loopback network.
// The bytes on the wire are Node's: the same status line and header order (the program's headers, then Date,
// Connection, Keep-Alive, then Content-Length or chunked framing), keep-alive and pipelined requests answered in
// order, HEAD, 204 and 304 without bodies, and upgrades handed to 'upgrade' (as `ws` takes them). The client sends
// one request per connection and closes it when the answer has come (no pooled sockets); only the loopback is
// reached (node/net.mjs). https is not provided.
import { headBytes, httpParser } from "./http-wire.mjs";

export const STATUS_CODES = Object.freeze({
  100: "Continue", 101: "Switching Protocols", 102: "Processing", 103: "Early Hints", 200: "OK", 201: "Created", 202: "Accepted",
  203: "Non-Authoritative Information", 204: "No Content", 205: "Reset Content", 206: "Partial Content", 207: "Multi-Status",
  208: "Already Reported", 226: "IM Used", 300: "Multiple Choices", 301: "Moved Permanently", 302: "Found", 303: "See Other",
  304: "Not Modified", 305: "Use Proxy", 307: "Temporary Redirect", 308: "Permanent Redirect", 400: "Bad Request", 401: "Unauthorized",
  402: "Payment Required", 403: "Forbidden", 404: "Not Found", 405: "Method Not Allowed", 406: "Not Acceptable",
  407: "Proxy Authentication Required", 408: "Request Timeout", 409: "Conflict", 410: "Gone", 411: "Length Required",
  412: "Precondition Failed", 413: "Payload Too Large", 414: "URI Too Long", 415: "Unsupported Media Type", 416: "Range Not Satisfiable",
  417: "Expectation Failed", 418: "I'm a Teapot", 421: "Misdirected Request", 422: "Unprocessable Entity", 423: "Locked",
  424: "Failed Dependency", 425: "Too Early", 426: "Upgrade Required", 428: "Precondition Required", 429: "Too Many Requests",
  431: "Request Header Fields Too Large", 451: "Unavailable For Legal Reasons", 500: "Internal Server Error", 501: "Not Implemented",
  502: "Bad Gateway", 503: "Service Unavailable", 504: "Gateway Timeout", 505: "HTTP Version Not Supported", 506: "Variant Also Negotiates",
  507: "Insufficient Storage", 508: "Loop Detected", 509: "Bandwidth Limit Exceeded", 510: "Not Extended", 511: "Network Authentication Required",
});
export const METHODS = Object.freeze(["ACL", "BIND", "CHECKOUT", "CONNECT", "COPY", "DELETE", "GET", "HEAD", "LINK", "LOCK", "M-SEARCH", "MERGE", "MKACTIVITY", "MKCALENDAR", "MKCOL", "MOVE", "NOTIFY", "OPTIONS", "PATCH", "POST", "PROPFIND", "PROPPATCH", "PURGE", "PUT", "QUERY", "REBIND", "REPORT", "SEARCH", "SOURCE", "SUBSCRIBE", "TRACE", "UNBIND", "UNLINK", "UNLOCK", "UNSUBSCRIBE"]);
// Requests that carry no body unless asked: their bodies are not framed by default, as Node's are not.
const BODILESS = new Set(["GET", "HEAD", "DELETE", "OPTIONS", "TRACE", "CONNECT"]);
// Headers Node keeps only the first of; set-cookie is a list; every other repeat is joined with ", ".
const FIRST_ONLY = new Set(["age", "authorization", "content-length", "content-type", "etag", "expires", "from", "host", "if-modified-since", "if-unmodified-since", "last-modified", "location", "max-forwards", "proxy-authorization", "referer", "retry-after", "server", "user-agent"]);

export function httpModule({ EventEmitter, stream, Buffer, net, nextTick, setTimeout: later }) {
  const { Readable, Stream } = stream;
  const failure = (code, message, Kind = Error) => Object.assign(new Kind(message), { code });
  const bytesOf = (chunk, encoding) => (typeof chunk === "string" ? Buffer.from(chunk, encoding) : chunk instanceof Uint8Array ? chunk : Buffer.from(chunk));
  const validName = (name) => { if (typeof name !== "string" || !/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(name)) throw failure("ERR_INVALID_HTTP_TOKEN", `Header name must be a valid HTTP token ["${name}"]`, TypeError); };
  const validValue = (name, value) => {
    if (value === undefined) throw failure("ERR_HTTP_INVALID_HEADER_VALUE", `Invalid value "undefined" for header "${name}"`, TypeError);
    if (/[^\t\x20-\x7e\x80-\xff]/.test(String(value))) throw failure("ERR_INVALID_CHAR", `Invalid character in header content ["${name}"]`, TypeError);
  };

  class IncomingMessage extends Readable {
    constructor(socket) {
      super();
      this.socket = socket;
      this.connection = socket;
      this.headers = {};
      this.headersDistinct = {};
      this.rawHeaders = [];
      this.trailers = {};
      this.rawTrailers = [];
      this.complete = false;
      this.aborted = false;
      this.method = null;
      this.url = "";
      this.statusCode = null;
      this.statusMessage = null;
      this.upgrade = false;
    }
    _read() {}
    _take(message) {
      this.httpVersionMajor = message.versionMajor;
      this.httpVersionMinor = message.versionMinor;
      this.httpVersion = `${message.versionMajor}.${message.versionMinor}`;
      this.rawHeaders = message.rawHeaders;
      for (let i = 0; i < message.rawHeaders.length; i += 2) {
        const name = message.rawHeaders[i].toLowerCase(), value = message.rawHeaders[i + 1];
        (this.headersDistinct[name] ??= []).push(value);
        if (name === "set-cookie") (this.headers[name] ??= []).push(value);
        else if (!(name in this.headers)) this.headers[name] = value;
        else if (!FIRST_ONLY.has(name)) this.headers[name] += name === "cookie" ? `; ${value}` : `, ${value}`;
      }
    }
    setTimeout(_ms, cb) { if (cb) this.once("timeout", cb); return this; }
  }

  // What a server response and a client request share: headers set before they are sent, a body written after them,
  // framed by Content-Length (known at end()) or chunked, or not at all (a request that carries none by default).
  class OutgoingMessage extends Stream {
    constructor() {
      super();
      this._headers = new Map(); // lower name -> [name, value]
      this._header = null; // the head, once made
      this._headSent = false;
      this._chunked = false;
      this._hasBody = true;
      this._contentLength = undefined;
      this.useChunkedEncodingByDefault = true;
      this.sendDate = false;
      this.finished = false;
      this.writableEnded = false;
      this.writableFinished = false;
      this.writable = true;
      this.destroyed = false;
      this.chunkedEncoding = false;
      this.shouldKeepAlive = true;
    }
    get headersSent() { return this._header !== null; }
    get writableLength() { return 0; }
    get writableHighWaterMark() { return 16384; }
    get writableCorked() { return 0; }
    get writableObjectMode() { return false; }
    get writableNeedDrain() { return false; }
    setHeader(name, value) {
      if (this._header) throw failure("ERR_HTTP_HEADERS_SENT", "Cannot set headers after they are sent to the client");
      validName(name); validValue(name, value);
      this._headers.set(name.toLowerCase(), [name, value]);
      return this;
    }
    appendHeader(name, value) {
      const had = this._headers.get(String(name).toLowerCase());
      return this.setHeader(had ? had[0] : name, had ? [].concat(had[1], value) : value);
    }
    setHeaders(headers) { for (const [name, value] of headers instanceof Map || headers?.entries ? headers.entries() : Object.entries(headers)) this.setHeader(name, value); return this; }
    getHeader(name) { return this._headers.get(String(name).toLowerCase())?.[1]; }
    getHeaders() { const out = Object.create(null); for (const [lower, [, value]] of this._headers) out[lower] = value; return out; }
    getHeaderNames() { return [...this._headers.keys()]; }
    getRawHeaderNames() { return [...this._headers.values()].map(([name]) => name); }
    hasHeader(name) { return this._headers.has(String(name).toLowerCase()); }
    removeHeader(name) {
      if (this._header) throw failure("ERR_HTTP_HEADERS_SENT", "Cannot remove headers after they are sent to the client");
      this._headers.delete(String(name).toLowerCase());
    }
    flushHeaders() { if (!this._header) this._makeHead(); this._sendHead(); }
    // The head, as Node's _storeHeader makes it.
    _makeHead() {
      const first = this._firstLine();
      const lines = [];
      let date = false, connection = false, length = false, te = false;
      for (const [lower, [name, value]] of this._headers) {
        for (const v of Array.isArray(value) ? value : [value]) lines.push([name, String(v)]);
        if (lower === "date") date = true;
        else if (lower === "connection") { connection = true; if (/close/i.test(String(value))) this.shouldKeepAlive = false; }
        else if (lower === "content-length") length = true;
        else if (lower === "transfer-encoding") { te = true; if (/chunked/i.test(String(value))) this._chunked = true; }
      }
      if (!date && this.sendDate) lines.push(["Date", new Date().toUTCString()]);
      if (!connection) {
        // Kept alive only where the end of the body can be told: a length, chunks, or a client's agent.
        if (this.shouldKeepAlive && (length || this.useChunkedEncodingByDefault || this.agent)) { lines.push(["Connection", "keep-alive"]); if (this._keepAliveHeader) lines.push(["Keep-Alive", this._keepAliveHeader]); }
        else { this.shouldKeepAlive = false; lines.push(["Connection", "close"]); }
      }
      if (!length && !te) {
        if (!this._hasBody) this._chunked = false;
        else if (!this.useChunkedEncodingByDefault) { /* not framed */ }
        else if (typeof this._contentLength === "number") lines.push(["Content-Length", String(this._contentLength)]);
        else { lines.push(["Transfer-Encoding", "chunked"]); this._chunked = true; }
      }
      this.chunkedEncoding = this._chunked;
      this._header = headBytes(first, lines);
    }
    _sendHead() { if (!this._headSent) { this._headSent = true; this._out(this._header); } }
    _body(bytes) {
      if (!this._hasBody || bytes.length === 0) return;
      if (this._chunked) { this._out(Buffer.from(`${bytes.length.toString(16)}\r\n`)); this._out(bytes); this._out(Buffer.from("\r\n")); }
      else this._out(bytes);
    }
    write(chunk, encoding, cb) {
      if (typeof encoding === "function") [cb, encoding] = [encoding, undefined];
      if (this.finished) {
        const error = failure("ERR_STREAM_WRITE_AFTER_END", "write after end");
        nextTick(() => { cb?.(error); this.emit("error", error); });
        return false;
      }
      if (chunk === null) throw failure("ERR_STREAM_NULL_VALUES", "May not write null values to stream", TypeError);
      if (!this._header) this._makeHead();
      this._sendHead();
      this._body(bytesOf(chunk, encoding));
      if (cb) nextTick(cb);
      return true;
    }
    end(chunk, encoding, cb) {
      if (typeof chunk === "function") [cb, chunk] = [chunk, undefined];
      else if (typeof encoding === "function") [cb, encoding] = [encoding, undefined];
      if (this.finished) { if (cb) nextTick(cb); return this; }
      const bytes = chunk === undefined || chunk === null ? null : bytesOf(chunk, encoding);
      if (!this._header) { this._contentLength = bytes ? bytes.length : 0; this._makeHead(); }
      this._sendHead();
      if (bytes) this._body(bytes);
      if (this._chunked && this._hasBody) this._out(Buffer.from("0\r\n\r\n"));
      this.finished = true;
      this.writableEnded = true;
      this._ended();
      nextTick(() => { this.writableFinished = true; this.emit("prefinish"); this.emit("finish"); cb?.(); this._finished(); });
      return this;
    }
    cork() {}
    uncork() {}
    setTimeout(_ms, cb) { if (cb) this.once("timeout", cb); return this; }
    _ended() {}
    _finished() {}
  }

  class ServerResponse extends OutgoingMessage {
    constructor(req, conn) {
      super();
      this.req = req;
      this._conn = conn;
      this.socket = conn.socket;
      this.connection = conn.socket;
      this.statusCode = 200;
      this.statusMessage = undefined;
      this.sendDate = true;
      this.strictContentLength = false;
      this._hasBody = req.method !== "HEAD";
      this.shouldKeepAlive = req._keepAlive;
      // HTTP/1.0 has no chunks: a body is ended by closing, unless the client said it reads them.
      if (req.httpVersionMajor < 1 || (req.httpVersionMajor === 1 && req.httpVersionMinor < 1)) this.useChunkedEncodingByDefault = /(?:^|\W)chunked(?:$|\W)/i.test(req.headers.te ?? "");
      this._keepAliveHeader = `timeout=${Math.floor(conn.server.keepAliveTimeout / 1000)}`;
      this._pending = [];
      this._active = false;
    }
    _firstLine() {
      if (this.statusCode === 204 || this.statusCode === 304 || (this.statusCode >= 100 && this.statusCode < 200)) this._hasBody = false;
      return `HTTP/1.1 ${this.statusCode} ${this.statusMessage ?? STATUS_CODES[this.statusCode] ?? "unknown"}`;
    }
    writeHead(statusCode, reason, headers) {
      if (this._header) throw failure("ERR_HTTP_HEADERS_SENT", "Cannot write headers after they are sent to the client");
      if (typeof reason !== "string") [headers, reason] = [reason, undefined];
      statusCode |= 0;
      if (statusCode < 100 || statusCode > 999) throw failure("ERR_HTTP_INVALID_STATUS_CODE", `Invalid status code: ${statusCode}`, RangeError);
      this.statusCode = statusCode;
      if (reason !== undefined) this.statusMessage = reason;
      if (Array.isArray(headers)) {
        if (headers.length && Array.isArray(headers[0])) for (const [k, v] of headers) this.appendHeader(k, v);
        else for (let i = 0; i < headers.length; i += 2) this.appendHeader(headers[i], headers[i + 1]);
      } else if (headers) for (const [k, v] of Object.entries(headers)) if (v !== undefined) this.setHeader(k, v);
      this._makeHead();
      return this;
    }
    // What Node's own write and end call when no head is made yet; middleware (compression) calls it as Node's does.
    _implicitHeader() { this.writeHead(this.statusCode); }
    writeContinue(cb) { this._out(Buffer.from("HTTP/1.1 100 Continue\r\n\r\n")); if (cb) nextTick(cb); }
    writeProcessing(cb) { this._out(Buffer.from("HTTP/1.1 102 Processing\r\n\r\n")); if (cb) nextTick(cb); }
    writeEarlyHints() {}
    assignSocket() {}
    detachSocket() {}
    // Responses on one connection go out in the order their requests came.
    _out(bytes) { if (this._active) this.socket.write(bytes); else this._pending.push(bytes); }
    _activate() { this._active = true; for (const bytes of this._pending) this.socket.write(bytes); this._pending = []; }
    _ended() { this._conn.ended(this); }
    _finished() { this.emit("close"); }
    destroy(error) { if (this.destroyed) return this; this.destroyed = true; this.socket.destroy(error); return this; }
  }

  // One connection of a server: requests read in order, their responses written in order.
  function serve(server, socket) {
    const conn = { server, socket, queue: [], ended: null, busy: false };
    let current = null;
    let idle = null;
    const stopIdle = () => { if (idle) globalThis.clearTimeout(idle); idle = null; };
    const parser = httpParser("request", {
      head(message) {
        stopIdle();
        const req = new IncomingMessage(socket);
        req._take(message);
        req.method = message.method;
        req.url = message.url;
        req._keepAlive = message.keepAlive;
        if (message.upgrade && server.listenerCount("upgrade") > 0) {
          req.upgrade = true;
          nextTick(() => { socket.removeListener("data", onData); server.emit("upgrade", req, socket, Buffer.from(parser.rest())); });
          return "stop";
        }
        current = req;
        const res = new ServerResponse(req, conn);
        conn.queue.push(res);
        if (conn.queue.length === 1) res._activate();
        if (/^100-continue$/i.test(req.headers.expect ?? "") && server.listenerCount("checkContinue") > 0) server.emit("checkContinue", req, res);
        else {
          if (/^100-continue$/i.test(req.headers.expect ?? "")) res.writeContinue();
          server.emit("request", req, res);
        }
        return undefined;
      },
      body(bytes) { current?.push(Buffer.from(bytes)); },
      end() { if (current) { current.complete = true; current.push(null); current = null; } },
    });
    conn.ended = (res) => {
      // The next response may go; a connection not kept alive is ended after its last.
      if (conn.queue[0] !== res) return;
      conn.queue.shift();
      if (!res.shouldKeepAlive || (socket._readEnded && conn.queue.length === 0)) { conn.queue.length = 0; socket.end(); return; }
      if (conn.queue.length) { const next = conn.queue[0]; next._activate(); if (next.finished) conn.ended(next); }
      else if (server.keepAliveTimeout > 0) { idle = later(() => socket.destroy(), server.keepAliveTimeout); idle?.unref?.(); }
    };
    const onData = (bytes) => {
      try { parser.feed(bytes); } catch (error) {
        error.bytesParsed = 0; error.rawPacket = bytes;
        if (server.listenerCount("clientError") > 0) server.emit("clientError", error, socket);
        else { socket.end("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n"); }
      }
    };
    socket.on("data", onData);
    socket.on("end", () => { stopIdle(); if (conn.queue.length === 0) socket.end(); });
    socket.on("close", () => { stopIdle(); server._sockets.delete(conn); });
    socket.on("error", (error) => { if (server.listenerCount("clientError") > 0) server.emit("clientError", error, socket); });
    server._sockets.add(conn);
  }

  class Server extends net.Server {
    constructor(options, listener) {
      if (typeof options === "function") [listener, options] = [options, {}];
      super({ allowHalfOpen: true });
      this._sockets = new Set();
      this.keepAliveTimeout = options?.keepAliveTimeout ?? 5000;
      this.headersTimeout = 60000;
      this.requestTimeout = 300000;
      this.timeout = 0;
      this.maxHeadersCount = null;
      this.maxRequestsPerSocket = 0;
      if (listener) this.on("request", listener);
      this.on("connection", (socket) => serve(this, socket));
    }
    // As Node's since v19: closing a server closes its idle connections too.
    close(cb) { super.close(cb); this.closeIdleConnections(); return this; }
    closeIdleConnections() { for (const conn of this._sockets) if (conn.queue.length === 0) conn.socket.destroy(); }
    closeAllConnections() { for (const conn of this._sockets) conn.socket.destroy(); }
    setTimeout(ms, cb) { this.timeout = ms; if (cb) this.on("timeout", cb); return this; }
  }

  class Agent extends EventEmitter {
    constructor(options = {}) {
      super();
      this.options = { path: null, ...options };
      this.keepAlive = Boolean(options.keepAlive);
      this.keepAliveMsecs = options.keepAliveMsecs ?? 1000;
      this.maxSockets = options.maxSockets ?? Infinity;
      this.maxFreeSockets = options.maxFreeSockets ?? 256;
      this.maxTotalSockets = options.maxTotalSockets ?? Infinity;
      this.defaultPort = 80;
      this.protocol = "http:";
      this.requests = Object.create(null);
      this.sockets = Object.create(null);
      this.freeSockets = Object.create(null);
    }
    destroy() {}
    getName(options = {}) { return `${options.host ?? "localhost"}:${options.port ?? ""}:${options.localAddress ?? ""}${options.family ? `:${options.family}` : ""}`; }
  }
  const globalAgent = new Agent({ keepAlive: true, scheduling: "lifo", timeout: 5000 });

  class ClientRequest extends OutgoingMessage {
    constructor(input, options, cb) {
      super();
      if (typeof options === "function") [cb, options] = [options, undefined];
      let o;
      if (typeof input === "string" || input instanceof URL) {
        const url = new URL(String(input));
        o = { protocol: url.protocol, hostname: url.hostname.replace(/^\[|\]$/g, ""), port: url.port || undefined, path: `${url.pathname}${url.search}`, ...(url.username ? { auth: `${decodeURIComponent(url.username)}:${decodeURIComponent(url.password)}` } : {}), ...options };
      } else o = { ...input, ...options };
      const protocol = o.protocol ?? "http:";
      if (protocol !== "http:") throw failure("ERR_INVALID_PROTOCOL", `Protocol "${protocol}" not supported. Expected "http:"`, TypeError);
      const agent = o.agent === undefined ? globalAgent : o.agent;
      const host = o.hostname ?? (o.host ? String(o.host).replace(/:\d+$/, "") : "localhost");
      const port = Number(o.port ?? o.defaultPort ?? 80);
      this.method = String(o.method ?? "GET").toUpperCase();
      this.path = o.path ?? "/";
      this.host = host;
      this.protocol = protocol;
      this.agent = agent;
      this.reusedSocket = false;
      this.maxHeadersCount = null;
      if (/[\u0000- ]/.test(this.path)) throw failure("ERR_UNESCAPED_CHARACTERS", "Request path contains unescaped characters", TypeError);
      if (o.headers) {
        if (Array.isArray(o.headers)) for (let i = 0; i < o.headers.length; i += 2) this.appendHeader(o.headers[i], o.headers[i + 1]);
        else for (const [k, v] of Object.entries(o.headers)) if (v !== undefined) this.setHeader(k, v);
      }
      if (!this.hasHeader("host") && o.setHost !== false) this.setHeader("Host", `${host.includes(":") ? `[${host}]` : host}${port !== 80 ? `:${port}` : ""}`);
      if (o.auth && !this.hasHeader("authorization")) this.setHeader("Authorization", `Basic ${Buffer.from(o.auth).toString("base64")}`);
      this.shouldKeepAlive = Boolean(agent?.keepAlive);
      this.useChunkedEncodingByDefault = !BODILESS.has(this.method);
      if (cb) this.once("response", cb);
      this._parser = httpParser("response", { head: (m) => this._head(m), body: (b) => this._res?.push(Buffer.from(b)), end: () => this._end() });
      if (this.method === "HEAD") this._parser.noBody();
      const socket = this.socket = this.connection = net.connect({ host, port });
      this._sent = [];
      socket.on("connect", () => { for (const b of this._sent) socket.write(b); this._sent = null; });
      socket.on("data", (bytes) => { try { this._parser.feed(bytes); } catch (error) { this._fail(error); } });
      socket.on("end", () => { try { this._parser.finish(); } catch (error) { this._fail(error); return; } if (!this._res) this._fail(failure("ECONNRESET", "socket hang up")); });
      socket.on("error", (error) => this._fail(error));
      socket.on("close", () => { if (!this._res?.complete && !this._failed && this._res) { this._res.aborted = true; this._res.emit("aborted"); this._res.destroy(failure("ECONNRESET", "aborted")); } this._close(); });
      nextTick(() => this.emit("socket", socket));
      if (o.timeout) this.setTimeout(o.timeout);
      if (o.signal) { const abort = () => this.destroy(Object.assign(new Error("The operation was aborted"), { name: "AbortError", code: "ABORT_ERR" })); if (o.signal.aborted) nextTick(abort); else o.signal.addEventListener("abort", abort, { once: true }); }
    }
    _firstLine() { return `${this.method} ${this.path} HTTP/1.1`; }
    _out(bytes) { if (this._sent) this._sent.push(bytes); else this.socket.write(bytes); }
    _head(message) {
      const res = this._res = new IncomingMessage(this.socket);
      res._take(message);
      res.statusCode = message.statusCode;
      res.statusMessage = message.statusMessage;
      res.req = this;
      if (message.statusCode === 101 && message.upgrade && this.listenerCount("upgrade") > 0) {
        res.upgrade = true;
        this._upgraded = true;
        nextTick(() => { this.socket.removeAllListeners("data"); this.socket.removeAllListeners("end"); this.emit("upgrade", res, this.socket, Buffer.from(this._parser.rest())); });
        return "stop";
      }
      if (this.listenerCount("response") > 0) this.emit("response", res);
      else res.resume();
      return undefined;
    }
    _end() {
      const res = this._res;
      res.complete = true;
      res.push(null);
      // One request per connection: it is closed once the answer has come.
      this.socket.end();
    }
    _fail(error) {
      if (this._failed || this._res?.complete || this._upgraded) return;
      this._failed = true;
      if (this._res) { this._res.destroy(error); return; }
      this.emit("error", error);
    }
    _close() { if (this._closed) return; this._closed = true; nextTick(() => this.emit("close")); }
    abort() { if (this.aborted) return; this.aborted = true; nextTick(() => this.emit("abort")); this.destroy(); }
    destroy(error) {
      if (this.destroyed) return this;
      this.destroyed = true;
      if (error) this._fail(error);
      this.socket.destroy();
      return this;
    }
    setTimeout(ms, cb) { if (cb) this.once("timeout", cb); this.socket.setTimeout(ms); return this; }
    setNoDelay() {}
    setSocketKeepAlive() {}
  }

  const request = (input, options, cb) => new ClientRequest(input, options, cb);
  const get = (input, options, cb) => { const req = request(input, options, cb); req.end(); return req; };
  const createServer = (options, listener) => new Server(options, listener);
  return {
    STATUS_CODES, METHODS, Agent, globalAgent, ClientRequest, IncomingMessage, OutgoingMessage, ServerResponse, Server,
    createServer, request, get, maxHeaderSize: 16384,
    validateHeaderName: validName, validateHeaderValue: validValue,
    setMaxIdleHTTPParsers() {},
  };
}
