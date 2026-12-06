// The network of a machine a holospace runs, carried by the page.
//
// The emulator gives the guest a network card and a NAT: DHCP, DNS (every name answered with a stand-in
// address), and TCP. Each TCP connection the guest opens reaches here as egress frames: OPEN_HOST (the
// name it looked up and the port) or OPEN (an address), then DATA and CLOSE. A page has no sockets, so a
// connection is answered here, as HTTP/1.1:
//
// - port 80: plain HTTP. Each request is served from the machine's mirror, a set of files named by BLAKE3 and
//   published with the machine (every one taken only if it is its name), or else by `fetchOut`, which fetches
//   the same URL over HTTPS where the page may (the router extension's CORS-free fetch; plain fetch where there
//   is no CORS to mind, as in Node).
// - port 443, when the page has a TLS server (`tls`, machine-tls.mjs): the page ends the guest's TLS as the name
//   the guest asked for (its ClientHello's, else the one it looked up), with a certificate from the holospace's
//   own authority (machine-ca.mjs), which only that guest trusts. Each request inside is fetched as
//   https://<that name><path> with its method, headers and body, and the answer goes back over the same TLS.
// - port 3128 on the gateway (10.0.2.2): an HTTP proxy, for clients told to use one. `GET http://…` is answered
//   as on port 80; `CONNECT host:port` is answered 200, and what follows is ended here as on port 443.
//
// The gateway also serves the authority's certificate, at http://10.0.2.2/holospace/ca.pem, for the guest to
// trust at resume (machine/debian/net/holospace-trust). Anything else is refused, and the guest sees its
// connection fail. A request the page cannot make comes back as an HTTP error that says why.
//
// What a guest fetches this way is what its own tools check: Alpine's apk and Debian's apt check signatures
// over what they fetch, whichever way it came; a browser in the guest gets what the real site sent.

// A TLS session's states (machine-tls.mjs).
const TLS_STATE = { HELLO: 1, CLOSED: 3, FAILED: -1 };
const OP = { OPEN: 0x01, DATA: 0x02, CLOSE: 0x03, OPEN_HOST: 0x04, OPENED: 0x11, RDATA: 0x12, CLOSED: 0x13, FAILED: 0x14 };
const REASON = { 100: "Continue", 200: "OK", 204: "No Content", 301: "Moved Permanently", 302: "Found", 304: "Not Modified", 400: "Bad Request", 403: "Forbidden", 404: "Not Found", 405: "Method Not Allowed", 431: "Request Header Fields Too Large", 502: "Bad Gateway" };
const CHUNK = 32 * 1024;
const MAX_HEAD = 64 * 1024;
const GATEWAY = "10.0.2.2";
const CA_PATH = "/holospace/ca.pem";
const FOLLOWED_MS = 30_000;
const enc = new TextEncoder();
const dec = new TextDecoder();
// Headers that belong to one connection, not to the request or answer they travel with, and those the page's
// fetch sets itself (it decodes the body, so the guest is told the decoded length and no encoding).
const HOP = new Set(["connection", "keep-alive", "proxy-connection", "proxy-authorization", "proxy-authenticate", "te", "trailer", "transfer-encoding", "upgrade", "host", "content-length", "expect", "accept-encoding"]);
const DROP_ANSWER = new Set(["connection", "keep-alive", "proxy-connection", "te", "trailer", "transfer-encoding", "upgrade", "content-length", "content-encoding", "alt-svc"]);

const frameOf = (op, id, data) => {
  const f = new Uint8Array(5 + (data?.length ?? 0));
  f[0] = op;
  new DataView(f.buffer).setUint32(1, id);
  if (data) f.set(data, 5);
  return f;
};
const join = (a, b) => {
  if (!a.length) return b;
  const all = new Uint8Array(a.length + b.length);
  all.set(a);
  all.set(b, a.length);
  return all;
};
const find = (buf, text, from = 0) => {
  const pat = enc.encode(text);
  outer: for (let i = from; i <= buf.length - pat.length; i++) {
    for (let j = 0; j < pat.length; j++) if (buf[i + j] !== pat[j]) continue outer;
    return i;
  }
  return -1;
};
// A chunked body from `at`: { body, end } once whole, null while not, or { error }.
const unchunk = (buf, at) => {
  const parts = [];
  for (;;) {
    const eol = find(buf, "\r\n", at);
    if (eol < 0) return null;
    const size = parseInt(dec.decode(buf.subarray(at, eol)).split(";")[0].trim(), 16);
    if (!Number.isFinite(size) || size < 0) return { error: "a chunk's size is not a number" };
    at = eol + 2;
    if (size === 0) {
      for (;;) {
        const end = find(buf, "\r\n", at);
        if (end < 0) return null;
        const blank = end === at;
        at = end + 2;
        if (blank) break;
      }
      const body = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
      let o = 0;
      for (const p of parts) { body.set(p, o); o += p.length; }
      return { body, end: at };
    }
    if (buf.length < at + size + 2) return null;
    parts.push(buf.subarray(at, at + size));
    at += size + 2;
  }
};
// [name, value] pairs from what a fetch gave: a Headers, an array of pairs, or an object.
const pairsOf = (headers) => {
  if (!headers) return [];
  if (Array.isArray(headers)) return headers;
  if (typeof headers.forEach === "function" && typeof headers.get === "function") {
    const out = [];
    headers.forEach((v, k) => { if (k !== "set-cookie") out.push([k, v]); });
    for (const v of headers.getSetCookie?.() ?? []) out.push(["set-cookie", v]);
    return out;
  }
  return Object.entries(headers);
};
// The guest's network reaches the web, never the visitor's own: no loopback, private, link-local or .local names.
const PRIVATE = /^(localhost|.*\.localhost|.*\.local|.*\.internal|0\.|10\.|127\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|\[)/i;
export const reachable = (host) => !PRIVATE.test(host);

/**
 * `send(frame)`: hands a frame to the guest's NAT. `mirror`: the label of the mirror's list
 * ({ files: { "alpine/v3.24/main/x86_64/APKINDEX.tar.gz": "blake3:…", … } }), or null. `object(label)`:
 * resolves to the bytes of a published object, checked against its label. `fetchOut(url, { method, headers, body })`:
 * resolves to { status, statusText?, headers?, body } or null; one declared with only a URL is asked GETs alone.
 * `tls`: the page's TLS server for the guest (guestTls in machine-tls.mjs), or null for no HTTPS.
 * `authority`: the certificate the guest is to trust (PEM), served at http://10.0.2.2/holospace/ca.pem.
 * Gives { frame(bytes), stats, pending }.
 */
export function machineNet({ send, mirror = null, object, fetchOut = null, tls = null, authority = null }) {
  const conns = new Map();
  const stats = { connections: 0, requests: 0, fromMirror: 0, fromOut: 0, refused: 0, bytes: 0, tls: 0, tlsFailed: 0 };
  let inFlight = 0;
  let files = null;
  const list = async () => {
    if (files) return files;
    if (!mirror) return (files = {});
    try {
      files = JSON.parse(dec.decode(await object(mirror))).files ?? {};
    } catch {
      files = {};
    }
    return files;
  };
  const caPem = authority ? enc.encode(authority) : null;

  // The mirror's name for a request's path: the path itself, or from its "alpine/" on (a mirror's own prefix).
  const inMirror = (all, path) => {
    const key = path.replace(/^\/+/, "").split("?")[0];
    const at = key.indexOf("alpine/");
    return all[key] ?? (at > 0 ? all[key.slice(at)] : undefined);
  };
  const failure = (status, why) => ({ status, headers: [["Content-Type", "text/plain; charset=utf-8"]], body: enc.encode(`holospace: ${why}\n`) });

  // Answers whose redirects the way out followed itself (the router extension's fetch can see no redirect): the guest
  // is told the redirect, and its request for where it led is answered from here, once, within FOLLOWED_MS.
  const followed = new Map();

  // One request: { status, statusText?, headers: [[name, value]], body, length? }. `scheme`: the guest's, for a Location.
  async function answer(url, method, headers, body, scheme = "https") {
    stats.requests++;
    const { host, hostname, pathname, search } = new URL(url);
    if (host === GATEWAY && pathname === CA_PATH && caPem) return { status: 200, headers: [["Content-Type", "application/x-pem-file"]], body: method === "HEAD" ? new Uint8Array(0) : caPem, length: caPem.length };
    if (!reachable(hostname)) {
      stats.refused++;
      return failure(403, `${host} is not on the web; the guest's network reaches only public sites`);
    }
    const kept = (method === "GET" || method === "HEAD") && followed.get(url);
    if (kept) {
      followed.delete(url);
      if (performance.now() - kept.at < FOLLOWED_MS) return kept.answer;
    }
    if (method === "GET" || method === "HEAD") {
      const label = inMirror(await list(), pathname + search);
      if (label) {
        try {
          const bytes = await object(label);
          stats.fromMirror++;
          return { status: 200, headers: [], body: method === "HEAD" ? new Uint8Array(0) : bytes, length: bytes.length };
        } catch {}
      }
    }
    if (!fetchOut) {
      stats.refused++;
      return failure(404, `${url} is not in the machine's mirror, and this page has no way out (the router extension is not here)`);
    }
    if (fetchOut.length < 2 && method !== "GET" && method !== "HEAD") {
      stats.refused++;
      return failure(405, `this page can only GET (${method} ${url})`);
    }
    const sent = headers.filter(([k]) => !HOP.has(k.toLowerCase()));
    let got = null;
    let why = "";
    try {
      got = await fetchOut(url, { method, headers: sent, body: body.length && method !== "GET" && method !== "HEAD" ? body : undefined });
    } catch (e) {
      why = `: ${e?.cause?.code ?? e?.cause?.message ?? e?.message ?? e}`;
    }
    if (!got) {
      stats.refused++;
      return failure(502, `the page could not fetch ${url}${why}`);
    }
    stats.fromOut++;
    const answered = { status: got.status, statusText: got.statusText, headers: pairsOf(got.headers), body: got.body ?? new Uint8Array(0) };
    // A fetchOut that GETs alone answered a HEAD with the whole body: the guest is told its length only.
    if (method === "HEAD" && answered.body.length) Object.assign(answered, { length: answered.body.length, body: new Uint8Array(0) });
    // A redirect the way out followed into the visitor's own network: what came back from there is not handed on.
    if (got.redirected && typeof got.url === "string" && !reachable(new URL(got.url).hostname)) {
      stats.refused++;
      return failure(403, `${url} led to ${new URL(got.url).host}, which is not on the web`);
    }
    if (got.redirected && typeof got.url === "string" && got.url !== url && /^https:\/\//.test(got.url)) {
      followed.set(got.url, { at: performance.now(), answer: answered });
      const location = scheme === "http" ? got.url.replace(/^https:/, "http:") : got.url;
      return { status: method === "GET" || method === "HEAD" ? 302 : 303, headers: [["Location", location], ["Content-Type", "text/plain; charset=utf-8"]], body: enc.encode(`holospace: moved to ${location}\n`) };
    }
    return answered;
  }

  // What goes to the guest on connection `c`: straight to its NAT, or through its TLS session.
  function toGuest(c, bytes) {
    if (c.closed) return;
    if (c.tls) {
      for (let o = 0; o < bytes.length; o += CHUNK) c.tls.write(bytes.subarray(o, o + CHUNK));
      flushTls(c);
    } else {
      for (let o = 0; o < bytes.length; o += CHUNK) send(frameOf(OP.RDATA, c.id, bytes.subarray(o, o + CHUNK)));
    }
  }
  function flushTls(c) {
    const out = c.tls.output();
    for (let o = 0; o < out.length; o += CHUNK) send(frameOf(OP.RDATA, c.id, out.subarray(o, o + CHUNK)));
  }
  function forget(c) {
    c.closed = true;
    c.tls?.drop();
    conns.delete(c.id);
  }
  function end(c) {
    if (c.closed) return;
    if (c.tls) { c.tls.close(); flushTls(c); }
    forget(c);
    send(frameOf(OP.CLOSED, c.id));
  }

  function respond(c, method, got, close) {
    const status = got.status;
    const noBody = method === "HEAD" || status === 204 || status === 304 || (status >= 100 && status < 200);
    const lines = [`HTTP/1.1 ${status} ${got.statusText || REASON[status] || "Status"}`];
    let typed = false;
    for (const [k, v] of got.headers) {
      const name = k.toLowerCase();
      if (DROP_ANSWER.has(name)) continue;
      if (name === "content-type") typed = true;
      lines.push(`${k}: ${String(v).replace(/[\r\n]+/g, " ")}`);
    }
    if (!typed && !noBody) lines.push("Content-Type: application/octet-stream");
    if (method === "HEAD") {
      const upstream = got.headers.find(([k]) => k.toLowerCase() === "content-length");
      const encoded = got.headers.some(([k]) => k.toLowerCase() === "content-encoding");
      if (got.length !== undefined) lines.push(`Content-Length: ${got.length}`);
      else if (upstream && !encoded) lines.push(`Content-Length: ${upstream[1]}`);
    } else if (status !== 204 && status !== 304) lines.push(`Content-Length: ${noBody ? 0 : got.body.length}`);
    lines.push(`Connection: ${close ? "close" : "keep-alive"}`);
    toGuest(c, enc.encode(lines.join("\r\n") + "\r\n\r\n"));
    if (!noBody) toGuest(c, got.body);
    stats.bytes += noBody ? 0 : got.body.length;
  }

  // Requests on one connection, answered in order (HTTP/1.1 keep-alive and pipelining).
  async function serve(c) {
    if (c.busy || c.closed) return;
    c.busy = true;
    try {
      while (!c.closed) {
        if (c.sniff) {
          if (!c.buf.length) break;
          c.sniff = false;
          // After CONNECT: a TLS handshake is ended here; anything else is taken as plain HTTP.
          if (c.buf[0] === 0x16) {
            const first = c.buf;
            c.buf = new Uint8Array(0);
            startTls(c);
            tlsInput(c, first);
            break;
          }
        }
        const head = find(c.buf.subarray(0, MAX_HEAD + 4), "\r\n\r\n");
        if (head < 0) {
          if (c.buf.length > MAX_HEAD) { respond(c, "GET", failure(431, "the request's head is too long"), true); end(c); }
          break;
        }
        const [line, ...rest] = dec.decode(c.buf.subarray(0, head)).split("\r\n");
        const [method, target, version = "HTTP/1.0"] = line.split(" ");
        const headers = rest.map((h) => { const at = h.indexOf(":"); return [h.slice(0, at).trim(), h.slice(at + 1).trim()]; }).filter(([k]) => k);
        const field = (name) => headers.find(([k]) => k.toLowerCase() === name)?.[1];
        let at = head + 4;
        let body = new Uint8Array(0);
        if (/chunked/i.test(field("transfer-encoding") ?? "")) {
          const got = unchunk(c.buf, at);
          if (got?.error) { respond(c, method, failure(400, got.error), true); end(c); break; }
          if (!got) { expectContinue(c, field); break; }
          body = got.body;
          at = got.end;
        } else {
          const length = Number(field("content-length") ?? 0);
          if (!Number.isSafeInteger(length) || length < 0) { respond(c, method, failure(400, "a Content-Length that is not a length"), true); end(c); break; }
          if (c.buf.length < at + length) { expectContinue(c, field); break; }
          body = c.buf.slice(at, at + length);
          at += length;
        }
        c.buf = c.buf.subarray(at);
        c.continued = false;
        const close = /close/i.test(field("connection") ?? "") || (version === "HTTP/1.0" && !/keep-alive/i.test(field("connection") ?? ""));

        if (c.proxy && method === "CONNECT") {
          const m = /^\[?([^\]]+?)\]?:(\d+)$/.exec(target ?? "");
          if (!m || !tls) {
            respond(c, method, m ? failure(502, "this page has no TLS server for its guest") : failure(400, `CONNECT to ${target}`), true);
            end(c);
            break;
          }
          c.proxy = false;
          c.host = m[1].toLowerCase();
          c.port = Number(m[2]);
          c.sniff = true;
          toGuest(c, enc.encode("HTTP/1.1 200 Connection established\r\n\r\n"));
          continue;
        }

        // The URL the request names: absolute (a proxy's request), or a path on this connection's host.
        let url = null;
        if (/^https?:\/\//i.test(target ?? "")) {
          try { const u = new URL(target); url = `https://${u.host}${u.pathname}${u.search}`; } catch {}
        } else if (target?.startsWith("/") && !c.proxy) {
          const host = c.tls ? c.host : (field("host") ?? c.host).replace(/:80$/, "");
          url = `https://${c.gateway && !c.tls ? GATEWAY : host}${c.tls && c.port !== 443 ? `:${c.port}` : ""}${target}`;
        }
        inFlight++;
        let got;
        try {
          got = method && url ? await answer(url, method, headers, body, c.tls ? "https" : "http") : failure(400, `no URL in ${JSON.stringify(line)}`);
        } finally {
          inFlight--;
        }
        if (c.closed) return;
        respond(c, method, got, close);
        if (close) { end(c); return; }
      }
    } finally {
      c.busy = false;
    }
  }
  function expectContinue(c, field) {
    if (!c.continued && /100-continue/i.test(field("expect") ?? "")) {
      c.continued = true;
      toGuest(c, enc.encode("HTTP/1.1 100 Continue\r\n\r\n"));
    }
  }

  function startTls(c) {
    if (!tls) return end(c);
    c.tls = tls.session();
    stats.tls++;
  }
  // Bytes of a TLS connection: its handshake, answered as the name the guest asked for, then requests in plaintext.
  function tlsInput(c, bytes) {
    if (!c.tls) return;
    const state = c.tls.input(bytes);
    flushTls(c);
    if (state === TLS_STATE.HELLO && !c.accepting) {
      c.accepting = true;
      c.host = (c.tls.name() || c.host).toLowerCase();
      inFlight++;
      c.tls.accept(c.host).then((s) => {
        if (c.closed) return;
        flushTls(c);
        settled(c, s);
      }, () => {
        stats.tlsFailed++;
        end(c);
      }).finally(() => inFlight--);
      return;
    }
    settled(c, state);
  }
  function settled(c, state) {
    const plain = c.tls.plaintext();
    if (plain.length) {
      c.buf = join(c.buf, plain);
      serve(c);
    }
    if (state === TLS_STATE.FAILED) {
      stats.tlsFailed++;
      forget(c);
      send(frameOf(OP.CLOSED, c.id));
    } else if (state === TLS_STATE.CLOSED && !c.busy) end(c);
  }

  function open(id, host, port, named) {
    const gateway = !named && host === GATEWAY;
    const kind = port === 80 ? "http" : port === 443 && tls ? "tls" : port === 3128 && gateway ? "proxy" : null;
    if (!kind) {
      stats.refused++;
      return send(frameOf(OP.FAILED, id));
    }
    stats.connections++;
    const c = { id, host, port, gateway, buf: new Uint8Array(0), busy: false, closed: false, proxy: kind === "proxy", tls: null };
    conns.set(id, c);
    if (kind === "tls") startTls(c);
    send(frameOf(OP.OPENED, id));
  }

  /** One frame the guest's NAT sent. */
  function frame(bytes) {
    const f = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    if (f.length < 5) return;
    const id = new DataView(f.buffer, f.byteOffset).getUint32(1);
    if (f[0] === OP.OPEN_HOST && f.length >= 7) return open(id, dec.decode(f.subarray(7)), (f[5] << 8) | f[6], true);
    if (f[0] === OP.OPEN && f.length >= 11) return open(id, Array.from(f.subarray(5, 9)).join("."), (f[9] << 8) | f[10], false);
    const c = conns.get(id);
    if (f[0] === OP.DATA && c) {
      const data = f.slice(5);
      if (c.tls) tlsInput(c, data);
      else {
        c.buf = join(c.buf, data);
        serve(c);
      }
    } else if (f[0] === OP.CLOSE && c) {
      forget(c);
    }
  }

  // pending: how many requests are being answered now (a build waits for them, so what the guest sees
  // does not depend on how fast the network was).
  return { frame, stats, get pending() { return inFlight; } };
}

/**
 * The page's own way out, browser native: `fetch` with no credentials and no cache, cross-origin as the web allows. A
 * host that answers browsers (sends CORS headers: npm's registry, GitHub's raw files, PyPI's files, the machine's own
 * sources) answers the guest; one that does not is refused by the browser, and the guest sees a 502 that says so.
 * Nothing of the person's goes with it: no cookies, no credentials, the page's origin as any page's. As `fetchOut`.
 */
export async function browserFetch(url, { method = "GET", headers = [], body } = {}) {
  const sent = new Headers();
  for (const [k, v] of headers) { try { sent.append(k, v); } catch { /* a header a page may not set */ } }
  const got = await fetch(url, { method, headers: sent, body: body && method !== "GET" && method !== "HEAD" ? body : undefined, credentials: "omit", cache: "no-store", redirect: "follow", mode: "cors" });
  return { status: got.status, statusText: got.statusText, headers: [...got.headers], body: new Uint8Array(await got.arrayBuffer()), redirected: got.redirected, url: got.url };
}
