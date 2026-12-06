#!/usr/bin/env node
// hologram-agent (docs/AGENTS-MCP.md section 5, Phase 2): Hologram for an agent, as one command the agent runs on its
// own machine. It runs Hologram's runtime in this process (the kernels, the store, the agent's branch, the pinned
// prism-code with Lean's kernel) over a folder, and serves it over MCP: on stdio, and with --http on 127.0.0.1 only.
// No server of anyone's is started or reached, except npm's registry, from which the pinned toolchain is fetched once
// by label and kept (the tab fetches the same files the same way).
//
//   hologram-agent [--site <url>] [--engine chromium|firefox|webkit] [--http <port>]     the agent's Hologram in a browser tab
//   hologram-agent --node [--dir <folder>] [--home <folder>] [--allow read|write|network] [--promote] [--http <port>] [--origin <origin>]...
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
import { realpathSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { mcpServe, WELCOME } from "../mcp-serve.mjs";
import { ACCOUNT, PROMOTE, SPACE, coreEffects } from "../agent-surface.mjs";
export { ACCOUNT, PROMOTE, SPACE, coreEffects };

const SHELL = new URL("../", import.meta.url);
const FILE_MOST = 4 << 20;
const BODY_MOST = 16 << 20;
const CLASSES = ["read", "write", "network"];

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
export async function hologramRuntime({ dir, home, allow = "write", promote = false, model = null, fetch: fetchModel = globalThis.fetch, log = () => {} }) {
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
  // Q (decision A6): on the model the agent grants with its own key, in this process only. agent.run runs Q on a goal on
  // this runtime's branch, every model call decided by the model word and every tool by the tool word, as in a tab;
  // the session continues from one call to the next. With no model granted, Q's calls are refused by the model word (D7).
  const { withAgentRun, RUN } = await import("../agent-headless.mjs");
  const session = await qSession({ kernels: h.kernels, store: h.store, live, branch, tools, model, fetch: fetchModel });
  const qTools = withAgentRun(tools, session, { kernels: h.kernels });
  const { askAll } = await import("../agent-kernel.mjs");
  const { mcpToolList } = await import("../agent-tools.mjs");
  // promote: the tool word decides it as a write, then the apply word with the owner's grant; each change the branch
  // promoted is then written to the folder (or removed), and nothing else is.
  const promoteTool = async () => {
    const [said] = await askAll(h.kernels, [["tool", { granted: "yes", live: "yes", signed: "yes", bound: "yes", scoped: "yes", effect: "write", allowed: allow, offline: "no", tainted: "no", consent: "none", machine: "no" }]]);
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
    list: async () => [...mcpToolList(), RUN, ...(promote ? [PROMOTE] : [])],
    call: async (name, args) => {
      if (name === PROMOTE.name && promote) return promoteTool();
      const [out] = await qTools.call([{ id: `c${n++}`, name, input: args }], caller);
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

/** The providers Q may be given, by the name `--model <provider>:<model>` uses, and where each key comes from. */
export const MODEL_PROVIDERS = Object.freeze({
  anthropic: { env: "ANTHROPIC_API_KEY", host: "api.anthropic.com", route: "/v1/", header: "x-api-key" },
  openai: { env: "OPENAI_API_KEY", host: "api.openai.com", route: "/v1/", header: "authorization", prefix: "Bearer " },
  featherless: { env: "FEATHERLESS_API_KEY", host: "api.featherless.ai", route: "/v1/", header: "authorization", prefix: "Bearer " },
});

/**
 * Q's session over the runtime's branch. `model` is { provider, model, key } or null. The key is sealed in a vault held
 * in this process, attached only to its provider's host by the secret and egress words, and never written anywhere.
 */
async function qSession({ kernels, store, live, branch, tools, model, fetch }) {
  const [{ agentSession }, { createVault, memoryStorage }, providers, { createMemo }] = await Promise.all([import("../agent-session.mjs"), import("../agent-vault.mjs"), import("../agent-providers.mjs"), import("../agent-memo.mjs")]);
  const vault = createVault({ kernels, storage: memoryStorage(), fetch });
  let grant = null, provider = null;
  if (model) {
    const p = MODEL_PROVIDERS[model.provider];
    if (!p || typeof model.model !== "string" || !model.model || typeof model.key !== "string" || !model.key) throw Object.assign(new Error(`--model names one of ${Object.keys(MODEL_PROVIDERS).join(", ")} and a model, with its key in the environment`), { code: "usage" });
    await vault.grant({ name: model.provider, host: p.host, route: p.route, header: p.header, value: `${p.prefix ?? ""}${model.key}` });
    provider = model.provider === "anthropic" ? providers.anthropic : model.provider === "featherless" ? providers.featherless : providers.openaiCompatible();
    grant = { model: model.model, secret: model.provider, providerClass: "standard" };
  }
  return agentSession({ kernels, vault, store, live, branch, tools, memo: createMemo({ kernels }), session: "q", model: { provider, grant }, settings: { allowed: "write" } });
}

/**
 * Hologram for an agent: a runtime over the folder it opened, the agent's own holospaces under its home, and its
 * account. Adds two tools to the runtime's, each decided by the tool word: `space` (list the holospaces, open one, or
 * make a new one) and `account` (the agent's Prism ID: its status, or make it, by the account word, HK-94).
 * The account lasts as long as this process: Prism ID keeps a device's keys non-extractable, so outside a browser they
 * cannot be kept on disk (docs/AGENTS-MCP.md 8d).
 */
export async function hologramAgent({ dir, home, allow = "write", promote = false, model = null, fetch, log = () => {} }) {
  const spaces = join(home, "spaces");
  let current = { name: "here", dir: resolve(dir) };
  let rt = await hologramRuntime({ dir: current.dir, home, allow, promote, model, fetch, log });
  let account = null;
  const { askAll } = await import("../agent-kernel.mjs");
  const decided = async (effect) => (await askAll(rt.kernels, [["tool", { granted: "yes", live: "yes", signed: "yes", bound: "yes", scoped: "yes", effect, allowed: allow, offline: "no", tainted: "no", consent: "none", machine: "no" }]]))[0];
  const named = (name) => typeof name === "string" && /^[a-z0-9][a-z0-9-]{0,62}$/.test(name);
  const fail = (error, message) => ({ answer: "ok", result: { error, message } });
  async function space({ action, name }) {
    if (action === "list") {
      if ((await decided("read")) !== "ok") return { answer: await decided("read") };
      const mine = await readdir(spaces, { withFileTypes: true }).catch(() => []);
      return { answer: "ok", result: { open: current.name, spaces: ["here", ...mine.filter((e) => e.isDirectory()).map((e) => e.name).sort()] } };
    }
    if (action !== "open" && action !== "new") return fail("space.action", "action is list, open or new");
    const said = await decided("write");
    if (said !== "ok") return { answer: said };
    if (name !== "here" && !named(name)) return fail("space.name", "a holospace is named in lower-case letters, digits and dashes");
    const at = name === "here" ? resolve(dir) : join(spaces, name);
    if (action === "new") { if (name === "here" || await stat(at).then(() => true, () => false)) return fail("space.exists", `${name} already exists`); await mkdir(at, { recursive: true }); }
    else if (!(await stat(at).then((s) => s.isDirectory(), () => false))) return fail("space.missing", `there is no holospace ${name}`);
    rt = await hologramRuntime({ dir: at, home, allow, promote, model, fetch, log });
    current = { name, dir: at };
    return { answer: "ok", result: { open: name } };
  }
  async function accountTool({ action }) {
    if (action === "status") return { answer: "ok", result: account ? { prism: account.prism, device: account.device.id, kind: "agent", lasts: "this process" } : { prism: null } };
    if (action !== "create") return fail("account.action", "action is status or create");
    const said = await decided("write");
    if (said !== "ok") return { answer: said };
    if (account) return fail("account.exists", "this runtime already holds an account");
    const Prism = await import("../frame/source/identity/prism-id.mjs");
    const { createAgentAccount } = await import("../agent-account.mjs");
    try { account = await createAgentAccount(rt.kernels, Prism); } catch (e) { return fail(e.code ?? "account.refused", e.message); }
    return { answer: "ok", result: { prism: account.prism, device: account.device.id, kind: "agent", lasts: "this process" } };
  }
  return {
    get runtime() { return rt; },
    list: async () => [...await rt.list(), SPACE, ACCOUNT],
    call: async (name, args) => (name === SPACE.name ? space(args ?? {}) : name === ACCOUNT.name ? accountTool(args ?? {}) : rt.call(name, args)),
    skill: () => rt.skill(),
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
  // Messages are answered one after another, in the order they came; `drained()` is when every one read so far is.
  let last = Promise.resolve();
  const answer = async (line) => {
    let message; try { message = JSON.parse(line); } catch { output.write(`${JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "parse error" } })}\n`); return; }
    const out = await handle(message);
    if (out) output.write(`${JSON.stringify(out)}\n`);
  };
  input.setEncoding("utf8");
  input.on("data", (chunk) => {
    pending += chunk;
    let cut;
    while ((cut = pending.indexOf("\n")) >= 0) {
      const line = pending.slice(0, cut); pending = pending.slice(cut + 1);
      if (line.trim()) last = last.then(() => answer(line)).catch(() => {});
    }
  });
  return { drained: () => last };
}

/**
 * The agent's Hologram in a browser tab, for an agent that has no browser of its own (docs/AGENTS-MCP.md 8e): a
 * headless browser opens `site`/agent.html with a profile kept under `home`, so the tab's store and the agent's Prism ID
 * are there the next time, and each message is handed to the tab's `hologram.mcp`. Everything is decided in the tab;
 * this only carries messages. Playwright drives the browser: the package `playwright`, or `PLAYWRIGHT_MODULE`.
 */
export async function browserRelay({ site = "https://gethologram.ai", home, engine = "chromium", log = () => {} }) {
  let playwright;
  try { playwright = await import(process.env.PLAYWRIGHT_MODULE ? pathToFileURL(process.env.PLAYWRIGHT_MODULE).href : "playwright"); }
  catch { throw Object.assign(new Error("a headless browser is needed: npm i -g playwright && npx playwright install chromium (or run with --node)"), { code: "usage" }); }
  const browser = playwright[engine] ?? playwright.default?.[engine];
  if (!browser) throw Object.assign(new Error(`--engine is chromium, firefox or webkit, not ${engine}`), { code: "usage" });
  // The command owns its signals (main): Playwright's own handlers close the browser but leave this process running.
  // HOLOGRAM_CHROMIUM_ARGS: extra switches where the host needs them, e.g. --disable-dev-shm-usage in a container
  // whose /dev/shm is small (a proof aborts in 64 MB).
  const args = engine === "chromium" ? String(process.env.HOLOGRAM_CHROMIUM_ARGS ?? "").split(/\s+/).filter(Boolean) : [];
  const context = await browser.launchPersistentContext(join(home, "browser", engine), { headless: true, args, handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false });
  const page = context.pages()[0] ?? await context.newPage();
  page.on("pageerror", (e) => log(`hologram-agent: the tab: ${e}`));
  const t0 = Date.now();
  await page.goto(new URL("agent.html", site.endsWith("/") ? site : `${site}/`).href);
  await page.waitForFunction(() => globalThis.hologram?.ready !== undefined, null, { timeout: 60_000 });
  await page.waitForFunction(() => hologram.ready.then(() => true), null, { timeout: 60_000 });
  log(`hologram-agent: Hologram is open in a ${engine} tab at ${site} (${Date.now() - t0} ms)`);
  return { mcp: (message) => page.evaluate((m) => hologram.mcp(m), message), close: () => context.close() };
}

async function main() {
  const argv = process.argv.slice(2);
  const option = (name, fallback) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : fallback; };
  const log = (text) => process.stderr.write(`${text}\n`);
  const dir = resolve(option("--dir", process.cwd()));
  const home = resolve(option("--home", join(homedir(), ".hologram")));
  // --model <provider>:<model>, the key from the provider's variable in the environment (MODEL_PROVIDERS): the agent's own.
  const asked = option("--model", null);
  const model = asked ? (() => { const [provider, ...rest] = asked.split(":"); return { provider, model: rest.join(":"), key: process.env[MODEL_PROVIDERS[provider]?.env ?? ""] ?? "" }; })() : null;
  // The agent's Hologram is a browser tab (the default), or with --node this process.
  if (!argv.includes("--node")) {
    let tab;
    try { tab = await browserRelay({ site: option("--site", "https://gethologram.ai"), home, engine: option("--engine", "chromium"), log }); }
    catch (e) { log(`hologram-agent: ${e.message}`); process.exit(e.code === "usage" ? 2 : 1); }
    const stdio = serveStdio({ handle: tab.mcp });
    const port = option("--http", null);
    // Stopped as MCP's stdio transport stops a server: stdin closed (unless it also serves HTTP), then SIGTERM. The
    // browser is closed first, so its profile, and the Prism ID in it, is free for the next start.
    let closing = null;
    const stop = () => (closing ??= tab.close().catch(() => {}).finally(() => process.exit(0)));
    for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(signal, stop);
    if (port === null) process.stdin.on("end", () => stdio.drained().then(stop));
    if (port !== null) {
      const relay = async (req, res) => {
        const chunks = []; for await (const c of req) chunks.push(c);
        let message; try { message = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { res.writeHead(400, { "content-type": "application/json" }); res.end(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "parse error" } })); return; }
        const out = await tab.mcp(message);
        if (out === null) { res.writeHead(202); res.end(); return; }
        res.writeHead(out.error && out.error.code === -32602 ? 400 : 200, { "content-type": "application/json" }); res.end(JSON.stringify(out));
      };
      serveHttp({ handle: tab.mcp, port: Number(port), origins: argv.flatMap((a, i) => (a === "--origin" ? [argv[i + 1]] : [])), log, core: relay });
    }
    return;
  }
  let runtime;
  try { runtime = await hologramAgent({ dir, home, allow: option("--allow", "write"), promote: argv.includes("--promote"), model, log }); }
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

// Run as a command: directly, or through npm's bin link, which is a symbolic link on Linux and macOS.
if (process.argv[1] && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))) main();
