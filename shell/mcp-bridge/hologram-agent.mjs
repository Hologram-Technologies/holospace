#!/usr/bin/env node
// hologram-agent (docs/AGENTS-MCP.md section 5, Phase 2): Hologram for an agent, as one command the agent runs on its
// own machine. It runs Hologram's runtime in this process (the kernels, the store, the agent's branch, the pinned
// prism-code with Lean's kernel) over a folder, and serves it over MCP: on stdio, and with --http on 127.0.0.1 only.
// No server of anyone's is started or reached, except npm's registry, from which the pinned toolchain is fetched once
// by label and kept (the tab fetches the same files the same way).
//
//   hologram-agent [--dir <folder>] [--home <folder>] [--allow read|write|network] [--promote] [--http <port>] [--origin <origin>]...
//
// --dir     the workspace (default: the current folder). It is read when the command starts; every write lands on the
//           agent's branch in the store, never in the folder.
// --home    where the store and the toolchain are kept (default: ~/.hologram).
// --allow   the most a call may do: read, write the branch (default), or reach the network (prism.share).
// --promote the owner's grant to promote (the apply word's `grant`): adds the tool `promote`, which writes the branch's
//           changes into the folder. Without it the folder is never written, and each start is a branch of its own,
//           whose checkpoints stay in the store by label.
// --http    also serve MCP's Streamable HTTP at http://127.0.0.1:<port>/mcp. A request whose Host is not this loopback
//           address, or whose Origin is a page not named with --origin, is refused 403 (DNS rebinding).
//
// Who asks. Whoever holds this process's stdio started it: the process is theirs, as the shell's own UI is the
// person's. So a call on stdio, or on the loopback port, is the owner's, at the class --allow names; the tool word
// (HK-27) still decides every call, and the source (HK-71) and door (HK-92) words every write. A tab's bridge
// (bridge.mjs) is the other way in, where calls come from someone else and are signed and paired.
import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { mcpServe, WELCOME } from "../mcp-serve.mjs";

const SHELL = new URL("../", import.meta.url);
const FILE_MOST = 4 << 20;
const BODY_MOST = 16 << 20;
const CLASSES = ["read", "write", "network"];
export const PROMOTE = Object.freeze({ name: "promote", description: "Write the branch's changes into the folder this runtime was started in (the owner granted it with --promote). Gives each path changed.", inputSchema: { type: "object", properties: {}, additionalProperties: false }, annotations: { readOnlyHint: false, openWorldHint: false } });
export const INSTRUCTIONS = [
  "This server is Hologram, run by you on your own machine: a holospace over the folder it was started in. Read the resource hologram://welcome first.",
  "Its apps are Prism apps: LexLean models whose guarantees Lean's kernel proves. Before you write or change a model, get the prompt `prism`: the Prism skill of the prism-code release this runtime pins.",
  "You write LexLean modules (.lex.tex) only, in a folder with a prism.toml, on your own branch. Check after every edit with lexlean_check, then prism.check.",
].join("\n\n");

/** The files of `dir` as a workspace: build output, version control and files over 4 MiB left out, as the tab does. */
export async function readFolder(dir, skipped) {
  const out = new Map();
  const visit = async (at) => {
    for (const e of await readdir(at, { withFileTypes: true })) {
      const full = join(at, e.name);
      if (e.isDirectory()) { if (!skipped.includes(e.name) && e.name !== ".hologram") await visit(full); continue; }
      if (!e.isFile() || (await stat(full)).size > FILE_MOST) continue;
      out.set(relative(dir, full).split(sep).join("/"), new Uint8Array(await readFile(full)));
    }
  };
  await visit(dir);
  return out;
}

/** The toolchain's files by label: kept under `home` once fetched and found to be their label, else fetched. */
const toolchainBytes = (home, TOOLCHAIN, labelOf) => async (url) => {
  if (String(url).startsWith("file:")) return new Uint8Array(await readFile(new URL(String(url))));
  const hex = /([0-9a-f]{64})$/.exec(String(url))?.[1];
  if (!hex) throw Object.assign(new Error(`${url} names no label`), { code: "toolchain.fetch" });
  const file = join(home, "toolchain", hex);
  try { return new Uint8Array(await readFile(file)); } catch { /* not kept yet */ }
  const response = await fetch(`${TOOLCHAIN.source}${TOOLCHAIN.store}${hex}`);
  if (!response.ok) throw Object.assign(new Error(`the toolchain file ${hex} answered ${response.status}`), { code: "toolchain.fetch" });
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (labelOf(bytes) === `blake3:${hex}`) { await mkdir(join(home, "toolchain"), { recursive: true }); await writeFile(file, bytes); }
  return bytes;
};

/**
 * The runtime over `dir`: { tools, skill, call(name, args), list(), close }. Everything the tab assembles for Q's
 * tools, assembled here the same way (agent-host.mjs, test/agent-tictactoe.test.mjs), with the store on disk.
 */
export async function hologramRuntime({ dir, home, allow = "write", promote = false, log = () => {} }) {
  if (!CLASSES.includes(allow)) throw Object.assign(new Error(`--allow is read, write or network, not ${allow}`), { code: "usage" });
  const [{ openHolospace, labelOf, pinnedReprover, TOOLCHAIN }, { inProcessHost }, { diskBacking }, { createVfs }, { openBranch }, { agentTools }, { prismExec }, { SKIPPED_FOLDERS }] = await Promise.all([
    import("../holospace.mjs"), import("../toolchain.mjs"), import("../disk-backing.mjs"), import("../vfs.mjs"), import("../agent-branch.mjs"), import("../agent-tools.mjs"), import("../agent-prism.mjs"), import("../toolchain-job.mjs"),
  ]);
  await mkdir(home, { recursive: true });
  const kernelFetch = async (url) => new Response(await readFile(fileURLToPath(url)));
  const load = async (bytes) => { const file = join(home, "loaders", `loader-${labelOf(bytes).slice(7, 23)}.mjs`); await mkdir(join(home, "loaders"), { recursive: true }); await writeFile(file, bytes); return (await import(pathToFileURL(file).href)).default; };
  const h = await openHolospace({ base: SHELL, fetchBytes: async (url) => new Uint8Array(await readFile(fileURLToPath(url))), backing: diskBacking(join(home, "store")), locks: null, reprove: pinnedReprover({ base: new URL("lean-kernel/", SHELL), fetch: kernelFetch, load }) });
  const files = await readFolder(dir, SKIPPED_FOLDERS);
  // The project the Prism verbs run in is named by the folder, so the same folder is the same project each time.
  const id = labelOf(new TextEncoder().encode(`hologram-agent ${resolve(dir)}`)).slice(7);
  const project = await h.project({ files: { "prism.project": new TextEncoder().encode(`id = "${id}"\n`) } });
  const shell = project.shell({ toolchain: h.toolchain({ fetchBytes: toolchainBytes(home, TOOLCHAIN, labelOf), kernelFetch, host: await inProcessHost({ dir: join(home, "jobs") }) }) });
  const live = createVfs();
  live.fs.mkdir("/workspace", { recursive: true });
  for (const [path, bytes] of files) {
    const at = `/workspace/${path}`;
    live.fs.mkdir(at.slice(0, at.lastIndexOf("/")), { recursive: true });
    live.fs.writeFile(at, bytes);
  }
  // A branch of this folder and this start: its checkpoints are tagged under a name no other start or folder uses, so
  // none is written over. What carries from one start to the next is the folder, written only by `promote`.
  const branch = await openBranch({ kernels: h.kernels, store: h.store, live, session: `f${id.slice(0, 12)}-${Date.now().toString(36)}` });
  const tools = agentTools({ kernels: h.kernels, branch, store: h.store, exec: prismExec({ project, shell, branch }) });
  const toolchain = h.toolchain({ fetchBytes: toolchainBytes(home, TOOLCHAIN, labelOf), kernelFetch });
  log(`hologram-agent: ${files.size} files from ${dir}; store in ${home}`);
  // The owner's own channel (see the head of this file): every call still goes to the tool word.
  const caller = { granted: true, live: true, signed: true, bound: true, scope: "all", allowed: allow, consent: new Set() };
  const { askAll } = await import("../agent-kernel.mjs");
  const { mcpToolList } = await import("../agent-tools.mjs");
  // promote: the tool word decides it as a write, then the apply word with the owner's grant; each change the branch
  // promoted is then written to the folder (or removed), and nothing else is.
  const promoteTool = async () => {
    const [said] = await askAll(h.kernels, [["tool", { granted: "yes", live: "yes", signed: "yes", bound: "yes", scoped: "yes", effect: "write", allowed: allow, offline: "no", tainted: "no", consent: "none" }]]);
    if (said !== "ok") return { answer: said };
    const out = await branch.promote({ grant: true });
    if (out.answer !== "apply") return { answer: "ok", result: { error: "agent.apply", message: `the apply word answered ${out.answer}` } };
    for (const c of out.changes) {
      const file = join(dir, ...c.path.split("/"));
      if (relative(dir, file).startsWith("..")) continue;
      if (c.change === "deleted") await rm(file, { force: true });
      else { await mkdir(join(file, ".."), { recursive: true }); await writeFile(file, live.fs.readFile(`/workspace/${c.path}`)); }
    }
    return { answer: "ok", result: { promoted: out.changes.map((c) => ({ path: c.path, change: c.change })) } };
  };
  let n = 0;
  return {
    tools, branch, kernels: h.kernels,
    list: async () => [...(tools.mcpList?.() ?? mcpToolList()), ...(promote ? [PROMOTE] : [])],
    call: async (name, args) => {
      if (name === PROMOTE.name && promote) return promoteTool();
      const [out] = await tools.call([{ id: `c${n++}`, name, input: args }], caller);
      return out;
    },
    skill: async () => {
      const files = await toolchain.skill();
      if (!files) return null;
      const dec = new TextDecoder();
      return { label: labelOf(files.get("SKILL.md")), files: Object.fromEntries([...files].filter(([p]) => p.endsWith(".md")).map(([p, b]) => [p, dec.decode(b)])) };
    },
  };
}

/**
 * The effects Hologram's provider in the UOR core asks for (mcp/src/Hologram.lex.tex): 1 calls a tool, whose payload
 * is {"name", "arguments"} as JSON, and 2 reads a prompt by its name. Each outcome is one byte, 0 or 1 for an error,
 * then the text the client is shown; the call itself goes to `call`, and so to the kernel words.
 */
export function coreEffects({ call, skill }) {
  const dec = new TextDecoder(), enc = new TextEncoder();
  const outcome = (failed, text) => { const b = enc.encode(text); const out = new Uint8Array(b.length + 1); out[0] = failed ? 1 : 0; out.set(b, 1); return out; };
  return {
    1: async (payload) => {
      let asked; try { asked = JSON.parse(dec.decode(payload)); } catch { return outcome(true, "the call could not be read"); }
      let out; try { out = await call(String(asked.name), asked.arguments ?? {}); } catch (e) { out = { answer: "refused", reason: String(e?.code ?? e?.message ?? e) }; }
      const refusedByTool = out.answer === "ok" && out.result !== null && typeof out.result === "object" && typeof out.result.error === "string";
      return outcome(out.answer !== "ok" || refusedByTool, out.answer === "ok" ? JSON.stringify(out.result) : `the holospace's kernel answered ${out.answer}${out.reason ? `: ${out.reason}` : ""}`);
    },
    2: async (payload) => {
      const name = dec.decode(payload);
      const { promptName } = await import("../mcp-serve.mjs");
      const s = await skill().catch(() => null);
      const found = Object.entries(s?.files ?? {}).find(([path]) => promptName(path) === name);
      return found ? outcome(false, found[1]) : outcome(true, "");
    },
  };
}

/**
 * MCP's Streamable HTTP on 127.0.0.1; `handle` is mcpServe's. With `core` (a coreHost answer), a request that is not
 * part of an initialize session goes to the UOR core: MCP 2026-07-28, stateless, with the core's own checks of the
 * Origin, the Host, the headers and the parameters. A client that opens with initialize keeps mcpServe's revisions
 * (decision A8's shim). Gives the server.
 */
export function serveHttp({ handle, port, origins = [], log = () => {}, core = null }) {
  const sessions = new Set();
  const server = createServer(async (req, res) => {
    const answer = (status, body, headers = {}) => { res.writeHead(status, { "content-type": "application/json", ...headers }); res.end(body === null ? "" : JSON.stringify(body)); };
    const address = server.address();
    const host = String(req.headers.host ?? "");
    const hostOk = [`127.0.0.1:${address.port}`, `localhost:${address.port}`, `[::1]:${address.port}`].includes(host);
    const origin = req.headers.origin;
    const originOk = origin === undefined || origins.includes(origin) || /^http:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(origin) && hostOk;
    if (!hostOk || !originOk) { log(`refused a request from host ${host || "none"}, origin ${origin ?? "none"}`); return answer(403, { jsonrpc: "2.0", id: null, error: { code: -32000, message: "this server answers only its own loopback address" } }); }
    if (new URL(req.url, "http://x").pathname !== "/mcp") return answer(404, null);
    const session = req.headers["mcp-session-id"];
    const version = req.headers["mcp-protocol-version"];
    if (core && !session && req.method === "POST" && version !== undefined && !["2025-11-25", "2025-06-18", "2025-03-26"].includes(version)) return core(req, res);
    if (req.method === "DELETE") { if (!session || !sessions.has(session)) return answer(404, null); sessions.delete(session); return answer(200, null); }
    if (req.method !== "POST") return answer(405, null, { allow: "POST, DELETE" });
    let size = 0; const chunks = [];
    for await (const chunk of req) { size += chunk.length; if (size > BODY_MOST) return answer(413, null); chunks.push(chunk); }
    let message; try { message = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { return answer(400, { jsonrpc: "2.0", id: null, error: { code: -32700, message: "parse error" } }); }
    if (Array.isArray(message)) return answer(400, { jsonrpc: "2.0", id: null, error: { code: -32600, message: "batches are not answered" } });
    if (message?.method === "initialize") {
      const out = await handle(message);
      const id = randomBytes(16).toString("hex");
      if (out?.result) sessions.add(id);
      return answer(200, out, out?.result ? { "mcp-session-id": id } : {});
    }
    if (!session) return answer(400, { jsonrpc: "2.0", id: message?.id ?? null, error: { code: -32000, message: "a request after initialize carries its Mcp-Session-Id" } });
    if (!sessions.has(session)) return answer(404, { jsonrpc: "2.0", id: message?.id ?? null, error: { code: -32001, message: "no such session" } });
    const out = await handle(message);
    return out === null ? answer(202, null) : answer(200, out);
  });
  server.listen(port, "127.0.0.1", () => log(`hologram-agent: MCP at http://127.0.0.1:${server.address().port}/mcp`));
  return server;
}

/** The pinned UOR core with Hologram's provider: its bytes held to the BLAKE3 label hologram-core.json names. */
export async function openHologramCore({ dir = new URL("./", import.meta.url) } = {}) {
  const pin = JSON.parse(await readFile(new URL("hologram-core.json", dir), "utf8"));
  const bytes = new Uint8Array(await readFile(new URL(pin.wasm, dir)));
  const { labelOf } = await import("../store.mjs");
  if (labelOf(bytes) !== pin.blake3) throw Object.assign(new Error(`${pin.wasm} is not the core hologram-core.json pins`), { code: "core.pin" });
  return (await import("../mcp-core.mjs")).openCore(bytes);
}

/** JSON-RPC over stdio, one message per line. */
export function serveStdio({ handle, input = process.stdin, output = process.stdout }) {
  let pending = "";
  input.setEncoding("utf8");
  input.on("data", async (chunk) => {
    pending += chunk;
    let cut;
    while ((cut = pending.indexOf("\n")) >= 0) {
      const line = pending.slice(0, cut); pending = pending.slice(cut + 1);
      if (!line.trim()) continue;
      let message; try { message = JSON.parse(line); } catch { output.write(`${JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "parse error" } })}\n`); continue; }
      const out = await handle(message);
      if (out) output.write(`${JSON.stringify(out)}\n`);
    }
  });
}

async function main() {
  const argv = process.argv.slice(2);
  const option = (name, fallback) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : fallback; };
  const log = (text) => process.stderr.write(`${text}\n`);
  const dir = resolve(option("--dir", process.cwd()));
  const home = resolve(option("--home", join(homedir(), ".hologram")));
  let runtime;
  try { runtime = await hologramRuntime({ dir, home, allow: option("--allow", "write"), promote: argv.includes("--promote"), log }); }
  catch (e) { log(`hologram-agent: ${e.message}`); process.exit(e.code === "usage" ? 2 : 1); }
  const handle = mcpServe({ name: "hologram-agent", instructions: INSTRUCTIONS, list: runtime.list, call: runtime.call, skill: runtime.skill, resources: [WELCOME] });
  serveStdio({ handle });
  const port = option("--http", null);
  // The UOR core (docs/AGENTS-MCP.md 8c), built from mcp/ and pinned beside this file by its label in hologram-core.json.
  let core = null;
  try { core = await openHologramCore(); } catch (e) { log(`hologram-agent: the UOR core is not served (${e.message}); MCP 2025 revisions only`); }
  const coreAnswer = core ? (await import("./core-host.mjs")).coreHost(core, { log, effects: coreEffects(runtime) }) : null;
  if (port !== null) serveHttp({ handle, port: Number(port), origins: argv.flatMap((a, i) => (a === "--origin" ? [argv[i + 1]] : [])), log, core: coreAnswer });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
