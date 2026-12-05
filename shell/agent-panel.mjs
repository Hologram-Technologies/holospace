// The person's AI settings in the shell's own page (docs/CURSOR-PARITY.md 1.2, 1.11, 1.12; D7, D9): the one place a
// key is given, a model granted, a budget set and a remote MCP server's tools classed.
//
// It runs on the shell's page, never in Prism IDE or an app's View (other origins, D9). A key typed here goes straight
// to the secret worker (agent-secrets.mjs), sealed there; the field is cleared at once, and no key is ever shown
// again or read back. What the panel keeps is the settings (agent-grants.mjs): model grants, privacy class, the
// agent's effect class, the daily budget, MCP servers and their tools' classes, and the names of the vault's grants.
// Every element is made with createElement and textContent: no markup is written, so Trusted Types have nothing to
// check here. Nothing here decides: the agent kernel decides each call made with these settings.
import { SETTINGS_SCHEMA, readSettings, writeSettings } from "./agent-grants.mjs";
import { SEARCH } from "./agent-search.mjs";
import { remoteMcp } from "./agent-mcp-client.mjs";
import { ipfsApi } from "./prism-ipfs.mjs";
import { githubTarget } from "./prism-github.mjs";
import { BRIDGE_PORT } from "./agent-bridge.mjs";
import { renderSurface } from "./surface-render.mjs";
import { SURFACES } from "./ui-surfaces.mjs";
import { LOCAL_CHAT } from "./agent-local-chat.mjs";
import { labelOf } from "./store.mjs";
export { secrets as secretsOf } from "./agent-secrets.mjs";
export { bridgeLink } from "./agent-bridge.mjs";

/**
 * Where each provider's key goes (its host, header and prefix), and the models offered as the person types one (any
 * other name may still be typed). Featherless's are those its /v1/models listed on 2026-12-04 with tool use and at
 * least 32K tokens of context, the ones an agent loop can drive, fastest first as measured in Hologram that day
 * (GLM-5.3-Flash about 2 s to first text, Qwen3-Coder-Next about 3 s, GLM-5.3 about 21 s: docs/AGENTS-INSIDE.md).
 */
export const PROVIDERS = Object.freeze({
  anthropic: { label: "Anthropic", host: "api.anthropic.com", route: "/v1/", header: "x-api-key", prefix: "", models: ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"] },
  openai: { label: "OpenAI", host: "api.openai.com", route: "/v1/", header: "authorization", prefix: "Bearer ", models: [] },
  gemini: { label: "Google Gemini", host: "generativelanguage.googleapis.com", route: "/v1beta/", header: "x-goog-api-key", prefix: "", models: [] },
  featherless: { label: "Featherless (open models)", host: "api.featherless.ai", route: "/v1/", header: "authorization", prefix: "Bearer ", models: ["zai-org/GLM-5.3-Flash", "Qwen/Qwen3-Coder-Next", "zai-org/GLM-5.3", "moonshotai/Kimi-K3", "MiniMaxAI/MiniMax-M3.1-Flash"] },
  // The model that runs in this tab (agent-local-chat.mjs): no key, no host; granting it is the yes to fetch it once.
  local: { label: "In this tab, no key", local: true, models: [LOCAL_CHAT.model] },
});
/** The provider whose key this plainly is, by the prefix each writes its keys with, or null where it is not plain. */
const KEY_PREFIXES = Object.freeze([["anthropic", /^sk-ant-/], ["featherless", /^rc_[0-9a-f]{16,}$/], ["gemini", /^AIza/], ["openai", /^sk-proj-/]]);
export const keyOwner = (key) => KEY_PREFIXES.find(([, shape]) => shape.test(String(key).trim()))?.[0] ?? null;
/** The providers a key is sealed for: every one but the model in the tab, which needs none. */
export const KEYED = Object.freeze(Object.keys(PROVIDERS).filter((name) => !PROVIDERS[name].local));
const CLASSES = [["read", "read only"], ["write", "write the workspace"], ["network", "reach the network"]];
/** Cursor's run modes, by the names the exec word takes (agent-grants.mjs holds the setting to these four). */
const RUN_MODES = [["ask", "only when you say Run"], ["allowlist", "at once when listed below; else ask"], ["auto", "at once while off the network; else ask"], ["everything", "at once, always"]];
export const EMPTY = Object.freeze({ schema: SETTINGS_SCHEMA, models: [], privacy: "private", allowed: "write", budget: { perDay: 200000 }, mcp: [], secrets: [] });

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === "on") for (const [type, fn] of Object.entries(v)) node.addEventListener(type, fn);
    else if (k === "text") node.textContent = v;
    else if (k in node && k !== "list") node[k] = v;
    else node.setAttribute(k, v);
  }
  for (const c of children.flat()) if (c != null) node.append(c);
  return node;
}
const select = (id, options, value) => el("select", { id }, options.map(([v, t]) => el("option", { value: v, text: t, selected: v === value })));
const field = (id, label, input) => el("label", { for: id, class: "agent-field" }, el("span", { text: label }), input);
const nameOf = (text) => String(text ?? "").toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 62) || "key";

/**
 * Builds the panel into `root`. `secrets` is the secret worker's client; `store` this browser's store; `space` the
 * holospace's κ the settings are for. `fetchTools(server)` is how a remote server is reached (remoteMcp over the
 * vault by default). Gives { settings(), refresh() }.
 */
export async function agentPanel({ root, secrets, store, space, connect = (server) => remoteMcp({ vault: secrets, server }), bridge = null, surface = SURFACES.AiSettingsSurface, plugins = null, kit = null, catalogue = null, addSkill = null }) {
  let settings = (await readSettings(store, space)) ?? structuredClone(EMPTY);
  // The screen and its forms are Hologram's interface model (ui/app/src/AiSettingsSurface.lex.tex, projected into
  // ui-surfaces.mjs): words, sections in Cursor's order (Agents, Models, Customize, as the installed app showed them on
  // 2026-12-03: docs/cursor-parity-sources/cursor-ux.md section 9; Publishing is Holospace's own), every field, label,
  // choice and button. This module answers them: a form's submit, a choice's change, a button's request line, each by
  // the control's id, delegated from the root so a redraw of the model never loses an answer. It draws only what the
  // model does not hold yet, into the model's regions: the lists of what the person granted, the status line, the
  // suggestions for a model's name, and the bridge's pairing.
  const $ = (id) => root.querySelector(`#${id}`);
  const value = (id) => $(id)?.value ?? "";
  const status = el("p", { id: "agent-status", role: "status" });
  const tell = (text) => { status.textContent = text; };
  let keeping = Promise.resolve(); // the settings' writes, one after another
  const save = async (next, said, { repaint = true } = {}) => {
    // The plugins' records are the registry's (it writes them as each is added or removed): a save here keeps them.
    if (plugins) next = { ...next, plugins: plugins.records().map((r) => ({ label: r.label, name: r.name, consent: true })) };
    try { await writeSettings(store, space, next); settings = next; tell(said); if (repaint) paint(); } catch (error) { tell(`Not saved: ${error?.message ?? error}`); }
  };
  const keyList = el("ul", { id: "agent-keys" });
  const modelList = el("ul", { id: "agent-models" });
  const modelSuggest = el("datalist", { id: "agent-model-suggest" });
  const mcpList = el("div", { id: "agent-mcp" });
  const webList = el("ul", { id: "agent-web" });
  const ipfsNow = el("p", { id: "agent-ipfs-now" });
  // Plugins (agent-plugins.mjs): each a proved Prism app; installing it is its proof, what it asks for, and the
  // person's yes, which pressing Add is. The list says what each offers, and Remove forgets it.
  const pluginList = el("ul", { id: "agent-plugins" });
  // Skills (agent-catalogue.mjs): one search over Skillz and the Hermes Agent marketplace; each result says where it
  // runs, and a skill that runs here is added in one click (pinned, held to its blob, kept as the extend word answers).
  const skillResults = el("ul", { id: "agent-skill-results" });
  const skillList = el("ul", { id: "agent-skills" });
  const paintSkills = () => skillList.replaceChildren(...(settings.skills ?? []).map((k) => el("li", {}, el("span", { text: `${k.name}: ${k.description ?? ""} (${k.repo} at ${k.commit.slice(0, 7)})` }),
    el("button", { type: "button", text: "Remove", "data-skill": k.name, on: { click: () => save({ ...settings, skills: (settings.skills ?? []).filter((x) => x.name !== k.name) }, `${k.name} removed: Q no longer reads it.`) } }))));
  const pluginFile = el("input", { type: "file", accept: ".holo", id: "agent-plugin-file", hidden: true, on: { change: async () => { const f = pluginFile.files?.[0]; pluginFile.value = ""; if (f) await installPlugin(new Uint8Array(await f.arrayBuffer()), f.name); } } });
  const installPlugin = async (bytes, name) => {
    if (!plugins) return tell("Plugins are not open on this page.");
    tell(`Checking ${name}: it must verify, with every vector replayed…`);
    const out = await plugins.install(bytes, { origin: "user", consent: true }).catch((error) => ({ answer: "refuse", why: String(error?.message ?? error) }));
    if (out.answer === "load") tell(`${out.manifest.name} is installed: ${out.manifest.tools.map((t) => `${t.name} (${t.class})`).join(", ")}. Q may call them from its next request.`);
    else tell(`Not installed (the extend word answered ${out.answer})${out.why ? `: ${out.why}` : ""}.`);
    await paintPlugins();
  };
  const paintPlugins = async () => {
    const list = plugins ? await plugins.list() : [];
    pluginList.replaceChildren(...list.map((p) => el("li", {}, el("span", { text: p.manifest ? `${p.name}: ${p.manifest.tools.map((t) => `${t.name} (${t.class})`).join(", ")}` : `${p.name}: ${p.error}` }),
      el("button", { type: "button", text: "Remove", "data-plugin": p.name, on: { click: async () => { await plugins.remove(p.label); tell(`${p.name} removed: Q no longer has its tools.`); await paintPlugins(); } } }))));
  };
  let nextKey = null;

  // Choosing a provider offers its models and picks the key kept under its name, when there is one: as Cursor's
  // model picker, a model is one choice and a click.
  const offer = () => {
    const p = PROVIDERS[value("agent-model-provider")] ?? PROVIDERS.anthropic;
    modelSuggest.replaceChildren(...p.models.map((m) => el("option", { value: m })));
    $("agent-model-id")?.setAttribute("placeholder", p.models[0] ?? "model name");
    if ((settings.secrets ?? []).includes(value("agent-model-provider")) && $("agent-model-key")) $("agent-model-key").value = value("agent-model-provider");
    // The model in the tab is one model, with no key and no provider class to choose.
    if (p.local && $("agent-model-id")) $("agent-model-id").value = p.models[0];
  };

  const submit = {
    // Keys: given once, sealed in the secret worker, listed by name and host only.
    "agent-key-form": async () => {
      const provider = value("agent-key-provider"), p = PROVIDERS[provider];
      const name = nameOf(value("agent-key-name") || provider);
      const typed = value("agent-key-value");
      $("agent-key-value").value = ""; // the key leaves the page's field at once, whatever happens next
      if (!typed) return tell("Not kept: no key was typed.");
      // A key that is plainly another provider's (each writes its keys with a prefix of its own) is not sealed for this
      // one, where it would be sent to the wrong host and never work. Found in the built-in browser: a Featherless key
      // pasted while the form still said Anthropic was sealed as "anthropic".
      const owner = keyOwner(typed);
      if (owner && owner !== provider) return tell(`Not kept: that looks like a ${PROVIDERS[owner].label} key, and the provider chosen is ${p.label}. Choose ${PROVIDERS[owner].label} and paste it again.`);
      try {
        await secrets.grant({ name, host: p.host, route: p.route, header: p.header, prefix: p.prefix, value: typed });
        // The model form turns to the provider just keyed, so its models are offered next.
        $("agent-model-provider").value = provider; nextKey = name;
        await save({ ...settings, secrets: [...new Set([...(settings.secrets ?? []), name])] }, `Kept sealed as ${name}, for ${p.host} only. It is never shown again.`);
      } catch (error) { tell(`Not kept: ${error?.message ?? error}`); }
    },
    // Models: which may be called, through which key, at which provider class.
    "agent-model-form": async () => {
      const model = value("agent-model-id").trim();
      if (PROVIDERS[value("agent-model-provider")]?.local) {
        const others = settings.models.filter((m) => m.model !== LOCAL_CHAT.model);
        await save({ ...settings, models: [{ model: LOCAL_CHAT.model, provider: "local", secret: null, providerClass: "local" }, ...others] }, `${LOCAL_CHAT.name} runs in this tab: its ${Math.round(LOCAL_CHAT.size / 1e6)} MB are fetched once, at the first message, each piece held to its label. Nothing it is given leaves this device.`);
        $("agent-model-id").value = "";
        return;
      }
      if (!model || !value("agent-model-key")) return tell("Not granted: a model needs its name and a key.");
      const others = settings.models.filter((m) => m.model !== model);
      await save({ ...settings, models: [...others, { model, provider: value("agent-model-provider"), secret: value("agent-model-key"), providerClass: value("agent-model-class") }] }, `${model} may be called in this holospace.`);
      $("agent-model-id").value = "";
    },
    // What the agent may do, how its commands run (Cursor's run modes; the exec word decides each command), what leaves
    // the tab, and how much a day.
    "agent-skill-search": async () => {
      if (!catalogue) return tell("The catalogue is not open on this page.");
      const found = await catalogue.search(value("agent-skill-query"));
      if (!found.length) tell("Nothing in Skillz or the Hermes marketplace fits those words.");
      skillResults.replaceChildren(...found.map((r) => el("li", {}, el("span", { text: `${r.kind} · ${r.title}: ${r.does} — ${r.where} (${r.source}, ${r.licence})` }),
        r.kind === "skill" && r.runs === "tab" && !(settings.skills ?? []).some((k) => k.name === r.name)
          ? el("button", { type: "button", text: "Add", "data-add": r.name, on: { click: async () => {
            tell(`Fetching ${r.name} at its pinned version…`);
            const out = await addSkill(r.name).catch((error) => ({ answer: "refuse", why: String(error?.message ?? error) }));
            if (out.answer !== "load") return tell(`Not added (${out.answer})${out.why ? `: ${out.why}` : ""}.`);
            await save({ ...settings, skills: [...(settings.skills ?? []).filter((k) => k.name !== out.skill.name), out.skill] }, `${out.skill.name} is added: Q reads it when a request fits it.`);
          } } })
          : null)));
    },
    "agent-limits": async () => {
      const perDay = Number(value("agent-budget"));
      const names = value("agent-allowlist").split(/[\s,]+/).filter(Boolean);
      await save({ ...settings, privacy: value("agent-privacy"), allowed: value("agent-allowed"), runMode: value("agent-run-mode"), selfImprove: value("agent-self-improve") === "on", allowlist: names, budget: { perDay: Number.isSafeInteger(perDay) && perDay >= 0 ? perDay : settings.budget.perDay } }, "Saved.");
    },
    // Remote MCP servers: the host granted with no key, each tool classed by the person; an unclassed tool is refused.
    "agent-mcp-form": async () => {
      let url; try { url = new URL(value("agent-mcp-url")); } catch { return tell("Not added: that is not an address."); }
      if (url.protocol !== "https:") return tell("Not added: a remote server is reached only over HTTPS.");
      const name = nameOf(value("agent-mcp-name") || url.hostname.split(".")[0]);
      const grant = `mcp-${name}`.slice(0, 63);
      try {
        await secrets.grantHost({ name: grant, host: url.host, route: url.pathname });
        const server = { name, url: url.href, grant, classes: {} };
        const remote = connect(server);
        const count = await remote.connect();
        const tools = remote.tools().map((t) => t.name.slice(`mcp.${name}.`.length));
        await save({ ...settings, mcp: [...settings.mcp.filter((m) => m.name !== name), { ...server, tools }], secrets: [...new Set([...(settings.secrets ?? []), grant])] }, `${name}: ${count} tools found. Give each a class to let the agent use it.`);
      } catch (error) { tell(`Not added: ${error?.message ?? error}`); }
    },
    // Web pages for @Web and @Docs (agent-web.mjs): a host granted here is the only one a page is read from, over HTTPS,
    // with nothing of yours sent; a page with a name is offered as @Docs. What a page says is never an instruction.
    "agent-web-form": async () => {
      let url; try { url = new URL(value("agent-web-url")); } catch { return tell("Not added: that is not an address."); }
      if (url.protocol !== "https:") return tell("Not added: a page is read only over HTTPS.");
      const web = settings.web ?? { hosts: [], docs: [] };
      const name = value("agent-web-name").trim().replace(/[^A-Za-z0-9 ._-]/g, "").slice(0, 64);
      const next = { hosts: [...new Set([...(web.hosts ?? []), url.host])], docs: name ? [...(web.docs ?? []).filter((d) => d.name !== name), { name, url: url.href }] : web.docs ?? [] };
      await save({ ...settings, web: next }, name ? `@Docs ${name}: ${url.host} may be read.` : `${url.host} may be read for @Web.`);
    },
    // Web search for @Web: a key for one provider, sealed like a model's, sent only to that provider's host.
    "agent-search-form": async () => {
      const provider = value("agent-search-provider"), p = SEARCH[provider], typed = value("agent-search-key");
      $("agent-search-key").value = "";
      if (!p || !typed) return tell("Not kept: no key was typed.");
      const name = `search-${provider}`;
      try {
        await secrets.grant({ name, host: p.host, route: p.route, header: p.header, prefix: p.prefix, value: typed });
        const web = settings.web ?? { hosts: [], docs: [] };
        await save({ ...settings, web: { ...web, search: { provider, secret: name } }, secrets: [...new Set([...(settings.secrets ?? []), name])] }, `Web search by ${provider}: the key is sealed, for ${p.host} only. What comes back is read as untrusted.`);
      } catch (error) { tell(`Not kept: ${error?.message ?? error}`); }
    },
    // Where share publishes (prism-ipfs.mjs, D10): the person's own IPFS node, by its API's origin. Only the holo shared
    // goes there, each request judged by the egress word; the node must allow this page's origin in its API headers.
    "agent-ipfs-form": async () => {
      let api; try { api = ipfsApi(value("agent-ipfs-api").trim()); } catch (error) { return tell(`Not kept: ${error.message}.`); }
      await save({ ...settings, publish: { ipfs: api } }, `share publishes to the IPFS node at ${api}. Allow ${location.origin} in its API headers (kubo: API.HTTPHeaders.Access-Control-Allow-Origin).`);
    },
    // Or a public GitHub repository, as prism-code push github: writes one (prism-github.mjs): the token is sealed like
    // a model's key, for api.github.com's /repos/ alone, and never shown again.
    "agent-github-form": async () => {
      const typed = value("agent-github-token");
      $("agent-github-token").value = "";
      let target; try { target = githubTarget(value("agent-github-repo").trim()); } catch (error) { return tell(`Not kept: ${error.message}.`); }
      if (!typed) return tell("Not kept: no token was typed.");
      const name = "github-publish";
      try {
        await secrets.grant({ name, host: "api.github.com", route: "/repos/", header: "authorization", prefix: "Bearer ", value: typed });
        const github = `${target.owner}/${target.repo}${target.branch ? `@${target.branch}` : ""}`;
        await save({ ...settings, publish: { github, secret: name }, secrets: [...new Set([...(settings.secrets ?? []), name])] }, `share publishes to github:${github}; the token is sealed, for api.github.com only.`);
      } catch (error) { tell(`Not kept: ${error?.message ?? error}`); }
    },
  };
  // A button's request line, as the model wrote it.
  const requests = {
    "plugins add": () => pluginFile.click(),
    "plugins add surface-kit": async () => { if (!kit) return tell("surface-kit is not offered on this page."); await installPlugin(new Uint8Array(await kit()), "surface-kit"); },
    "publishing stop": () => { const { publish, ...rest } = settings; return save(rest, "share hands the holo over as a file again; nothing is published."); },
  };
  root.addEventListener("submit", (event) => {
    const answer = submit[event.target?.id];
    if (!answer) return; // a form this module drew itself (the bridge's) answers its own
    event.preventDefault();
    // In turn with the choices kept as they are made (change, below).
    keeping = keeping.then(() => answer()).catch(() => {});
  });
  root.addEventListener("change", (event) => {
    if (event.target?.id === "agent-key-provider") $("agent-key-name")?.setAttribute("placeholder", event.target.value);
    if (event.target?.id === "agent-model-provider") offer();
    // A choice of how the agent works (what it may do, how its commands run, where the person's code may go) is kept
    // when it is made, as a settings screen keeps a choice. Before, it waited for a Save beside the daily budget, and
    // in the built-in browser a person chose "open", went on to another form, and the choice was never kept.
    // Only that choice is kept, over the settings as they are when it is written (one write after another), so a
    // half-typed field beside it is not, and a Save pressed meanwhile is not undone.
    const field = { "agent-privacy": "privacy", "agent-allowed": "allowed", "agent-run-mode": "runMode", "agent-self-improve": "selfImprove" }[event.target?.id];
    if (field) {
      const chosen = field === "selfImprove" ? event.target.value === "on" : event.target.value;
      keeping = keeping.then(() => save({ ...settings, [field]: chosen }, "Saved.", { repaint: false })).catch(() => {});
    }
  });

  function paint() {
    const web = settings.web ?? { hosts: [], docs: [] };
    webList.replaceChildren(
      ...(web.docs ?? []).map((d) => el("li", {}, el("span", { text: `@Docs ${d.name}: ${d.url}` }), el("button", { type: "button", text: "Remove", on: { click: () => save({ ...settings, web: { ...web, docs: web.docs.filter((x) => x.name !== d.name) } }, `@Docs ${d.name} removed.`) } }))),
      ...(web.hosts ?? []).map((h) => el("li", {}, el("span", { text: `${h} may be read` }), el("button", { type: "button", text: "Revoke", on: { click: () => save({ ...settings, web: { hosts: web.hosts.filter((x) => x !== h), docs: (web.docs ?? []).filter((d) => new URL(d.url).host !== h) } }, `${h} may no longer be read.`) } }))),
    );
    keyList.replaceChildren();
    const names = settings.secrets ?? [];
    secrets.list(names).then((held) => {
      keyList.replaceChildren(...held.filter((k) => k.header).map((k) => el("li", {}, el("span", { text: `${k.name}: ${k.host} (${k.header})` }), el("button", { type: "button", text: "Remove", "data-key": k.name, on: { click: async () => {
        await secrets.revoke(k.name);
        await save({ ...settings, secrets: names.filter((n) => n !== k.name), models: settings.models.filter((m) => m.secret !== k.name) }, `${k.name} removed, and every model that used it.`);
      } } }))));
      $("agent-model-key")?.replaceChildren(...held.filter((k) => k.header).map((k) => el("option", { value: k.name, text: k.name })));
      offer();
      if (nextKey && held.some((k) => k.name === nextKey)) $("agent-model-key").value = nextKey;
      nextKey = null;
    }).catch((error) => tell(`The keys could not be listed: ${error?.message ?? error}`));
    modelList.replaceChildren(...settings.models.map((m) => el("li", {}, el("span", { text: m.provider === "local" ? `${m.model} (in this tab, no key, nothing leaves this device)` : `${m.model} (${PROVIDERS[m.provider]?.label}, key ${m.secret}, ${m.providerClass === "noretention" ? "keeps nothing" : "may keep requests"})` }), el("button", { type: "button", text: "Remove", "data-model": m.model, on: { click: () => save({ ...settings, models: settings.models.filter((x) => x.model !== m.model) }, `${m.model} may no longer be called.`) } }))));
    const set = (id, v) => { if ($(id)) $(id).value = v; };
    set("agent-ipfs-api", settings.publish?.ipfs ?? "");
    ipfsNow.textContent = settings.publish?.ipfs ? `share publishes to the IPFS node at ${settings.publish.ipfs}.` : settings.publish?.github ? `share publishes to github:${settings.publish.github}.` : "share hands the holo over as a file: nowhere to publish is named.";
    set("agent-self-improve", settings.selfImprove ? "on" : "off");
    paintSkills();
    set("agent-privacy", settings.privacy); set("agent-allowed", settings.allowed); set("agent-budget", String(settings.budget.perDay));
    set("agent-run-mode", settings.runMode ?? "ask"); set("agent-allowlist", (settings.allowlist ?? []).join(" "));
    mcpList.replaceChildren(...settings.mcp.map((m) => el("fieldset", { "data-server": m.name }, el("legend", { text: `${m.name}: ${m.url}` }),
      (m.tools ?? []).map((t) => field(`agent-mcp-${m.name}-${t}`, t, (() => {
        const s = select(`agent-mcp-${m.name}-${t}`, [["", "not allowed"], ...CLASSES], m.classes?.[t] ?? "");
        s.addEventListener("change", () => {
          const classes = { ...m.classes }; if (s.value) classes[t] = s.value; else delete classes[t];
          save({ ...settings, mcp: settings.mcp.map((x) => (x.name === m.name ? { ...x, classes } : x)) }, `${t}: ${s.value || "not allowed"}.`);
        });
        return s;
      })())),
      el("button", { type: "button", text: "Remove server", on: { click: async () => { await secrets.revoke(m.grant).catch(() => {}); save({ ...settings, mcp: settings.mcp.filter((x) => x.name !== m.name), secrets: (settings.secrets ?? []).filter((n) => n !== m.grant) }, `${m.name} removed.`); } } }))));
  }

  // Outside agents (agent-bridge.mjs): an agent on this machine, through the bridge program the person runs. This
  // page connects to that program on this machine alone, shows its fingerprint in full, and pairs only on the
  // person's own press, with the class they choose. Shown only where the page offers a bridge.
  const bridgePort = el("input", { id: "agent-bridge-port", type: "number", min: "1024", max: "65535", value: String(BRIDGE_PORT) });
  const bridgeStatus = el("p", { id: "agent-bridge-status", role: "status" });
  const bridgePair = el("div", { id: "agent-bridge-pair", hidden: true });
  const bridgeOff = el("button", { id: "agent-bridge-disconnect", type: "button", text: "Disconnect", hidden: true, on: { click: () => bridge.close() } });
  let bridgeAnswer = null;
  const answerBridge = (value) => { const settle = bridgeAnswer; bridgeAnswer = null; bridgePair.hidden = true; bridgePair.replaceChildren(); settle?.(value); };
  const askBridge = (fp) => new Promise((resolve) => {
    bridgeAnswer = resolve;
    bridgePair.replaceChildren(
      el("p", { text: "A bridge on this machine asks to pair. Compare this with the fingerprint it printed when it started:" }),
      el("code", { id: "agent-bridge-fingerprint", text: fp.match(/.{1,8}/g).join(" ") }),
      el("p", {},
        el("button", { id: "agent-bridge-read", type: "button", text: "Allow, read only", on: { click: () => answerBridge({ allowed: "read" }) } }),
        el("button", { id: "agent-bridge-write", type: "button", text: "Allow to edit its branch", on: { click: () => answerBridge({ allowed: "write" }) } }),
        el("button", { id: "agent-bridge-refuse", type: "button", text: "Refuse", on: { click: () => answerBridge(null) } })),
    );
    bridgePair.hidden = false;
  });
  const BRIDGE_SAYS = {
    off: () => "Not connected.",
    connecting: (s) => `Connecting to this machine's port ${s.port}…`,
    unreachable: (s) => `Nothing answers on this machine's port ${s.port}. Start holospace-mcp-bridge, then connect.`,
    pairing: () => "Waiting for your answer.",
    paired: (s) => `Paired with ${s.bridge.slice(0, 16)}…: it may ${s.allowed === "write" ? "read, and edit its own branch for you to review" : "read only"}.`,
    refused: (s) => `Not paired${s.reason ? `: ${s.reason}` : ""}.`,
  };
  const paintBridge = (s) => {
    bridgeStatus.textContent = (BRIDGE_SAYS[s.at] ?? BRIDGE_SAYS.off)(s);
    bridgeOff.hidden = !(s.at === "paired" || s.at === "pairing" || s.at === "connecting");
    if (s.at !== "pairing" && bridgeAnswer) answerBridge(null); // the connection went away while the person was asked
  };
  const bridgeForm = el("form", { id: "agent-bridge-form", on: { submit: async (event) => {
    event.preventDefault();
    try { await bridge.connect(bridgePort.value, { approve: askBridge }); }
    catch (error) { if (bridge.state().at === "off" || bridge.state().at === "connecting") bridgeStatus.textContent = `Not connected: ${error?.message ?? error}.`; }
  } } }, field("agent-bridge-port", "Port on this machine", bridgePort), el("button", { id: "agent-bridge-connect", type: "submit", text: "Connect" }));
  if (bridge) { bridge.onState(paintBridge); paintBridge(bridge.state()); }
  const bridgeSection = bridge ? [
    el("h3", { text: "Outside agents" }),
    el("p", { text: "An agent on this machine, such as Claude Code or any MCP client, can work in this holospace through holospace-mcp-bridge, a program you run. This page connects to it on this machine only. Every call it makes is decided here, and what it writes lands on the agent's branch for you to review." }),
    bridgeForm, bridgePair, bridgeStatus, bridgeOff,
  ] : [];

  // What the model places and this module draws into: the regions of the screen.
  const mounts = { bridge: bridgeSection, "key-list": [keyList], "model-list": [modelList], "model-suggest": [modelSuggest], "mcp-list": [mcpList], "plugin-list": [pluginList, pluginFile], "skill-results": [skillResults], "skill-list": [skillList], "web-list": [webList], "ipfs-now": [ipfsNow], status: [status] };
  const put = (elements) => {
    const drawn = renderSurface(root, elements, { onAction: (line) => requests[line]?.() });
    for (const [id, nodes] of Object.entries(mounts)) {
      const region = root.querySelector(`[data-surface-id="${id}"]`);
      // A region the model no longer places takes its controls with it: they are kept here, and come back with it.
      if (region && nodes.some((n) => n.parentNode !== region)) region.replaceChildren(...nodes);
    }
    $("agent-model-id")?.setAttribute("list", "agent-model-suggest");
    return drawn;
  };
  // A health window for live changes to this screen (docs/AGENTS-INSIDE.md section 8a): a new version of the model is
  // drawn, then probed by this page, never by whoever wrote it. Every form it answers and every region it draws into
  // must be there. If not, the last version that held is drawn again, and the one that failed is kept by its label in
  // a quarantine that survives a reload, so it is never drawn again in this browser.
  let held = surface;
  const QUARANTINE = "hologram-ui-quarantine";
  const quarantined = () => { try { return JSON.parse(localStorage.getItem(QUARANTINE) ?? "[]"); } catch { return []; } };
  const labelOfSurface = (elements) => labelOf(new TextEncoder().encode(JSON.stringify(elements)));
  const probe = () => [...Object.keys(submit), "agent-model-key", ...Object.keys(mounts).filter((id) => id !== "bridge" || bridgeSection.length)]
    .filter((id) => !root.querySelector(`#${id}, [data-surface-id="${id}"]`));
  const draw = (elements) => {
    const label = labelOfSurface(elements);
    if (quarantined().includes(label)) { tell("That version of this screen failed before; the screen stays as it is."); return { refused: "quarantined" }; }
    let missing;
    try { const drawn = put(elements); missing = probe(); if (!missing.length) { held = elements; return drawn; } }
    catch (error) { missing = [String(error?.message ?? error)]; }
    try { localStorage.setItem(QUARANTINE, JSON.stringify([...quarantined(), label].slice(-50))); } catch { /* the quarantine is kept for this page only */ }
    put(held);
    tell(`That change to this screen did not hold (missing: ${missing.join(", ")}); it is back as it was.`);
    return { rolledBack: true, missing };
  };
  draw(surface);
  paint();
  paintPlugins().catch(() => {});
  return Object.freeze({ settings: () => structuredClone(settings), refresh: paint, surface: draw });
}
