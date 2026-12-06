// The person's agent settings for a holospace (docs/CURSOR-PARITY.md 1.12, D7): which models may be called, through
// which of the vault's secrets, at which provider class; the pack's privacy class; the class the in-tab agent may
// act at; the daily token budget; the remote MCP servers and the class of each of their tools; the names of the
// vault's grants (never a value).
//
// Kept in the store as one JSON blob under the tag holospace/agent:<space>, written only by the shell's own UI, sent
// nowhere. With no settings there is no grant: no model is called (D7: no AI before the person grants). A setting that
// cannot be read is no setting, never a default.
import { canonical } from "./agent-context.mjs";
import { anthropic, featherless, gemini, openaiCompatible } from "./agent-providers.mjs";
import { localProvider } from "./agent-local-chat.mjs";
import { ipfsApi } from "./prism-ipfs.mjs";
import { githubTarget } from "./prism-github.mjs";

export const SETTINGS_SCHEMA = "holospace/agent-settings/1";
const enc = new TextEncoder();
const dec = new TextDecoder();
const refuse = (code, message) => { throw Object.assign(new Error(message), { code }); };
// "local": the model that runs in this tab (agent-local-chat.mjs), with no key and no provider: its class is "local".
const PROVIDERS = Object.freeze({ anthropic: () => anthropic, openai: () => openaiCompatible(), gemini: () => gemini, featherless: () => featherless, local: localProvider });
const grantOk = (m) => typeof m.model === "string" && m.model && PROVIDERS[m.provider] && (m.provider === "local" ? m.secret === null && m.providerClass === "local" : /^[a-z0-9][a-z0-9-]{0,62}$/.test(m.secret ?? "") && ["standard", "noretention"].includes(m.providerClass));
const CLASSES = ["read", "write", "network"];

/** Settings as the shell's UI gives them, checked; anything else refused before it is kept. */
export function checkSettings(s) {
  if (s?.schema !== SETTINGS_SCHEMA) refuse("agent.settings", "not agent settings");
  if (!Array.isArray(s.models) || !s.models.every(grantOk)) refuse("agent.settings", "a model grant names a model, a provider, a secret and a provider class; the model in the tab names no secret");
  if (!["open", "private", "local"].includes(s.privacy)) refuse("agent.settings", "privacy is open, private or local");
  if (!CLASSES.includes(s.allowed)) refuse("agent.settings", "the agent's class is read, write or network");
  if (!Number.isSafeInteger(s.budget?.perDay) || s.budget.perDay < 0) refuse("agent.settings", "a daily budget in tokens");
  if (s.runMode !== undefined && !["ask", "allowlist", "auto", "everything"].includes(s.runMode)) refuse("agent.settings", "the run mode is ask, allowlist, auto or everything");
  // The person's Linux machine (agent-machine.mjs): given to Q and the person's agents only by this yes; unset is not given.
  if (s.machine !== undefined && typeof s.machine !== "boolean") refuse("agent.settings", "the machine is given or not");
  if (!Array.isArray(s.allowlist ?? []) || !(s.allowlist ?? []).every((c) => /^[A-Za-z0-9._-]{1,64}$/.test(c))) refuse("agent.settings", "the allowlist holds command names");
  if (!Array.isArray(s.secrets ?? []) || !(s.secrets ?? []).every((n) => /^[a-z0-9][a-z0-9-]{0,62}$/.test(n))) refuse("agent.settings", "the vault's names are short lower-case names");
  if (!Array.isArray(s.mcp ?? []) || !(s.mcp ?? []).every((m) => typeof m.name === "string" && typeof m.url === "string" && typeof m.grant === "string" && Object.values(m.classes ?? {}).every((c) => CLASSES.includes(c)))) refuse("agent.settings", "an MCP server names its URL, its grant and its tools' classes");
  // @web and @docs (agent-web.mjs): the hosts the person granted for pages, and docs pages by name; HTTPS only.
  const host = (h) => typeof h === "string" && /^[a-z0-9.-]+(:\d{1,5})?$/i.test(h);
  const https = (u) => { try { return new URL(u).protocol === "https:"; } catch { return false; } };
  if (s.web?.search !== undefined && !(["tavily", "exa"].includes(s.web.search.provider) && /^[a-z0-9][a-z0-9-]{0,62}$/.test(s.web.search.secret ?? ""))) refuse("agent.settings", "web search names a provider (tavily or exa) and the name of its key");
  if (s.web !== undefined && (typeof s.web !== "object" || !(s.web.hosts ?? []).every(host) || !(s.web.docs ?? []).every((d) => typeof d.name === "string" && /^[A-Za-z0-9 ._-]{1,64}$/.test(d.name) && https(d.url)))) refuse("agent.settings", "web names granted hosts and docs pages by name and HTTPS address");
  // Who may sign a team policy for this holospace (agent-policy.mjs, D14): Prism IDs the person accepted, and those revoked.
  const ids = (list) => Array.isArray(list ?? []) && (list ?? []).every((id) => typeof id === "string" && /^[A-Za-z0-9:._-]{8,200}$/.test(id));
  if (s.team !== undefined && (typeof s.team !== "object" || s.team === null || !ids(s.team.signers) || !ids(s.team.revoked))) refuse("agent.settings", "team names the Prism IDs that may sign its policy, and those revoked");
  // Where share publishes (prism-ipfs.mjs, D10): the person's own IPFS node, by its API origin.
  // Whether the person trusts this project's own skills and custom agents (agent-extend.mjs): unset is not trusted.
  if (s.trust !== undefined && s.trust !== "granted" && s.trust !== "not") refuse("agent.settings", "trust is granted or not");
  // Self-improvement (HK-93's standing yes): a learned skill measured better on held-out tasks is kept without a click.
  if (s.selfImprove !== undefined && typeof s.selfImprove !== "boolean") refuse("agent.settings", "self-improvement is on or off");
  // Skills the person added from the catalogue (agent-catalogue.mjs): each pinned, its text kept in the store by label.
  if (s.skills !== undefined && !(Array.isArray(s.skills) && s.skills.every((k) => /^[A-Za-z0-9._-]{1,80}$/.test(k?.name ?? "") && /^blake3:[0-9a-f]{64}$/.test(k?.label ?? "") && /^[0-9a-f]{40}$/.test(k?.commit ?? "") && typeof k.repo === "string" && typeof k.path === "string"))) refuse("agent.settings", "a skill added is named, pinned by commit and kept by label");
  // The person's plugins (agent-plugins.mjs): each a holo's label they said yes to, by name.
  if (s.plugins !== undefined && !(Array.isArray(s.plugins) && s.plugins.every((r) => /^blake3:[0-9a-f]{64}$/.test(r?.label ?? "") && /^[a-z][a-z0-9-]{0,47}$/.test(r?.name ?? "") && r.consent === true))) refuse("agent.settings", "plugins name each holo by its label and name, with the person's yes");
  if (s.publish !== undefined) { try { if (typeof s.publish !== "object" || Object.keys(s.publish).some((k) => !["ipfs", "github", "secret"].includes(k)) || (s.publish.ipfs !== undefined && ipfsApi(s.publish.ipfs) !== s.publish.ipfs)
    || (s.publish.github !== undefined && (githubTarget(s.publish.github) === null || !/^[a-z0-9][a-z0-9-]{0,62}$/.test(s.publish.secret ?? ""))) || (s.publish.ipfs !== undefined && s.publish.github !== undefined)) throw 0; } catch { refuse("agent.settings", "publish names one place: an IPFS node's API (http://127.0.0.1:<port>, or https://<host>), or a GitHub repository (owner/repo) and the name of its token"); } }
  return s;
}

const repositoryOf = (space) => { if (!/^blake3:[0-9a-f]{64}$/.test(space ?? "")) refuse("agent.space", "a holospace is named by its κ"); return "holospace/agent"; };
const tagOf = (space) => space.slice("blake3:".length);

export async function writeSettings(store, space, settings) {
  const { label } = await store.putBlob(enc.encode(canonical(checkSettings(settings))));
  await store.setTag(repositoryOf(space), tagOf(space), label);
  return label;
}

/** The settings, or null when there are none or they cannot be read as settings (never a default). */
export async function readSettings(store, space) {
  const label = await store.getTag(repositoryOf(space), tagOf(space));
  if (!label) return null;
  try { return checkSettings(JSON.parse(dec.decode(await store.getBlob(label)))); } catch { return null; }
}

/** The grant for `model`, with its provider adapter, or null. */
export function grantFor(settings, model) {
  const m = settings?.models?.find((x) => x.model === model);
  return m ? { grant: { model: m.model, secret: m.secret, providerClass: m.providerClass }, provider: PROVIDERS[m.provider]() } : null;
}

/** A day's budget: { left } for callModel, spent as calls report usage; a new day starts full. Kept in memory. */
export function dailyBudget(settings, { now = () => Date.now() } = {}) {
  let day = Math.floor(now() / 86400000), used = 0;
  return {
    get left() { const d = Math.floor(now() / 86400000); if (d !== day) { day = d; used = 0; } return Math.max(0, (settings?.budget?.perDay ?? 0) - used); },
    set left(v) { used = (settings?.budget?.perDay ?? 0) - v; },
  };
}

/**
 * A project's `.cursor/mcp.json` (Cursor's format: { mcpServers: { name: { url, headers } | { command, args } } }) as
 * servers the person may add: remote ones over HTTPS, each still added and classed by the person in the shell's AI
 * settings; local ones (a command to start) cannot run in a browser and are listed so the person can reach them
 * through holospace-mcp-bridge instead. Nothing here grants anything.
 */
export function cursorMcpServers(text) {
  let parsed;
  try { parsed = JSON.parse(text); } catch { return { remote: [], local: [], refused: ["mcp.json is not JSON"] }; }
  const remote = [], local = [], refused = [];
  for (const [name, s] of Object.entries(parsed?.mcpServers ?? {})) {
    const clean = String(name).toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 30);
    if (typeof s?.url === "string") {
      let url; try { url = new URL(s.url); } catch { refused.push(`${name}: not an address`); continue; }
      if (url.protocol !== "https:") { refused.push(`${name}: only HTTPS servers are reached from a browser`); continue; }
      remote.push({ name: clean, url: url.href, headers: Object.keys(s.headers ?? {}) });
    } else if (typeof s?.command === "string") local.push({ name: clean, command: [s.command, ...(Array.isArray(s.args) ? s.args : [])].join(" ") });
    else refused.push(`${name}: neither a url nor a command`);
  }
  return { remote, local, refused };
}

/**
 * The person's answer to "trust this project?", kept in the project's agent settings: a yes also carries the
 * project's .cursor/mcp.json servers in (adoptCursorServers), granted nothing. Gives "granted", "not", or null for a
 * project with no settings to keep it in. `h` is the opened holospace and `space` the project.
 */
export function trustSetter(h, space) {
  return async (yes) => {
    const own = await readSettings(h.store, space.id);
    if (!own) return null;
    let next = { ...own, trust: yes ? "granted" : "not" };
    if (yes) {
      const text = await space.workspace.readFile(".cursor/mcp.json").then((b) => new TextDecoder().decode(b), () => null);
      if (text !== null) next = adoptCursorServers(next, text).settings;
    }
    await writeSettings(h.store, space.id, next);
    return next.trust;
  };
}

/**
 * A project's .cursor/mcp.json carried into its agent settings, once the person trusts the project: each remote
 * server is added as a link adds one (agent-link.mjs): with no grant and no tool classed, so each of its tools is
 * refused or asked until the person classes it; with no header (it may hold a secret), and no name, password, query
 * or fragment in its address. A name already there is left as it is. Gives { settings, added, local, refused }.
 */
export function adoptCursorServers(settings, text) {
  const found = cursorMcpServers(text);
  const have = new Set((settings.mcp ?? []).map((m) => m.name));
  const added = [], refused = [...found.refused];
  for (const s of found.remote) {
    if (!s.name || have.has(s.name)) continue;
    const url = new URL(s.url);
    if (url.username !== "" || url.password !== "") { refused.push(`${s.name}: an address carries no name or password`); continue; }
    url.search = ""; url.hash = "";
    added.push({ name: s.name, url: url.href, grant: "", classes: {}, tools: [] });
    have.add(s.name);
  }
  return { settings: added.length ? { ...settings, mcp: [...(settings.mcp ?? []), ...added] } : settings, added: added.map((a) => a.name), local: found.local.map((l) => l.name), refused };
}
