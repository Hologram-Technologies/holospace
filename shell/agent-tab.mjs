// Hologram for an agent, in a browser tab (docs/AGENTS-MCP.md 8e): the agent's own runtime, account and holospaces,
// served to the agent over MCP by the page itself, with no person in the loop and no server of anyone's.
//
// Everything is the tab's: the pinned kernels decide every call; the store is the browser's own (OPFS, else IndexedDB),
// so what the agent made is there when it comes back; its Prism ID (no passkey) is kept in IndexedDB, which holds a
// non-extractable key as a browser holds a person's; the pinned prism-code with Lean's kernel runs in the page; the UOR
// MCP core, built to WebAssembly and pinned by its label, answers MCP 2026-07-28 in the page.
//
// Who asks. Whoever drives this tab (an agent through a browser it controls, or hologram-agent's headless browser) is
// its owner: this page holds no person's account and offers no person's holospace. So the agent keeps its own
// branches (`promote`, the apply word's grant) and its own memories, as a person does in theirs; every call still goes
// to the tool word, every write to the source and door words, and Q's model calls to the model, egress and secret words.
//
// Reached as `hologram.mcp(message)`: one JSON-RPC message in, its answer out. A message that opens with `initialize`
// (MCP 2025 revisions) is answered by mcp-serve.mjs; any other by the core.
import { mcpServe, WELCOME } from "./mcp-serve.mjs";
import { ACCOUNT, PROMOTE, SPACE, coreEffects } from "./agent-surface.mjs";
import { answerMessage, openCore } from "./mcp-core.mjs";
import { appTools, folderFiles } from "./agent-apps.mjs";

const SPACES = "agent-tab/space";
const NAME = /^[a-z0-9][a-z0-9-]{0,62}$/;
const enc = new TextEncoder();
const dec = new TextDecoder();
const DB = "hologram-agent";
const PROVIDERS = Object.freeze({
  anthropic: { host: "api.anthropic.com", route: "/v1/", header: "x-api-key" },
  openai: { host: "api.openai.com", route: "/v1/", header: "authorization", prefix: "Bearer " },
  featherless: { host: "api.featherless.ai", route: "/v1/", header: "authorization", prefix: "Bearer " },
});

/** A key-value store in IndexedDB; null where the browser gives none (the account then lasts as long as the page). */
export function idbKeep(name = DB, { indexedDB = globalThis.indexedDB } = {}) {
  if (!indexedDB) return null;
  const open = () => new Promise((resolve, reject) => { const r = indexedDB.open(name, 1); r.onupgradeneeded = () => r.result.createObjectStore("kv"); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
  const run = async (mode, act) => { const db = await open(); try { return await new Promise((resolve, reject) => { const t = db.transaction("kv", mode); const r = act(t.objectStore("kv")); t.oncomplete = () => resolve(r?.result); t.onerror = () => reject(t.error); }); } finally { db.close(); } };
  return { get: (k) => run("readonly", (s) => s.get(k)), set: (k, v) => run("readwrite", (s) => s.put(v, k)) };
}

/**
 * The agent's Hologram in this page. `open` is openHolospace's options (the page's defaults when absent). `keep` holds
 * the account (idbKeep()); `fetch` is the one model calls go through. Gives { mcp, call, list, ready }.
 */
export async function openAgentTab({ open = {}, keep = idbKeep(), fetch = globalThis.fetch, core: coreBytes = null, host = globalThis.location?.host ?? "localhost" } = {}) {
  const [{ openHolospace, labelOf }, { createVfs }, { openBranch }, { agentTools, mcpToolList }, { prismExec }, { withAgentRun, RUN }, { askAll }] = await Promise.all([
    import("./holospace.mjs"), import("./vfs.mjs"), import("./agent-branch.mjs"), import("./agent-tools.mjs"), import("./agent-prism.mjs"), import("./agent-headless.mjs"), import("./agent-kernel.mjs"),
  ]);
  const h = await openHolospace({ reprove: "pinned", ...open });
  const getBytes = open.fetchBytes ?? (async (url) => { const r = await globalThis.fetch(url); if (!r.ok) throw Object.assign(new Error(`${url} answered ${r.status}`), { code: "load.fetch" }); return new Uint8Array(await r.arrayBuffer()); });
  const kernels = h.kernels, store = h.store;
  const toolchain = h.toolchain(open.toolchain ?? {});
  let account = keep ? await keep.get("account").catch(() => null) : null;
  let model = null; // { provider, model, key }: the agent's own, for this page's life
  const caller = { granted: true, live: true, signed: true, bound: true, scope: "all", allowed: "network", consent: new Set() };
  const decided = async (effect) => (await askAll(kernels, [["tool", { granted: "yes", live: "yes", signed: "yes", bound: "yes", scoped: "yes", effect, allowed: "network", offline: "no", tainted: "no", consent: "none", machine: "no" }]]))[0];
  const fail = (error, message) => ({ answer: "ok", result: { error, message } });

  /** A holospace of the agent's: its files, kept under a tag as a checkpoint record, opened on a branch of its own. */
  async function openSpace(name) {
    const live = createVfs();
    live.fs.mkdir("/workspace", { recursive: true });
    const kept = await store.getTag(SPACES, name);
    if (kept) {
      const record = JSON.parse(dec.decode(await store.getBlob(kept)));
      for (const [path, label] of Object.entries(record.files)) {
        const at = `/workspace/${path}`;
        live.fs.mkdir(at.slice(0, at.lastIndexOf("/")), { recursive: true });
        live.fs.writeFile(at, await store.getBlob(label));
      }
    }
    const branch = await openBranch({ kernels, store, live, session: `tab-${name}` });
    const id = labelOf(enc.encode(`hologram/agent-tab/1 ${name}`)).slice(7);
    const project = await h.project({ files: { "prism.project": enc.encode(`id = "${id}"\n`) } });
    const tools = agentTools({ kernels, branch, store, exec: prismExec({ project, shell: project.shell({ toolchain }), branch }), runMode: "auto" });
    const session = await qSession({ kernels, store, live, branch, tools, model, fetch });
    return { name, live, branch, tools: withAgentRun(tools, session, { kernels }) };
  }
  let space = await openSpace("home");
  if (!(await store.getTag(SPACES, "home"))) await keepSpace();

  /** The branch kept as the holospace's own files: the agent is this tab's owner (the apply word's promote grant). */
  async function keepSpace() {
    const out = await space.branch.promote({ grant: true });
    if (out.answer !== "apply") return out;
    const point = await space.branch.checkpoint(`kept ${space.name}`);
    await store.setTag(SPACES, space.name, point.label);
    return { ...out, label: point.label };
  }

  async function spaceTool({ action, name }) {
    if (action === "list") {
      const said = await decided("read"); if (said !== "ok") return { answer: said };
      return { answer: "ok", result: { open: space.name, spaces: (await store.tagsOf(SPACES)).sort() } };
    }
    if (action !== "open" && action !== "new") return fail("space.action", "action is list, open or new");
    const said = await decided("write"); if (said !== "ok") return { answer: said };
    if (!NAME.test(name ?? "")) return fail("space.name", "a holospace is named in lower-case letters, digits and dashes");
    const exists = Boolean(await store.getTag(SPACES, name));
    if (action === "new" && exists) return fail("space.exists", `${name} already exists`);
    if (action === "open" && !exists) return fail("space.missing", `there is no holospace ${name}`);
    space = await openSpace(name);
    if (action === "new") await keepSpace();
    return { answer: "ok", result: { open: name } };
  }

  async function accountTool({ action, provider, model: modelName, key }) {
    const shown = () => ({ prism: account.prism, device: account.device.id, kind: "agent", kept: keep ? "this browser" : "this page" });
    if (action === "status") return { answer: "ok", result: account ? shown() : { prism: null } };
    const said = await decided("write"); if (said !== "ok") return { answer: said };
    if (action === "model") {
      if (!PROVIDERS[provider] || typeof modelName !== "string" || !modelName || typeof key !== "string" || !key) return fail("account.model", `a model names a provider (${Object.keys(PROVIDERS).join(", ")}), a model and your key for it`);
      model = { provider, model: modelName, key };
      space = await openSpace(space.name);
      return { answer: "ok", result: { provider, model: modelName } };
    }
    if (action !== "create") return fail("account.action", "action is status, create or model");
    if (account) return fail("account.exists", "this browser already holds your account");
    const Prism = await import("./frame/source/identity/prism-id.mjs");
    const { createAgentAccount } = await import("./agent-account.mjs");
    try { account = await createAgentAccount(kernels, Prism); } catch (e) { return fail(e.code ?? "account.refused", e.message); }
    if (keep) await keep.set("account", account);
    return { answer: "ok", result: shown() };
  }

  // Hologram apps, driven as a person drives them (agent-apps.mjs). The Electron host is loaded on first use, from its
  // own folder and not bundled, since it finds its shim files beside itself. Its windows go in the page's #apps.
  let electronHost = null, electronOpen = null;
  const electron = async () => (electronHost ??= await import(/* @vite-ignore */ new URL("./electron/host.mjs", open.base ?? import.meta.url).href));
  const opener = async () => (electronOpen ??= await import(/* @vite-ignore */ new URL("./electron/open-app.mjs", open.base ?? import.meta.url).href));
  const apps = appTools({
    store,
    decided,
    // From the store, else pulled from the Prism registry (open.registry for a test's own; the registry by default).
    launch: async (options) => (await opener()).openByLabel({ ...options, ...(open.registry ? { registry: open.registry } : {}) }),
    storeApp: async (into, files) => (await electron()).storeApp(into, files),
    filesOf: async (dir) => (/(^|\/)\.\.(\/|$)/.test(dir) ? null : folderFiles(space.live.fs, `/workspace/${String(dir).replace(/^\/+|\/+$/g, "")}`)),
    get container() { return globalThis.document?.getElementById("apps") ?? globalThis.document?.body ?? null; },
  });

  let n = 0;
  const list = async () => [...mcpToolList(), RUN, PROMOTE, SPACE, ACCOUNT, ...apps.list];
  async function call(name, args = {}) {
    if (apps.has(name)) return apps.call(name, args);
    if (name === SPACE.name) return spaceTool(args);
    if (name === ACCOUNT.name) return accountTool(args);
    if (name === PROMOTE.name) {
      const said = await decided("write"); if (said !== "ok") return { answer: said };
      const out = await keepSpace();
      return out.answer === "apply" ? { answer: "ok", result: { promoted: out.changes.map((c) => ({ path: c.path, change: c.change })), label: out.label } } : fail("agent.apply", `the apply word answered ${out.answer}`);
    }
    const [out] = await space.tools.call([{ id: `c${n++}`, name, input: args }], caller);
    return out;
  }
  const skill = async () => {
    const files = await toolchain.skill();
    if (!files) return null;
    return { label: labelOf(files.get("SKILL.md")), files: Object.fromEntries([...files].filter(([p]) => p.endsWith(".md")).map(([p, b]) => [p, dec.decode(b)])) };
  };

  // MCP: the 2025 revisions by mcp-serve.mjs; 2026-07-28 by the UOR core, pinned by its label.
  const older = mcpServe({ name: "hologram", instructions: TAB_INSTRUCTIONS, list, call, skill, resources: [WELCOME] });
  let core = null;
  const coreOf = async () => (core ??= (async () => {
    const pin = JSON.parse(dec.decode(await getBytes(new URL("mcp-bridge/hologram-core.json", open.base ?? import.meta.url).href)));
    const bytes = coreBytes ?? await getBytes(new URL(`mcp-bridge/${pin.wasm}`, open.base ?? import.meta.url).href);
    if (labelOf(bytes) !== pin.blake3) throw Object.assign(new Error("the MCP core is not the one hologram-core.json pins"), { code: "core.pin" });
    return openCore(bytes);
  })());
  const state = { key: crypto.getRandomValues(new Uint8Array(32)) };
  const effects = coreEffects({ call, skill, list });
  async function mcp(message) {
    const version = message?.params?._meta?.["io.modelcontextprotocol/protocolVersion"];
    if (message?.method === "initialize" || version === undefined) return older(message);
    return answerMessage(await coreOf(), message, { effects, state, host });
  }
  return Object.freeze({ mcp, call, list, get space() { return space.name; } });
}

export const TAB_INSTRUCTIONS = [
  "This is Hologram, in a browser tab that is yours: your own runtime, holospaces and Prism ID, with no person in the loop. Read the resource hologram://welcome first.",
  "Its apps are Prism apps: LexLean models whose guarantees Lean's kernel proves. Get the prompt `prism`, the Prism skill of the pinned release, before you write a model; or ask Q with agent.run once you have given it a model with account (action model).",
  "You write LexLean modules (.lex.tex) only, in a folder with a prism.toml, on your branch; promote keeps it. Check after every edit with lexlean_check, then prism.check.",
  "You drive Hologram's apps as a person does: app_launch by an app's κ label (or a folder of your holospace), then app_snapshot, app_click and app_type on its windows, app_ipc on its channels. Each runs under its own grant; app_refusals says what it was refused.",
].join("\n\n");

/** Q's session on the agent's own key, sealed in a vault in this page and attached only to its provider's host. */
async function qSession({ kernels, store, live, branch, tools, model, fetch }) {
  const [{ agentSession }, { createVault, memoryStorage }, providers, { createMemo }] = await Promise.all([import("./agent-session.mjs"), import("./agent-vault.mjs"), import("./agent-providers.mjs"), import("./agent-memo.mjs")]);
  const vault = createVault({ kernels, storage: memoryStorage(), fetch });
  let grant = null, provider = null;
  if (model) {
    const p = PROVIDERS[model.provider];
    await vault.grant({ name: model.provider, host: p.host, route: p.route, header: p.header, value: `${p.prefix ?? ""}${model.key}` });
    provider = model.provider === "anthropic" ? providers.anthropic : model.provider === "featherless" ? providers.featherless : providers.openaiCompatible();
    grant = { model: model.model, secret: model.provider, providerClass: "standard" };
  }
  return agentSession({ kernels, vault, store, live, branch, tools, memo: createMemo({ kernels }), session: "q", model: { provider, grant }, settings: { allowed: "write" } });
}
