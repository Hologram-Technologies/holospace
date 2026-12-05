#!/usr/bin/env node
// holospace-mcp-bridge (docs/CURSOR-PARITY.md 1.10, 6.5): lets an MCP client on this machine (Claude Code, any agent
// that speaks MCP over stdio) use a holospace's tools, with every call decided in the tab.
//
// It is a process the person runs on their own machine, not a server of Holospace's: MCP over stdio on one side, and
// on the other a WebSocket on loopback only (127.0.0.1) that the person's holospace tab connects to. It refuses a
// WebSocket from any page origin not named (--origin), so another site in the browser cannot reach it. It holds a P-256
// key, prints its full fingerprint for the person to compare with what the tab shows, signs every call (Foundry FA-97's
// framing, mcp-frame.mjs), and takes only answers signed by the tab key it pinned at pairing. It decides nothing.
//
//   holospace-mcp-bridge [--port 7358] [--origin https://gethologram.ai] [--key <file>]
//
// With no --origin it admits the published site at both its addresses: gethologram.ai, and the github.io address
// that redirects there, since a tab opened before the move stays on the origin it was opened at.
import { createServer } from "node:http";
import { createHash, webcrypto } from "node:crypto";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { b64, fingerprint, importPublic, nonce, rawPublic, sign, unb64, verify, WINDOW_MS } from "../mcp-frame.mjs";

const SUPPORTED = ["2025-11-25", "2025-06-18", "2025-03-26"];
export const DEFAULT_ORIGINS = Object.freeze(["https://gethologram.ai", "https://hologram-technologies.github.io"]);
/**
 * What an agent is told when it connects, before any tab is paired: where it is, and where the skill is. The skill
 * itself is the pinned prism-code release's own text, handed over by the tab as prompts; nothing of it is restated here.
 */
export const INSTRUCTIONS = [
  "This server is a holospace: a workspace in the person's browser tab, reached through holospace-mcp-bridge. Every tool call is decided in the tab, and an edit lands on a branch of your own, never on the person's files.",
  "Its apps are Prism apps: LexLean models whose guarantees Lean's kernel proves. You need no prior knowledge of LexLean. Before you write or change a model, get the prompt `prism`: it is the Prism skill of the prism-code release this holospace pins. Its LexLean reference is the prompt `prism-lexlean-1.2`; prompts/list names the rest.",
  "Check after every edit with lexlean_check (LexLean alone, milliseconds) and prism.check (Lean's kernel proves every theorem). A refusal carries what each of LexLean's codes means.",
].join("\n\n");
/** A skill file's prompt name: SKILL.md is `prism`; references/lexlean-1.2.md is `prism-lexlean-1.2`. */
export const promptName = (path) => (path === "SKILL.md" ? "prism" : `prism-${path.replace(/^references\//, "").replace(/\.md$/, "").replace(/\//g, "-")}`);
const describe = (path, text) => (path === "SKILL.md" ? (/^description:\s*(.+)$/m.exec(text)?.[1]?.trim() ?? "The Prism skill.") : `The Prism skill's reference ${path.replace(/^references\//, "")}.`);
const crypto = webcrypto;

export async function loadKey(file) {
  try {
    const { privateJwk, publicJwk } = JSON.parse(await readFile(file, "utf8"));
    return { privateKey: await crypto.subtle.importKey("jwk", privateJwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]), publicKey: await crypto.subtle.importKey("jwk", publicJwk, { name: "ECDSA", namedCurve: "P-256" }, true, ["verify"]) };
  } catch {
    const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, JSON.stringify({ privateJwk: await crypto.subtle.exportKey("jwk", pair.privateKey), publicJwk: await crypto.subtle.exportKey("jwk", pair.publicKey) }), { mode: 0o600 });
    return pair;
  }
}

/** A minimal RFC 6455 server end: text frames only, client frames masked, no extensions. */
function wsAccept(req, socket, onText, onClose) {
  const key = req.headers["sec-websocket-key"];
  const accept = createHash("sha1").update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest("base64");
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
  let buf = Buffer.alloc(0);
  socket.on("data", (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    for (;;) {
      if (buf.length < 2) return;
      const op = buf[0] & 0x0f, masked = buf[1] & 0x80;
      let len = buf[1] & 0x7f, at = 2;
      if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); at = 4; }
      else if (len === 127) { if (buf.length < 10) return; len = Number(buf.readBigUInt64BE(2)); at = 10; }
      if (!masked || len > 16 * 1024 * 1024) { socket.destroy(); return; }
      if (buf.length < at + 4 + len) return;
      const mask = buf.subarray(at, at + 4), data = Buffer.from(buf.subarray(at + 4, at + 4 + len));
      for (let i = 0; i < data.length; i += 1) data[i] ^= mask[i % 4];
      buf = buf.subarray(at + 4 + len);
      if (op === 8) { socket.end(); onClose(); return; }
      if (op === 9) { send(socket, data, 10); continue; }
      if (op === 1) onText(data.toString("utf8"));
    }
  });
  socket.on("close", onClose);
  socket.on("error", onClose);
  return { send: (text) => send(socket, Buffer.from(text, "utf8"), 1), close: () => socket.end() };
}
function send(socket, data, op) {
  const head = data.length < 126 ? Buffer.from([0x80 | op, data.length]) : data.length < 65536 ? Buffer.from([0x80 | op, 126, data.length >> 8, data.length & 255]) : (() => { const h = Buffer.alloc(10); h[0] = 0x80 | op; h[1] = 127; h.writeBigUInt64BE(BigInt(data.length), 2); return h; })();
  socket.write(Buffer.concat([head, data]));
}

/**
 * The bridge's core, without stdio or a port, for tests: `tab` is the connected tab's socket ({ send }); `handleMcp`
 * answers one JSON-RPC message. Gives { onTabText, handleMcp, fingerprint }.
 * `account`, when the bridge's key belongs to an agent account, is what it shows the tab with its key.
 */
export async function bridgeCore({ keys, log = () => {}, now = () => Date.now(), account = null }) {
  const fp = await fingerprint(await rawPublic(keys.publicKey));
  let tab = null, tabKey = null, waiting = new Map(), next = 1;
  const ready = { resolve: null }; let readyP = new Promise((r) => { ready.resolve = r; });
  log(`holospace-mcp-bridge key ${fp}: compare it with the fingerprint your holospace shows before you say yes`);

  async function attachTab(socket) {
    tab = socket; tabKey = null;
    // With an account (agent-account.mjs): `account(fp)` gives { proof, records?, delegation?, allowed? }, the
    // account's proof that names this key, and the class it asks for. The tab's arrive word decides the pairing.
    const shown = account ? await account(fp) : null;
    socket.send(JSON.stringify({ t: "key", key: b64(await rawPublic(keys.publicKey)), ...(shown ? { account: { proof: shown.proof, records: shown.records, delegation: shown.delegation }, allowed: shown.allowed } : {}) }));
  }
  async function onTabText(text) {
    let msg; try { msg = JSON.parse(text); } catch { return; }
    if (msg.t === "hello") {
      const key = await importPublic(unb64(msg.body?.tab ?? "")).catch(() => null);
      if (!key || msg.body?.bridge !== fp || !(await verify(key, "hello", msg.body, msg.sig)) || Math.abs(now() - msg.body.at) > WINDOW_MS) return log("a hello that does not check was ignored");
      tabKey = key; log(`paired with tab ${await fingerprint(unb64(msg.body.tab))}`); ready.resolve(); return;
    }
    if (msg.t === "refused") return log(`the holospace refused the bridge: ${msg.body?.reason}`);
    if (!tabKey || !(await verify(tabKey, msg.t, msg.body, msg.sig))) return log("an answer not signed by the paired tab was dropped");
    const w = waiting.get(msg.body?.id); if (w) { waiting.delete(msg.body.id); w(msg); }
  }
  async function toTab(kind, body) {
    await Promise.race([readyP, new Promise((_, no) => setTimeout(() => no(new Error("no holospace tab is paired")), 30000))]);
    const id = next++; const full = { ...body, id, nonce: nonce(crypto), at: now() };
    const answer = new Promise((resolve) => waiting.set(id, resolve));
    tab.send(JSON.stringify({ t: kind, body: full, sig: await sign(keys.privateKey, kind, full, crypto) }));
    return answer;
  }
  async function handleMcp(message) {
    const { id, method, params } = message ?? {};
    const ok = (result) => ({ jsonrpc: "2.0", id, result });
    const fail = (code, msg) => ({ jsonrpc: "2.0", id, error: { code, message: msg } });
    if (method === "initialize") {
      const version = SUPPORTED.includes(params?.protocolVersion) ? params.protocolVersion : SUPPORTED[0];
      return ok({ protocolVersion: version, capabilities: { tools: {}, prompts: {} }, serverInfo: { name: "holospace-mcp-bridge", version: "0.1.0" }, instructions: INSTRUCTIONS });
    }
    if (method === "notifications/initialized" || id === undefined) return null;
    if (method === "ping") return ok({});
    if (method === "tools/list") {
      const a = await toTab("list", {}).catch((e) => ({ body: { answer: "refused", reason: e.message } }));
      return a.body?.tools ? ok({ tools: a.body.tools }) : fail(-32000, `the holospace answered ${a.body?.answer}: ${a.body?.reason ?? ""}`);
    }
    if (method === "prompts/list" || method === "prompts/get") {
      // The pinned Prism skill, as the tab holds it: asked of the tab each time, so it is never a copy kept here.
      const a = await toTab("skill", {}).catch((e) => ({ body: { answer: "refused", reason: e.message } }));
      if (a.t !== "skill") return fail(-32000, `the holospace answered ${a.body?.answer}: ${a.body?.reason ?? ""}`);
      const files = Object.entries(a.body?.skill?.files ?? {});
      if (method === "prompts/list") return ok({ prompts: files.map(([path, text]) => ({ name: promptName(path), description: describe(path, text) })) });
      const found = files.find(([path]) => promptName(path) === params?.name);
      if (!found) return fail(-32602, `${params?.name} is not a prompt of this holospace`);
      return ok({ description: describe(found[0], found[1]), messages: [{ role: "user", content: { type: "text", text: found[1] } }], _meta: { "holospace/label": a.body.skill.label } });
    }
    if (method === "tools/call") {
      const a = await toTab("call", { tool: String(params?.name ?? ""), args: params?.arguments ?? {} }).catch((e) => ({ body: { answer: "refused", reason: e.message } }));
      const body = a.body ?? {};
      const text = body.answer === "ok" ? JSON.stringify(body.result) : `the holospace's kernel answered ${body.answer}${body.reason ? `: ${body.reason}` : ""}`;
      // A tool the kernel let run can still refuse ({ error, message }: a path that is not a LexLean module, a file not
      // found): that is an error of the call too, so the client does not take it for a result.
      const refusedByTool = body.answer === "ok" && body.result !== null && typeof body.result === "object" && typeof body.result.error === "string";
      return ok({ content: [{ type: "text", text }], isError: body.answer !== "ok" || refusedByTool, ...(body.label ? { _meta: { "holospace/label": body.label } } : {}) });
    }
    return fail(-32601, `${method} is not a method of this bridge`);
  }
  return { attachTab, onTabText, handleMcp, fingerprint: fp, detach: () => { tab = null; tabKey = null; readyP = new Promise((r) => { ready.resolve = r; }); } };
}

async function main() {
  const arg = (name, fallback) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : fallback; };
  const port = Number(arg("--port", "7358"));
  const origins = process.argv.flatMap((a, i) => (a === "--origin" ? [process.argv[i + 1]] : []));
  const allowed = origins.length ? origins : DEFAULT_ORIGINS;
  const keys = await loadKey(arg("--key", join(homedir(), ".holospace", "mcp-bridge-key.json")));
  const log = (text) => process.stderr.write(`${text}\n`);
  const core = await bridgeCore({ keys, log });
  const server = createServer((_, res) => { res.writeHead(426); res.end(); });
  server.on("upgrade", (req, socket) => {
    const origin = req.headers.origin ?? "";
    const local = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
    if (!(allowed.includes(origin) || (local && allowed.includes("http://localhost")))) { socket.end("HTTP/1.1 403 Forbidden\r\n\r\n"); return log(`refused a connection from ${origin || "no origin"}`); }
    const ws = wsAccept(req, socket, (text) => core.onTabText(text), () => core.detach());
    core.attachTab(ws);
  });
  server.listen(port, "127.0.0.1", () => log(`waiting for your holospace on ws://127.0.0.1:${port} (origins: ${allowed.join(", ")})`));
  let pending = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", async (chunk) => {
    pending += chunk;
    let cut;
    while ((cut = pending.indexOf("\n")) >= 0) {
      const line = pending.slice(0, cut); pending = pending.slice(cut + 1);
      if (!line.trim()) continue;
      let message; try { message = JSON.parse(line); } catch { process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "parse error" } })}\n`); continue; }
      const answer = await core.handleMcp(message);
      if (answer) process.stdout.write(`${JSON.stringify(answer)}\n`);
    }
  });
}

if (import.meta.url === `file://${process.argv[1]?.replace(/\\/g, "/").replace(/^([A-Za-z]):/, "/$1:")}` || process.argv[1]?.endsWith("bridge.mjs")) main();
