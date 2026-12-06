// The agent-first home (docs/HOLO-BUILD-PLAN.md, step 1.18; the owner's answer to Q22): the page a person lands on to
// build an app by asking. A sidebar of projects and their chats, the agent in the middle, and the editor behind the
// IDE link at the top right. It is the shell's own page: the agent's session lives here, as it always has, and now its
// drawing does too, so nothing waits on an editor.
//
// "Start from scratch" is the Prism SDK's own beginning: the person's first message makes a project of its own and
// runs `init` in it, which writes prism-code's template byte for byte (the pinned toolchain's write, toolchain-init.mjs).
// The agent then works on that project's LexLean model, on a branch, and what it writes is the person's to keep.
//
// The page decides nothing. Whether a new project may begin is the start word's (HK-16); every model call, tool call
// and write is decided inside the agent's session by the agent kernel, as in the editor (ide-bridge.mjs `answer`, the
// same door the editor's extension uses). The chat is the editor extension's own panel (ide-extension/media/panel.js),
// framed from this origin (agents-panel.html) and served here as extension.js serves it there.
import { openHolospace, labelOf } from "./holospace.mjs";
import { pageAgent } from "./agent-host.mjs";
import { prismExec } from "./agent-prism.mjs";
import { answer } from "./ide-bridge.mjs";
import { readSettings, trustSetter, writeSettings } from "./agent-grants.mjs";
import { effectiveSettings } from "./agent-policy.mjs";
import { secrets as secretsOf } from "./agent-secrets.mjs";
import { scriptURL } from "./trusted-types.mjs";
import { walk } from "./workspace.mjs";
import { followLink, linkAdders, parseLink, projectCommands } from "./agent-link.mjs";
import { aside, details } from "./agents-aside.mjs";
import { drawSideChrome, sideProjects } from "./agents-side.mjs";
import { withWebTools } from "./agent-web-tools.mjs";
import { finder } from "./agents-find.mjs";
import { editorCheck } from "./agent-lexlean.mjs";
import { filesOf } from "./agent-branch.mjs";
import { isSurface, readSurface } from "./surface.mjs";
import { decideDoor } from "./door.mjs";
import { SELF, readSelf, selfKeep } from "./self-source.mjs";
import { projectIn } from "./toolchain.mjs";
import { openPlugins } from "./agent-plugins.mjs";
import { addSkill, openCatalogue } from "./agent-catalogue.mjs";
import { ask as askWord } from "./agent-kernel.mjs";
// Q's desk (docs/Q-BOT-PHASE1.md): named agents, who holds the terminal and the app, one plain line per step, the Library.
import { agentsSide } from "./agents-roster.mjs";
import { classWithin, pathOf, readAgent } from "./agent-roster.mjs";
import { openHold, withHold } from "./agent-hold.mjs";
import { folderOf, machinePlaces, machineTools, openComputer } from "./agent-machine.mjs";
import { browserFetch } from "./machine-net.mjs";
import { storedAuthority } from "./machine-ca.mjs";
import { attachDisplay } from "./machine-display.mjs";
import { withDriveTools } from "./agent-drive.mjs";
import { openLibrary } from "./agent-library.mjs";
import { storedBudget } from "./agent-budget.mjs";
import { sayWith } from "./desk-words.mjs";
import { conversationsOf } from "./agent-session.mjs";
import { DESK } from "./ui-surfaces.mjs";

const $ = (id) => document.getElementById(id);
// The sidebar's chrome is drawn from its model before anything here binds its buttons by id.
drawSideChrome($("side"));
// The person's sections of projects, each project with its chats nested beneath it (agents-side.mjs).
const side = sideProjects({
  root: $("projects"),
  choose: (id) => choose(id),
  ageOf: (at) => ageOf(at),
  forget: (id) => forgetProject(id),
});
const enc = new TextEncoder();
/** The settings a person gives on this page, before any project: a new project begins with them, on the person's own start. */
export const HOME = labelOf(enc.encode("holospace/home/1"));
const PROJECTS = "holospace-home-projects";
const PROJECT_ID = /^[0-9a-f]{64}$/;
const say = (text) => { $("status").textContent = text; };
const newId = () => [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, "0")).join("");
/** A project's name from the person's first words: what `init --name` takes (lowercase letters, digits, dashes). */
export const nameOf = (text) => String(text).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").split("-").filter(Boolean).slice(0, 4).join("-").slice(0, 40) || "app";
const ageOf = (at) => { const m = Math.max(0, Math.round((Date.now() - at) / 60000)); return m < 60 ? `${m}m` : m < 1440 ? `${Math.round(m / 60)}h` : `${Math.round(m / 1440)}d`; };

/** What this browser remembers of the projects begun here: [{ id, name, at, chats: [{ title, at }] }], newest first. */
function remembered() {
  try { const list = JSON.parse(localStorage.getItem(PROJECTS) ?? "[]"); return Array.isArray(list) ? list.filter((p) => PROJECT_ID.test(p?.id ?? "")) : []; } catch { return []; }
}
const remember = (list) => { try { localStorage.setItem(PROJECTS, JSON.stringify(list.slice(0, 50))); } catch { /* not remembered */ } };

const state = { unread: new Set(), changed: new Map(), HOME, h: null, opening: null, toolchain: null, vault: null, open: null, voice: null, plugins: null, catalogue: null, sent: 0, ready: false, working: new Set(), visited: [""], at: 0 };
// The page's state is not offered as a global: the chat's frame is a page of this same origin, and a global would
// put the vault and the store one property away from any script that ever ran there. A test on a loopback address
// is given it, to read what the page did.
if (/^(127\.0\.0\.1|localhost|\[::1\])$/.test(location.hostname)) globalThis.holospaceHome = state;

async function library() {
  // One opening, however many ask at once: two would each open the store, and the second would be left read only.
  state.opening ??= openHolospace({ reprove: "pinned" });
  state.h ??= await state.opening;
  state.toolchain ??= state.h.toolchain();
  if (!state.vault) {
    const secrets = secretsOf(new Worker(scriptURL("./secret-worker.bundle.mjs"), { type: "module" }));
    state.vault = { send: (name, url, init, options) => secrets.send(name, url, init, options), secrets };
  }
  return state.h;
}

/** The settings an agent in `space` works under: the person's own for it, with each team policy applied (HK-35). */
async function settingsFor(h, space) {
  let own = await readSettings(h.store, space);
  // A project with no settings of its own (one opened before the person granted anything: Hologram itself, say) works
  // under the person's own, as given on this page, with no trust in its files: its skills are asked about as ever.
  // Before, such a project had none, and a model granted in Customize was never called there.
  if (!own && space !== HOME) { const home = await readSettings(h.store, HOME); own = home ? { ...home, trust: undefined } : null; }
  if (!own) return null;
  // The models and keys the person grants in Customize are theirs everywhere: a project, which kept a copy of them when
  // it began, also has every one granted since (and keeps its own).
  if (space !== HOME) {
    const home = await readSettings(h.store, HOME);
    const union = (a = [], b = [], key = (x) => x) => [...new Map([...b, ...a].map((x) => [key(x), x])).values()];
    // The Linux machine is the person's, one for every project: given or not on this page alone.
    if (home) own = { ...own, models: union(own.models, home.models, (m) => m.model), secrets: union(own.secrets, home.secrets), machine: home.machine === true };
  }
  return (await effectiveSettings({ kernels: h.kernels, store: h.store, space, settings: own, verify: async () => { throw new Error("no Prism ID"); }, origin: location.origin })).settings;
}

/**
 * The person's plugins (agent-plugins.mjs), one registry for this page: kept in the settings given on this page, so
 * every project has them, as it has the models granted here. Each is installed by the extend word on the person's yes.
 */
/** The catalogue (agent-catalogue.mjs), read from this site when first searched. */
const catalogueOf = () => (state.catalogue ??= openCatalogue({ load: () => fetch(new URL("./catalogue.json", import.meta.url)).then((r) => r.json()) }));

/** The skills the person added (AI settings, Skills): each one's text, from the store by its label, for every session. */
async function skillsOf(h) {
  const own = await readSettings(h.store, HOME);
  const out = [];
  for (const k of own?.skills ?? []) {
    const bytes = await h.store.getBlob(k.label);
    if (bytes && labelOf(bytes) === k.label) out.push({ name: k.name, description: k.description ?? "", text: new TextDecoder().decode(bytes) });
  }
  return out;
}

/** The person's Add on a catalogue skill: fetched at its pin and decided by the kernel's words (agent-catalogue.mjs). */
async function addSkillNamed(h, name) {
  const record = await catalogueOf().find("skill", name);
  if (!record) return { answer: "missing", why: `${name} is not in the catalogue` };
  const own = await readSettings(h.store, HOME);
  return addSkill({ kernels: h.kernels, store: h.store, record, privacy: own?.privacy ?? "open", ask: askWord });
}

async function pluginsOf(h) {
  return (state.plugins ??= (async () => {
    const own = await readSettings(h.store, HOME);
    return openPlugins({ kernels: h.kernels, store: h.store, records: own?.plugins ?? [],
      settings: async () => { const s = await readSettings(h.store, HOME); return { allowed: s?.allowed ?? "write", hosts: s?.web?.hosts ?? [], trust: "granted" }; },
      onChange: async (records) => { const s = await readSettings(h.store, HOME); if (s) await writeSettings(h.store, HOME, { ...s, plugins: records }); } });
  })());
}

// ---- the person's Linux machine ----------------------------------------------------------------------------------------
// One machine for the person and all their agents (agent-machine.mjs, B5): made at the first use, its manifest kept in
// this page's store. Where its objects are served: the link's own place (?kappa= or #kappa=), then machine/sources.json.
const KAPPA = new URLSearchParams(location.search).get("kappa") ?? new URLSearchParams(location.hash.slice(1)).get("kappa");
let computerMade = null;
const computerOf = () => (computerMade ??= (async () => {
  const h = await library();
  const { places, catalog } = await machinePlaces({ kappa: KAPPA, base: location.href });
  if (!catalog) throw Object.assign(new Error("this site names no release of machines"), { code: "machine.release" });
  // Its way out is the page's own fetch (machine-net.mjs browserFetch): browser native, no credentials, CORS as the web
  // allows. Its HTTPS is ended here with certificates from the home's own authority, which only its guest trusts.
  const authority = await storedAuthority(HOME).catch(() => null);
  return openComputer({ store: h.store, places, catalog, fetchOut: browserFetch, options: { kernels: h.kernels, authority } });
})().catch((error) => { computerMade = null; throw error; }));
const computerWatchers = new Set();
let computerWhy = "";
/** The computer as the panel and the tools take it, before it is made: each act makes it first. */
const computerNow = Object.freeze({
  state: () => state.computer?.state() ?? "asleep",
  why: () => computerWhy,
  wake: async () => (await computerOf()).wake().catch((error) => { computerWhy = String(error?.message ?? error); for (const f of computerWatchers) f("asleep"); throw error; }),
  sleep: async () => (state.computer ? state.computer.sleep() : { slept: false }),
  run: async (command, options) => (await computerOf()).run(command, options),
  look: async () => (await computerOf()).look(),
  input: async (keys) => (await computerOf()).input(keys),
  type: async (text) => (await computerOf()).type(text),
  openScreen: () => { computerOf().then((c) => c.openScreen()).catch(() => {}); },
  closeScreen: () => { state.computer?.closeScreen(); },
  size: (cols, rows) => { computerOf().then((c) => c.size(cols, rows)).catch(() => {}); },
  console: (listener) => { const off = []; computerOf().then((c) => off.push(c.console(listener))).catch(() => {}); return () => off.forEach((f) => f()); },
  display: () => state.computer?.display() ?? null,
  watch: (f) => { computerWatchers.add(f); return () => computerWatchers.delete(f); },
  status: async () => (state.computer ? state.computer.status() : { state: "asleep" }),
  /** Whether the person gave Q the machine: their own settings on this page say so, and nothing else. */
  given: async () => (await readSettings((await library()).store, HOME))?.machine === true,
  give: async (yes) => {
    const h = await library();
    const own = (await readSettings(h.store, HOME)) ?? { schema: "holospace/agent-settings/1", models: [], privacy: "private", allowed: "write", budget: { perDay: 200000 }, mcp: [], secrets: [] };
    await writeSettings(h.store, HOME, { ...own, machine: yes === true });
    // Given: it wakes now, so Q's first command finds it ready.
    if (yes === true) computerNow.warm();
  },
  /**
   * Wake ahead of need: when the person gives the machine, and each time they send Q a message while it is given. The
   * wake runs while the model thinks, so a command Q sends a few seconds later finds a shell (machine.run waits for the
   * same wake, never starts a second). Nothing happens when the machine is not given or is already awake.
   */
  warm: () => { computerNow.given().then((yes) => { if (yes && computerNow.state() === "asleep") computerNow.wake().catch(() => {}); }).catch(() => {}); },
});
computerOf().then((c) => {
  state.computer = c;
  // The person typing at the machine anywhere, the IDE's terminal included, takes it: the hold word decides.
  c.onPersonTyped(() => { library().then((h) => { const hold = machineHoldOf(h); if (hold.holder("machine") !== "person") hold.personInput("machine"); }).catch(() => {}); });
  c.watch((s, detail) => { computerWhy = detail?.error ?? detail?.sleepError ?? ""; for (const f of computerWatchers) f(s, detail); }); }).catch(() => {});
// The machine's input is held once for the page: it is the person's one machine, whichever project is open.
const machineHold = { hold: null };
const machineHoldOf = (h) => {
  if (machineHold.hold) return machineHold.hold;
  machineHold.hold = openHold({ kernels: h.kernels });
  // Told to the panel once, whichever project is open (a project's own surfaces are told by its desk).
  machineHold.hold.watch((surface, holder, { ms }) => { if (holder === "person") state.timings.takeover = ms; for (const f of holdWatchers) f(surface, holder); });
  return machineHold.hold;
};
/** A project's hold, with the machine's input decided by the page's one hold for it. */
const holdWith = (own, machine) => Object.freeze({
  holder: (s) => (s === "machine" ? machine : own).holder(s),
  take: (s) => (s === "machine" ? machine : own).take(s),
  handBack: (s) => (s === "machine" ? machine : own).handBack(s),
  personInput: (s) => (s === "machine" ? machine : own).personInput(s),
  agentInput: (s) => (s === "machine" ? machine : own).agentInput(s),
  watch: (f) => own.watch(f),
});

// ---- Q's desk ----------------------------------------------------------------------------------------------------------
/** The person's day, stored (agent-budget.mjs): one for every project of this page. */
const budgetOf = (h) => (state.budget ??= storedBudget({ kernels: h.kernels, store: h.store, key: "person", settings: () => readSettings(h.store, HOME) }));
/** What the measurements of docs/Q-BOT-PHASE1.md read: milliseconds, each written once when it happens. */
state.timings = {};
const holdWatchers = new Set();
/**
 * One project's desk: who holds its terminal and its app (the hold word decides), the step the agent is on said in
 * one plain line, and the project's built app for the App tab.
 */
function deskOf(h) {
  const hold = holdWith(openHold({ kernels: h.kernels }), machineHoldOf(h));
  const desk = { hold, built: null, frame: null, driven: null, stopView: null,
    /** The mounted View, for the agent's view tools, or null when none is on screen. */
    view: () => (desk.driven && desk.frame?.isConnected && !desk.frame.hidden ? desk.driven : null),
    step(id, step) {
      if (state.open?.id !== id) return;
      panel.follow(step);
      const what = String(step.input?.path ?? step.input?.command ?? step.input?.dir ?? step.input?.name ?? "").slice(0, 80);
      // A step refused because the person holds the surface is said as waiting, in the desk's words.
      const held = step.phase === "done" && step.surface && /^held:/.test(String(step.answer));
      if (state.streaming != null && (step.phase === "start" || held)) post({ type: "stream", stream: state.streaming, kind: "progress", text: held ? sayWith(DESK, "step.held", { what: step.surface === "view" ? "app" : step.surface === "machine" ? "computer" : "terminal" }) : sayWith(DESK, DESK[`step.${step.name}`] ? `step.${step.name}` : "step.other", { what: what || step.name }) });
    } };
  hold.watch((surface, holder, { ms }) => { if (holder === "person") state.timings.takeover = ms; for (const f of holdWatchers) f(surface, holder); });
  return desk;
}
/** The open project's hold, as the panel takes it: with no project open the agent holds, and nothing is asked. */
const holdNow = Object.freeze({
  // The machine's hold is the page's, whether a project is open or not.
  holder: (surface) => (surface === "machine" ? machineHold.hold?.holder(surface) : state.open?.desk.hold.holder(surface)) ?? "agent",
  take: async (surface) => (surface === "machine" ? machineHoldOf(await library()).take(surface) : state.open?.desk.hold.take(surface)),
  handBack: async (surface) => (surface === "machine" ? machineHoldOf(await library()).handBack(surface) : state.open?.desk.hold.handBack(surface)),
  personInput: async (surface) => (surface === "machine" ? machineHoldOf(await library()).personInput(surface) : state.open?.desk.hold.personInput(surface)),
  watch: (f) => { holdWatchers.add(f); return () => holdWatchers.delete(f); },
});
/**
 * The open project's built app, mounted in the App tab's frame: the newest holo Q built (else the person's own
 * build), opened by the launch verdict as every app is, and shown only when it verifies. Its View is sealed off as
 * every View is (view.mjs), and its requests are answered by the verified app.
 */
async function mountApp(frame) {
  const project = state.open;
  if (!project) return { shown: false, why: "none" };
  const holo = /(^|\/)\.prism\/build\/[^/]+\.holo$/;
  let bytes = null;
  for (const workspace of [project.desk.built, project.space.workspace]) {
    if (!workspace || bytes) continue;
    const found = (await walk(workspace, { path: "", limit: 4000 }).catch(() => [])).filter((e) => !e.dir && holo.test(e.path));
    if (found.length) bytes = await workspace.readFile(found[0].path).catch(() => null);
  }
  if (!bytes) return { shown: false, why: "none" };
  const opened = await state.h.open(new Uint8Array(bytes));
  if (opened.verdict !== "verified") return { shown: false, why: "blocked" };
  if (!opened.view) return { shown: false, why: "none" };
  const { driveView, mountView, serveIntents, serveTouched, viewDocument, viewFiles } = await import("./view.mjs");
  const runner = state.h.run(opened);
  project.desk.stopView?.();
  const stops = [serveIntents(frame, async (request) => (await runner.step(request)).at(-1) ?? ""),
    // The person's own press or key in the app takes it (the hold word decides): Q's next input there is refused.
    serveTouched(frame, () => { if (project.desk.hold.holder("view") !== "person") project.desk.hold.personInput("view"); })];
  project.desk.stopView = () => { for (const stop of stops) stop?.(); };
  await mountView(frame, viewDocument(viewFiles(opened.view), { local: {} }));
  project.desk.frame = frame;
  project.desk.driven = driveView(frame);
  return { shown: true };
}
/** What the agent produced in the open project (agent-library.mjs): what is on its branch, then what was kept. */
async function libraryNow() {
  const project = state.open;
  if (!project) return [];
  const changed = await door("ai.review", {}).catch(() => []);
  return project.library.list(changed.map((f) => ({ path: f.path, deleted: f.change === "deleted" })));
}
/** A file as it is on the agent's branch, when the branch holds one the person has not kept; else null. */
async function branchFile(path) {
  const project = state.open;
  if (!project) return null;
  const changed = await door("ai.review", {}).catch(() => []);
  if (!changed.some((f) => f.path === path)) return null;
  try { const bytes = project.ai.branch.vfs.fs.readFile(`/workspace/${path}`); return typeof bytes === "string" ? enc.encode(bytes) : bytes; } catch { return null; }
}
/** What is kept of a project is removed from this browser: its files, its conversation, its Library, its place in the list. */
async function forgetProject(id) {
  const h = await library();
  const space = await h.blank({ id }).catch(() => null);
  if (space) for (const e of await walk(space.workspace, { path: "", limit: 20000 }).catch(() => [])) if (!e.dir) await space.workspace.delete(e.path).catch(() => null);
  await h.store.deleteTag?.(`agent/${transcriptOf(id)}`, "head").catch?.(() => null);
  await openLibrary({ store: h.store, key: id }).clear().catch(() => null);
  remember(remembered().filter((p) => p.id !== id));
  if (localStorage.getItem(LAST) === id) localStorage.removeItem(LAST);
}
/** The agent last open here: opened again after a reload, with its conversation. */
const LAST = "holospace-home-agent";
/** The transcript chain a project's conversation is kept in. */
const transcriptOf = (id) => `home-${String(id).slice(0, 40)}`;

/** A project of the person's, begun here (id given: one begun before) and, when new, started with prism-code's init. */
async function projectFor(id, firstWords) {
  const h = await library();
  const fresh = id === "";
  if (fresh) {
    // Whether a new project begins is the start word's: asked as the start page asks it.
    const word = String(await h.kernels.start.decide("nothing shown new"));
    if (word !== "project") throw Object.assign(new Error(`the start word answered ${word}`), { code: "home.start" });
    id = newId();
  }
  const space = await h.blank({ id });
  let name = remembered().find((p) => p.id === id)?.name ?? nameOf(firstWords);
  if (fresh) {
    say("Starting a new app…");
    const out = [];
    const told = (bytes) => out.push(new TextDecoder().decode(bytes));
    const ran = await space.shell({ toolchain: state.toolchain }).run(`init . --name ${name}`, { out: told, err: told });
    if (ran.status !== 0) throw Object.assign(new Error(`init did not finish: ${out.join("").slice(-300)}`), { code: "home.init" });
    // A new project begins with the settings the person gave on this page: their own grants, on their own start.
    const mine = await readSettings(h.store, HOME);
    // Begun here by init from the person's own words, the project's files are the person's: trusted.
    if (mine && !(await readSettings(h.store, space.id))) await writeSettings(h.store, space.id, { ...mine, trust: "granted" });
    remember([{ id, name, at: Date.now(), chats: [] }, ...remembered().filter((p) => p.id !== id)]);
  }
  // The agent's verbs run in a project holospace of its own, never in the person's workspace (agent-host.mjs execFor).
  // Each branch has one of its own (Q's and each helper's), so one branch's files never reach another's verbs.
  const desk = deskOf(h);
  const execFor = async (branch) => {
    const own = labelOf(enc.encode(`holospace/agent-project/1 ${space.id}${branch.repository === "agent/ide" ? "" : ` ${branch.repository}`}`)).slice("blake3:".length);
    const project = await h.project({ files: { "prism.project": enc.encode(`id = "${own}"\n`) } });
    // Where Q's own builds are written: the App tab shows the newest build that verifies (mountApp).
    if (branch.repository === "agent/ide") desk.built = project.workspace;
    return prismExec({ project, shell: project.shell({ toolchain: state.toolchain }), branch });
  };
  // A named agent (agent-roster.mjs) is this project's own module: its name is who answers, and its class only narrows Q's.
  const entry = remembered().find((p) => p.id === id);
  const named = entry?.agent ? await space.workspace.readFile(pathOf(entry.name)).then((bytes) => readAgent(new TextDecoder().decode(bytes)), () => null) : null;
  // Read from the project each time it is asked: a change of the agent's details counts from its next request.
  const box = { agent: named };
  const settingsNow = async () => { const s = await settingsFor(h, space.id); const a = box.agent; return s && a ? { ...s, allowed: classWithin(a, s.allowed ?? "write"), agentName: a.name, agentRole: a.role } : s; };
  // LexLean on the person's own files as they stand (agent-lexlean.mjs), as the editor has it: for the File tab of
  // the right panel, and for Tab's check where an editor is attached. The project is the folder that holds a model.
  const projectOf = async (path) => {
    const parts = String(path).split("/").slice(0, -1);
    for (let n = parts.length; n >= 0; n -= 1) { const dir = parts.slice(0, n).join("/"); if (!(await projectIn(space.workspace, dir)).error) return dir; }
    return null;
  };
  const check = editorCheck({ lexlean: (o) => state.toolchain.lexlean({ workspace: space.workspace, ...o }), explain: (codes) => state.toolchain.explain(codes), projectOf });
  const setTrust = trustSetter(h, space);
  const { ai: agent, live } = await pageAgent({ kernels: h.kernels, store: h.store, workspace: space.workspace, vault: state.vault, settings: settingsNow, execFor, check,
    // Each project's conversation is a chain of its own, so it is found again after a reload (agent-session.mjs restore).
    transcript: transcriptOf(id),
    // The day's budget is the person's, stored once for every project (the budget word, HK-98).
    budget: budgetOf(h),
    // The app's View and who holds the input (the hold word, HK-97): each step is also told to the panel, which follows it.
    wrap: (tools, settings) => withWebTools(withHold(withDriveTools(tools, { view: () => desk.view(), mode: () => settings?.runMode ?? "ask", allowlist: () => settings?.allowlist ?? [] }), desk.hold, { onStep: (step) => desk.step(id, step) }),
      // The Browser tab, Q's to open, read and rewrite (agent-web-tools.mjs): hosts the person granted or opened.
      { web: panel.web, hands: panel.hands, granted: () => [...(settings?.web?.hosts ?? []), ...panel.web.hosts()], mode: () => settings?.runMode ?? "ask", allowlist: () => settings?.allowlist ?? [] }),
    plugins: await pluginsOf(h), catalogue: catalogueOf(), skills: () => skillsOf(h), onHelpers: (helpers) => { if (state.open?.id === id) post({ type: "helpers", helpers }); },
    // The person's Linux machine: each agent in a folder of its own under /workspace, Q in /workspace itself.
    machine: machineTools(computerNow, { cwd: folderOf(named?.name) }) });
  const ai = Object.freeze({ ...agent, setTrust });
  // A project open is where a check is about to be asked: what the first one needs (LexLean compiled, Lean's kernel
  // and its library opened) is made ready now, out of sight, as space.mjs does once the editor is drawn. Without it
  // the first check of a visit paid for all of it: 4.3 s in Chromium, 16.8 s in Firefox (docs/SELF-EDIT-STRESS.md).
  setTimeout(() => { Promise.resolve().then(() => state.toolchain.warm?.()).catch(() => {}); }, 0);
  return { id, name, space, ai, live, desk, library: openLibrary({ store: h.store, key: id }), get agent() { return box.agent; }, set agent(a) { box.agent = a; } };
}

// ---- Hologram itself, as a project -----------------------------------------------------------------------------------
// Hologram is written as LexLean models, so building Hologram inside Hologram begins with that model open as a
// project (docs/SELF-EDIT-STRESS.md; self-source.mjs says what the model is and how the site names it by content).
// The frozen core among its files stays the door word's: an agent reads it and never writes it. It is read once;
// after that the project is the person's, opened like any other.
export const SELF_ID = labelOf(enc.encode("holospace/self/1")).slice("blake3:".length);

// Hologram's own screens follow their model (docs/AGENTS-INSIDE.md section 8, "the projection on save rather than by a
// command"). The settings screen is drawn from the projection built into the shell (ui-surfaces.mjs); once the person
// has kept a change to its model in their own Hologram project, the running screen is drawn from the model as they
// kept it, in this browser, with no build and no release. Who may do this is not decided here:
//   - only the project opened as Hologram itself (SELF_ID), which holds the model this site published by content,
//     and what the person has since kept in it: a project is not Hologram's by naming itself so;
//   - only what is in the person's stored project, which an agent reaches only through their Keep (the apply word);
//   - only a module LexLean accepts, read by the writer's own form (surface.mjs readSurface refuses any other);
//   - only when the door word (HK-92) says go: drawing is a two-way door, since the panel keeps the last version
//     that held, probes each new one, puts the last back when a form or a region is missing, and never draws again
//     a version that failed (agent-panel.mjs: the health window, and a quarantine that survives a reload).
// A model not changed since it was last drawn is not read or checked again: it is known by its label.
const SELF_SCREENS = Object.freeze({ "ui/app/src/AiSettingsSurface.lex.tex": () => settingsOpened });
const selfDrawn = new Map(); // path -> the label of the model last put to the screen
async function followSelf(consent = "none") {
  if (!remembered().some((p) => p.id === SELF_ID)) return [];
  const h = await library();
  const mine = state.open?.id === SELF_ID ? state.open.space : await h.blank({ id: SELF_ID });
  const out = [];
  for (const [path, screenOf] of Object.entries(SELF_SCREENS)) {
    const screen = await screenOf();
    if (!screen || typeof screen.surface !== "function") continue; // the screen is not open: it is drawn when it opens
    const bytes = await mine.workspace.readFile(path).catch(() => null);
    if (bytes === null) continue;
    const label = labelOf(bytes);
    if (selfDrawn.get(path) === label) continue;
    const text = new TextDecoder().decode(bytes);
    // LexLean's own word on the module, where it stands in the person's project (agent-lexlean.mjs).
    const projectOf = async (at) => { const parts = String(at).split("/").slice(0, -1); for (let n = parts.length; n >= 0; n -= 1) { const dir = parts.slice(0, n).join("/"); if (!(await projectIn(mine.workspace, dir)).error) return dir; } return null; };
    const checked = await editorCheck({ lexlean: (o) => state.toolchain.lexlean({ workspace: mine.workspace, ...o }), explain: (codes) => state.toolchain.explain(codes), projectOf })({ path }).catch(() => null);
    const accepted = checked?.checked === true && checked.ok === true;
    const said = accepted && isSurface(text) ? await decideDoor(h.kernels, { reversible: "yes", core: "no", principal: "person", consent, checks: "passed", alternative: "offered" }) : "refuse";
    if (said !== "go") { out.push({ path, label, drawn: false, why: accepted ? `the door word answered ${said}` : "LexLean does not accept the model as it is kept" }); say(`Hologram's own screen stays as it is: ${out.at(-1).why}.`); continue; }
    let drew = null;
    try { drew = screen.surface(readSurface(text).elements); } catch (error) { drew = { refused: String(error?.message ?? error) }; }
    selfDrawn.set(path, label);
    out.push({ path, label, drawn: !drew?.refused, ...(drew?.refused ? { why: drew.refused } : {}) });
  }
  state.selfScreens = out;
  return out;
}
let openingSelf = null;
const openSelf = () => (openingSelf ??= (async () => {
  if (remembered().some((p) => p.id === SELF_ID)) return choose(SELF_ID);
  const h = await library();
  say("Reading Hologram's own model…");
  // From this site, by content (self-source.mjs): the index names each file's label, each label is fetched once from
  // this origin and held to itself. A site that publishes no index (a build made without git) has the model read
  // from its repository instead, each file held to its git id (github.mjs).
  // (On this machine a test names where GitHub's two addresses are answered from; nowhere else is that read.)
  const { repository: fromRepository = false, ...github } = state.selfFrom ?? {};
  let read = fromRepository ? null : await readSelf({ labelOf });
  const from = read ? "site" : "repository";
  if (!read) {
    const { readRepository } = await import("./github.mjs");
    read = await readRepository(SELF.repository, { ref: SELF.ref, store: h.store, keep: selfKeep, ...github });
  }
  const space = await h.blank({ id: SELF_ID });
  // A project already here (this browser forgot its list and kept its store) is the person's as it stands: nothing
  // of it is written over.
  if ((await space.workspace.readDirectory("").catch(() => [])).length === 0) {
    say(`Writing ${read.files.length} files of Hologram${read.commit ? ` at ${read.commit.slice(0, 7)}` : ""}…`);
    await space.workspace.writeFiles(read.files.map(([path, bytes]) => [path, bytes]));
  }
  // The person's own grants, as a project they begin has them. Its skills and custom agents are asked of the person
  // before they load, as any project's that the person did not write here are: no trust is given for them.
  const mine = await readSettings(h.store, HOME);
  if (mine && !(await readSettings(h.store, space.id))) await writeSettings(h.store, space.id, { ...mine });
  remember([{ id: SELF_ID, name: SELF.name, at: Date.now(), chats: [], source: { repository: SELF.repository, commit: read.commit, files: read.files.length, fetched: read.fetched, fromStore: read.fromStore, ms: read.ms } }, ...remembered().filter((p) => p.id !== SELF_ID)]);
  state.self = { from, commit: read.commit, files: read.files.length, fetched: read.fetched, fromStore: read.fromStore ?? 0, fetchMs: read.ms };
  return choose(SELF_ID);
})().catch((error) => { say(`Hologram's own model was not opened: ${error?.message ?? error}`); }).finally(() => { openingSelf = null; }));

// ---- the panel, served as the editor's extension serves it ----------------------------------------------------------
const frame = () => $("chat").contentWindow;
const post = (message) => frame().postMessage(message, location.origin);
// (With no project open, a call is refused as a promise is, so whoever asked can catch it: while one project is being
// left for another there is a moment with none.)
const door = (call, args) => (!state.open ? Promise.reject(Object.assign(new Error("no project is open"), { code: "home.project" })) : answer({ kernels: state.h.kernels, walled: true, space: { workspace: state.open.space.workspace, storage: state.open.space.storage }, build: {}, ai: state.open.ai, voice: state.voice, notify: (value) => { post({ type: "stream", ...value }); followSurfaces(value); } }, call, [args]));

// A surface module (an interface as LexLean data, surface.mjs) of the open project as the agent's branch has it: the
// one named, else the project's first by path. What the right panel's Preview draws (agents-aside.mjs).
function surfaceOf(path = null) {
  const open = state.open;
  if (!open?.ai?.branch?.vfs) return null;
  const text = (vfs, rel) => { try { const bytes = vfs.fs.readFile(`/workspace/${rel}`); return typeof bytes === "string" ? bytes : new TextDecoder().decode(bytes); } catch { return null; } };
  const found = (rel) => { const mine = text(open.ai.branch.vfs, rel); return mine !== null && isSurface(mine) ? { path: rel, text: mine, source: mine === text(open.live, rel) ? "project" : "branch" } : null; };
  if (path) return found(String(path).replace(/^\/+/, ""));
  for (const rel of [...filesOf(open.ai.branch.vfs, "/workspace").keys()].filter((p) => p.endsWith(".lex.tex") && !p.split("/").includes(".prism")).sort()) { const surface = found(rel); if (surface) return surface; }
  return null;
}
// Q's changes to a surface, as each lands on its branch: the Preview draws the branch's module at once, before its
// check and before it is kept, as the editor's preview does (ide-extension/extension.js followSurfaces).
function followSurfaces(value) {
  if (value?.kind !== "calls") return;
  for (const c of value.calls ?? []) {
    const path = c?.answer === "ok" && typeof c.result?.written === "string" ? c.result.written : null;
    if (path?.endsWith(".lex.tex") && surfaceOf(path)) panel.surfaceChanged(path).catch(() => {});
  }
}

// Talking to the agent (ide-voice.mjs; docs/SPEECH-TO-SPEECH.md): the panel's one microphone button. This page holds
// the microphone, the speech engines and the speaker, as space.html does for the editor, and they are loaded only at
// the person's first press: the address is not a literal, so the home's bundle does not carry them. The press goes
// through the same door (ai.voice), which the voice word decides; it needs no project, since the first thing said
// begins one, as the first thing typed does.
let voiceOpening = null;
const voiceOf = () => (voiceOpening ??= (async () => {
  const h = await library();
  const { ideVoice } = await import(new URL("./ide-voice.mjs", import.meta.url).href);
  return (state.voice = ideVoice({ kernels: h.kernels, store: h.store }));
})().catch((error) => { voiceOpening = null; throw error; }));
const talk = async (args) => answer({ kernels: state.h.kernels, walled: true, space: { workspace: state.open?.space.workspace ?? null, storage: state.open?.space.storage ?? null }, build: {}, ai: state.open?.ai ?? {}, voice: await voiceOf(), notify: (value) => post({ type: "stream", ...value }) }, "ai.voice", [args]);

async function review() {
  panel.refresh(); // what the agent's kept changes left in the project
  const files = await door("ai.review", {}).catch(() => []);
  state.changes = files.map((f) => ({ path: f.path, added: f.added, removed: f.removed }));
  if (state.open) state.changed.set(state.open.id, files.length);
  post({ type: "review", files: files.map((f) => ({ path: f.path, added: f.added, removed: f.removed, hunks: f.hunks.length })) });
  panel.refresh();
  return files;
}
function shown() {
  const project = state.open;
  // A new chat says nothing at the top; a project's chat is named by its project.
  $("title").textContent = project ? project.name : "";
  $("ide").href = project ? `./space.html#new=${project.id}` : "./space.html#new";
  $("new-chat").setAttribute("aria-current", project ? "false" : "true");
  const list = remembered();
  const start = $("start");
  start.replaceChildren(new Option("Start from scratch", ""), ...list.map((p) => new Option(p.name, p.id)));
  start.value = project?.id ?? "";
  $("start-name").textContent = project ? (list.find((p) => p.id === project.id)?.name ?? "This project") : "Start from scratch";
  // The person's named agents have their own list above (agents-roster.mjs); a project here is one that is not an agent's.
  agentsList.draw();
  side.draw({ list: list.filter((p) => !p.agent), current: project?.id ?? null, working: state.working, unread: state.unread, changes: state.changed });
  commands();
  panel.refresh();
  $("side-back").disabled = state.at <= 0;
  $("side-forward").disabled = state.at >= state.visited.length - 1;
  if (state.ready) post({ type: "history", chats: (list.find((p) => p.id === project?.id)?.chats ?? []).map((c) => ({ note: c.title, at: c.at })) });
}
async function choose(id, { visit = true } = {}) {
  if ((state.open?.id ?? "") === id) return;
  // Back and forward walk the chats visited, as a browser does: a new visit drops what was ahead.
  if (visit) { state.visited = [...state.visited.slice(0, state.at + 1), id].slice(-50); state.at = state.visited.length - 1; }
  state.open = null;
  state.changes = []; state.task = null; state.since = null;
  state.unread.delete(id);
  if (id !== "") {
    say("Opening the project…");
    state.choosing = projectFor(id, "");
    try {
      state.open = await state.choosing; say(""); offerModels().catch(() => {});
      // What Q's branch already holds is in the Session tab from the start (the chat shows it once asked).
      const opened = state.open;
      door("ai.review", {}).then((files) => { if (state.open === opened) { state.changes = files.map((f) => ({ path: f.path, added: f.added, removed: f.removed })); panel.refresh(); } }, () => {});
    } catch (error) { say(`Not opened: ${error?.message ?? error}`); } finally { state.choosing = null; }
  } else say("");
  // A reopened agent's conversation may already be on screen (state.early): it is not cleared for a new chat.
  if (state.early !== id) post({ type: "new" });
  shown();
  // The agent last open is the one a reload comes back to; "New chat" is Q's, and comes back to nothing.
  try { if (id !== "" && remembered().find((p) => p.id === id)?.agent) localStorage.setItem(LAST, id); else localStorage.removeItem(LAST); } catch { /* not remembered */ }
  await restoreChats();
}
/**
 * The open project's conversation, read back from its stored transcript chain (agent-session.mjs restore) and shown
 * in the panel as it was. Nothing is asked of a model, and nothing is sent anywhere.
 */
async function restoreChats() {
  const project = state.open;
  if (!project?.ai.restore || !state.ready) return;
  const t0 = performance.now();
  const chats = await project.ai.restore().catch(() => []);
  if (state.open !== project) return;
  // Shown already, read straight from the store while the project opened: the session now holds the same chats, so a
  // follow-up is sent with them, and nothing is drawn again.
  if (state.early === project.id) { state.early = null; return; }
  state.early = null;
  state.restoring = { t0, chats: chats.length };
  post({ type: "restore", chats: chats.filter((c) => c.chat), note: DESK["restore.note"], stopped: DESK["restore.stopped"], replace: true });
}

// A question handed over in the address (#ask=…): the desktop's Q sends what it cannot do itself here. It is put to
// the agent as if typed, once, and the address is cleared so a reload does not ask it again.
function askFromAddress() {
  const asked = new URLSearchParams(location.hash.slice(1)).get("ask");
  if (!asked?.trim() || !state.ready) return;
  history.replaceState(null, "", location.pathname + location.search);
  post({ type: "new", prompt: asked.trim().slice(0, 4000) });
}
window.addEventListener("hashchange", askFromAddress);

/** The open project's own commands (.cursor/commands), told to the panel for its / menu. */
async function commands() {
  const list = state.open ? await projectCommands(state.open.space.workspace).catch(() => []) : [];
  if (state.ready) post({ type: "commands", commands: list });
  // Its skills and custom agents that the extend word let load (agent-extend.mjs), by name; and its hooks, said
  // once: they are listed and never run.
  const found = state.open ? await door("ai.extensions", {}).catch(() => null) : null;
  const loaded = (list) => (list ?? []).filter((e) => e.state === "loaded").map(({ name, description }) => ({ name, description }));
  if (state.ready) post({ type: "extensions", skills: loaded(found?.skills), agents: loaded(found?.agents), asked: [...(found?.skills ?? []), ...(found?.agents ?? [])].filter((e) => e.state === "asked").length, servers: (found?.servers ?? []).filter((e) => e.state === "asked").length });
  if (found?.hooks?.length && state.hooksSaid !== state.open.id) { state.hooksSaid = state.open.id; say(`This project has ${found.hooks.length} hook${found.hooks.length === 1 ? "" : "s"}. Hooks are not run here: state one as a rule, or as a guarantee of the model.`); }
}

// Where the panel says an empty chat's composer is: the pickers are put just above it, and back in their row once
// something has been said.
function place(m) {
  const where = $("where");
  const floating = m.fresh === true && Number.isFinite(m.top) && Number.isFinite(m.left);
  where.classList.toggle("floating", floating);
  if (!floating) { where.style.top = where.style.left = where.style.width = ""; return; }
  const frame = $("chat").getBoundingClientRect(), within = $("main").getBoundingClientRect();
  where.style.left = `${frame.left - within.left + m.left}px`;
  where.style.width = `${Math.max(0, frame.width - 2 * m.left)}px`;
  where.style.top = `${Math.max(0, frame.top - within.top + m.top - where.offsetHeight - 4)}px`;
}

// Cursor's model picker: Auto, then every model granted in the AI settings, offered when the panel is ready and again
// when the settings close (a model granted a moment ago is there). The one picked goes with each request; the session
// calls it with its own key, or refuses a name it has no grant for.
// A named agent with a model of its own (B11) uses it when the picker says Auto; a model picked for one request wins.
const picked = (m) => (typeof m.model === "string" && m.model !== "Auto" ? { model: m.model } : state.open?.agent?.model ? { model: state.open.agent.model } : {});
async function offerModels() {
  // In a project, the models its own session may call (what the menu offers is what a request reaches); before one is
  // open, the person's own grants.
  const models = state.open?.ai?.models ? await state.open.ai.models().catch(() => [])
    : ((await settingsFor(await library(), HOME).catch(() => null))?.models ?? []);
  post({ type: "models", models: models.map((x) => x.model) });
}

async function fromPanel(m) {
  if (m.type === "layout") { place(m); return; }
  try {
    if (m.type === "ready") {
      state.ready = true;
      state.timings.ready ??= performance.now();
      shown();
      askFromAddress();
      await offerModels();
      // After a reload, the agent that was open is opened again, with its conversation.
      const last = (() => { try { return localStorage.getItem(LAST); } catch { return null; } })();
      if (last && !state.open && !location.hash && remembered().some((p) => p.id === last && p.agent)) {
        state.reopened = true;
        // The conversation is read from the store as soon as the store is open, and shown while the project itself is
        // still being opened (its files mirrored, its branch opened): reading it needs no session (conversationsOf).
        state.early = last;
        $("start").value = last;
        $("title").textContent = remembered().find((p) => p.id === last)?.name ?? "";
        library().then(async (h) => {
          const t0 = performance.now();
          const chats = await conversationsOf(h.store, transcriptOf(last)).catch(() => []);
          if (state.early !== last || state.open) return;
          state.restoring = { t0, chats: chats.length };
          post({ type: "restore", chats: chats.filter((c) => c.chat), note: DESK["restore.note"], stopped: DESK["restore.stopped"], replace: true });
        }).catch(() => {});
        await choose(last);
      }
    } else if (m.type === "restored") {
      // The panel has drawn the conversation it was given: how long that took, and since the page began when it was the reload's own.
      if (state.restoring) { state.timings.restore = performance.now() - state.restoring.t0; if (state.reopened) { state.timings.restoredSinceLoad ??= performance.now(); } state.restoring = null; }
    } else if (m.type === "send") {
      state.sent += 1;
      // Q may need Linux for this: the person's computer starts waking now, while the model reads the message.
      computerNow.warm();
      // The person's first message begins the project: from scratch, a new Prism app by init; else the one chosen.
      // (A project begun by the first message is where this visit now is, for back and forward.)
      // A project being opened (a reopened agent) is waited for: what is typed into its conversation is its own.
      if (!state.open && state.choosing) await state.choosing.catch(() => {});
      if (!state.open) { state.open = await projectFor($("start").value, m.text); state.visited[state.at] = state.open.id; shown(); offerModels().catch(() => {}); }
      const project = state.open;
      say("");
      const files = (m.context ?? []).filter((c) => typeof c === "string");
      const mentions = (m.context ?? []).filter((c) => c && typeof c === "object" && !c.problems);
      const point = await door("ai.checkpoint", { note: String(m.text).slice(0, 80) }).catch(() => null);
      const list = remembered();
      const mine = list.find((p) => p.id === project.id);
      if (mine) { mine.chats = [{ title: String(m.text).slice(0, 80), at: Date.now() }, ...(mine.chats ?? [])].slice(0, 20); remember(list); shown(); }
      state.working.add(project.id); state.task = String(m.text).slice(0, 80); state.since = Date.now(); state.model = typeof m.model === "string" ? m.model : state.model; shown(); panel.refresh();
      state.streaming = m.id;
      const result = await (m.mode === "ask"
        ? door("ai.chat", { question: m.text, files, context: mentions, stream: m.id, voice: m.voice === true, ...(m.steer === "queue" || m.steer === "now" ? { steer: m.steer } : {}), ...(typeof m.chat === "string" ? { chat: m.chat } : {}), ...(Array.isArray(m.use) ? { use: m.use } : {}), ...picked(m) })
        : door("ai.run", { goal: m.text, files, context: mentions, mode: m.mode, stream: m.id, voice: m.voice === true, ...(m.steer === "queue" || m.steer === "now" ? { steer: m.steer } : {}), ...(typeof m.chat === "string" ? { chat: m.chat } : {}), ...(Array.isArray(m.use) ? { use: m.use } : {}), ...picked(m) })).finally(() => { state.working.delete(project.id); if (state.streaming === m.id) state.streaming = null; if (state.open?.id !== project.id) state.unread.add(project.id); shown(); panel.refresh(); });
      // A message sent now was handed to the run under way: it has no answer of its own.
      if (result?.steered === true) { post({ type: "steered", id: m.id }); return; }
      post({ type: "answer", id: m.id, result, checkpoint: point?.n ?? null });
      await review();
      shown();
    } else if (m.type === "voice") {
      // The answer to a press is told to the panel even when it is a refusal, so its button never stays waiting.
      const result = await talk({ action: m.action, approval: m.approval === true }).catch((error) => ({ answer: "refuse", message: String(error?.message ?? error) }));
      post({ type: "voice", result });
    } else if (m.type === "files") {
      if (!state.open) { post({ type: "files", files: [] }); return; }
      const skip = new Set(["node_modules", ".git", ".prism", ".claude", ".agents"]);
      const entries = await walk(state.open.space.workspace, { path: "", limit: 2000 });
      post({ type: "files", files: entries.filter((e) => !e.dir && !e.path.split("/").some((part) => skip.has(part))).map((e) => e.path) });
    } else if (m.type === "review") await review();
    else if (m.type === "keepAll" || m.type === "undoAll") {
      const files = await door("ai.review", {});
      // Keeping is a two-way door: the live files are kept by their label before the first is accepted, so Undo puts
      // back exactly what was there.
      const before = m.type === "keepAll" ? (await door("ai.snapshotLive", {}).catch(() => null))?.undo ?? null : null;
      for (const f of files) await door("ai.file", { path: f.path, action: m.type === "keepAll" ? "accept" : "reject" });
      // What the person kept goes to their own stored project, where the editor behind the IDE link and the panel's
      // File tab read it. Keeping a file puts it in the session's live tree (agent-review.mjs); the stored project is
      // the person's, so it is written here, as the person, file by file: what is there now, or its removal.
      if (m.type === "keepAll") {
        const project = state.open;
        for (const f of files) {
          let bytes = null;
          try { bytes = project.live.fs.readFile(`/workspace/${f.path}`); } catch { bytes = null; }
          if (bytes === null) await project.space.workspace.delete(f.path).catch(() => null);
          else await project.space.workspace.writeFile(f.path, typeof bytes === "string" ? enc.encode(bytes) : bytes);
        }
        await door("ai.promote", { accept: true }).catch(() => null);
        // What was kept is listed in the project's Library (agent-library.mjs), and what was removed leaves it.
        const gone = (f) => { try { project.live.fs.readFile(`/workspace/${f.path}`); return false; } catch { return true; } };
        await project.library.keep(files.filter((f) => !gone(f)).map((f) => f.path)).catch(() => null);
        await project.library.drop(files.filter(gone).map((f) => f.path)).catch(() => null);
        state.keptNow = files.map((f) => f.path);
        state.undo = before;
        post({ type: "kept", undo: Boolean(state.undo) });
        followSelf("fresh").catch(() => {});
      }
      await review();
    } else if (m.type === "undoKeep") {
      // The person's Undo after Keep all: the live tree, and their stored project, back to the snapshot taken before.
      const undo = state.undo; state.undo = null;
      if (undo) await door("ai.undoPromote", { undo, accept: true }).catch(() => null);
      if (undo && state.open && state.keptNow) await state.open.library.drop(state.keptNow).catch(() => null);
      state.keptNow = null;
      post({ type: "kept", undo: false });
      followSelf("fresh").catch(() => {});
      await review();
    } else if (m.type === "trust") { if (state.open) { await door("ai.trustProject", { trust: m.answer === true }).catch(() => null); await commands(); } }
    else if (m.type === "stop") await door("ai.stop", {}).catch(() => null);
    else if (m.type === "fork") { if (state.open) await door("ai.fork", { from: m.from, to: m.to, turns: m.turns }).catch(() => null); }
    else if (m.type === "forget") { if (state.open) await door("ai.forget", { chat: m.chat }).catch(() => null); }
    else if (m.type === "consent") await door("ai.consent", { stream: m.stream, ids: m.ids ?? [] });
    // Q's helpers, as Cursor shows background agents: kept (merged into Q's branch) or undone (discarded) by the person.
    else if (m.type === "helper") { if (state.open) { const result = await door("ai.helpers", { action: m.action === "merge" ? "merge" : "discard", id: m.id }); post({ type: "helpers", helpers: await door("ai.helpers", {}), result }); await review(); } }
    // "Save as skill": Q proposes one from the last run that finished; the person's yes keeps it (after its checks pass).
    else if (m.type === "helpers") { if (state.open) post({ type: "helpers", helpers: await door("ai.helpers", {}) }); }
    else if (m.type === "learn") { if (state.open) post({ type: "skill", proposal: await door("ai.learn", { model: m.model }) }); }
    else if (m.type === "adopt") { if (state.open) post({ type: "skill", adopted: await door("ai.adopt", { consent: m.consent === true }) }); }
    else if (m.type === "restore") { await door("ai.restore", { n: m.n }); await review(); }
    else if (m.type === "open" && state.open) window.open(`./space.html#new=${state.open.id}`, "_blank", "noopener");
  } catch (error) {
    post({ type: "error", id: m.id, message: String(error?.message ?? error) });
    say(String(error?.message ?? error));
  }
}

// ---- the page --------------------------------------------------------------------------------------------------------
window.addEventListener("message", (event) => {
  if (event.source !== frame() || event.origin !== location.origin || event.data?.holospacePanel !== 1) return;
  fromPanel(event.data.message ?? {});
});
// The panel is loaded only now, with the listener above in place: its first word, "ready", is heard.
$("chat").src = "./agents-panel.html";
// Ctrl/Cmd+Shift+Space talks, as in the editor (the extension's holospace.talk), when the page itself has the keys.
window.addEventListener("keydown", (event) => { if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.code === "Space") { event.preventDefault(); post({ type: "talk" }); } });
$("new-chat").addEventListener("click", () => choose(""));
// The right panel: the open project's files (with LexLean's word on a model), its shell, and the way to its app.
const panel = aside({
  root: $("aside"),
  project: () => state.open,
  toolchain: () => state.toolchain,
  check: (path) => door("ai.check", { path }),
  projection: (path) => door("ai.projection", { path }),
  surface: (path) => surfaceOf(path),
  // The Session tab: this chat's project, where it runs, its model, Q's changes and what runs now.
  session: () => (!state.open ? null : { project: state.open.name, where: state.open.id === SELF_ID ? "Hologram itself" : null, runOn: "This tab", model: state.model ?? "Auto", changes: state.changes ?? [], working: state.working.has(state.open.id), task: state.task ?? null, since: state.since ?? null }),
  ideLink: () => $("ide").href,
  walk: (workspace) => walk(workspace, { path: "", limit: 2000 }),
  // An element pointed at in the preview: its module as a pill, and a line naming the element by its id in the model.
  // Marks on the preview (point, draw, box, note): each names elements of the model by id, all said in one line.
  onPick: ({ path, id, slot, text, marks }) => {
    // A mark on a web page names the page (an @Web pill), not a file.
    if (path) post({ type: "pills", pills: [/^https?:\/\//.test(path) ? { web: path } : { path }] });
    const said = marks?.length ? marks.join("; ") : `the ${slot} \`${id}\`${text ? ` ("${text}")` : ""}`;
    post({ type: "fill", text: `In ${path ?? "the interface"}, ${said}: ` });
  },
  // The Changes tab: Q's branch hunk by hunk; its Keep all and Undo all are the chat's, the person's own.
  changes: () => door("ai.review", {}),
  // The Browser tab reads a site that refuses a page through the router extension, when the person has it: its id
  // from the address (?router=…), kept for the next visit. Each page's bytes are kept in the store by their label.
  extension: () => { try { const id = new URLSearchParams(location.search).get("router"); if (id) localStorage.setItem("holospace.router", id); return id ?? localStorage.getItem("holospace.router"); } catch { return null; } },
  keepPage: async (bytes) => { if (state.h?.store) await state.h.store.putBlob(bytes); },
  onKeep: (keep) => fromPanel({ type: keep ? "keepAll" : "undoAll" }),
  desk: DESK,
  hold: holdNow,
  library: () => libraryNow(),
  agentFile: (path) => branchFile(path),
  appView: { mount: (frame) => mountApp(frame) },
  computer: computerNow,
  attachDisplay,
  onChange: () => { $("aside-toggle").setAttribute("aria-pressed", String(panel.isOpen())); $("aside-toggle").setAttribute("aria-label", panel.isOpen() ? "Hide the panel" : "Show the panel"); },
});
$("aside-toggle").addEventListener("click", () => panel.toggle());
// The details frame at the chat's right: what this chat runs on and with, each a fact this page holds (agents-aside.mjs).
// The settings are read again at most every 30 s (they pass the team policy word); the rest is read each time it draws.
let detailsSettings = { at: 0, value: null };
let kernelPin = null;
const detailsFrame = details({
  root: $("details"),
  onOpen: (kind) => panel.open(kind),
  facts: async () => {
    const h = state.h ?? null;
    if (h && Date.now() - detailsSettings.at > 30_000) detailsSettings = { at: Date.now(), value: await settingsFor(h, state.open?.id ?? HOME).catch(() => null) };
    const own = detailsSettings.value;
    kernelPin ??= fetch("./kernels/kernel.json").then((r) => r.json()).catch(() => null);
    const pin = await kernelPin;
    const kernels = pin ? [{ name: "holospace", blake3: pin.blake3, vectors: pin.vectors, words: [] }, ...(pin.onDemand ?? []).map((k) => ({ name: k.name, blake3: k.blake3, vectors: k.vectors, words: k.words }))] : [];
    const budget = h ? await budgetOf(h).state().catch(() => null) : null;
    const now = computerNow.state();
    return {
      runOn: "This tab", model: state.model ?? "Auto",
      project: state.open ? { name: state.open.name, where: state.open.id === SELF_ID ? "Hologram itself" : null, label: state.open.label ?? null } : null,
      changes: state.changes ?? [], working: state.open ? state.working.has(state.open.id) : false, task: state.task ?? null, since: state.since ?? null,
      computer: { state: now, word: DESK[`computer.${now}`] ?? now },
      privacy: own?.privacy ?? null, allowed: own?.allowed ?? null,
      budget, connectors: (own?.mcp ?? []).map((m) => ({ name: m.name, url: m.url, grant: m.grant })), kernels,
    };
  },
});
const detailsPressed = () => { $("details-toggle").setAttribute("aria-pressed", String(detailsFrame.isOpen())); $("details-toggle").setAttribute("aria-label", detailsFrame.isOpen() ? "Hide the details" : "Show the details"); };
$("details-toggle").addEventListener("click", () => { detailsFrame.toggle(); try { localStorage.setItem("holospace.details", detailsFrame.isOpen() ? "1" : "0"); } catch { /* storage refused */ } detailsPressed(); });
// Open as the person left it; open by default on a screen wide enough for it beside the chat.
detailsFrame.show((() => { try { const kept = localStorage.getItem("holospace.details"); return kept === null ? window.innerWidth >= 1280 : kept === "1"; } catch { return false; } })());
detailsPressed();
// The agents (agents-roster.mjs): Q first, then the person's named agents. Each act is the roster word's to decide.
const agentsList = agentsSide({
  list: $("agents"), card: $("agent-card"),
  kernels: () => state.h.kernels,
  remembered, remember,
  open: () => state.open,
  choose: (id) => choose(id),
  // A new agent begins as a project does, by init, under its own name; it is listed as an agent, not as a project.
  begin: async (name) => { await library(); const made = await projectFor("", name); remember(remembered().map((p) => (p.id === made.id ? { ...p, name, agent: { pinned: false } } : p))); return made; },
  project: async (id) => (state.open?.id === id ? state.open : projectFor(id, "")),
  q: async () => { const s = await settingsFor(await library(), HOME).catch(() => null); return { allowed: s?.allowed ?? "write", hosts: s?.web?.hosts ?? [], models: (s?.models ?? []).map((m) => m.model) }; },
  forget: (id) => forgetProject(id),
  menu: (button, groups) => openPick(button, { groups }),
  working: (id) => state.working.has(id),
  say,
  changed: () => shown(),
});

// The sidebar's icons: hide it, search, and back and forward between the chats visited.
const sideHidden = (on) => { document.body.classList.toggle("side-hidden", on); $("side-show").hidden = !on; };
$("side-hide").addEventListener("click", () => sideHidden(true));
$("side-show").addEventListener("click", () => sideHidden(false));
const step = (by) => { const to = state.at + by; if (to < 0 || to >= state.visited.length) return; state.at = to; choose(state.visited[to], { visit: false }).then(shown); };
$("side-back").addEventListener("click", () => step(-1));
$("side-forward").addEventListener("click", () => step(1));
const find = finder({
  root: $("find"),
  sources: () => ({
    projects: remembered().map((p) => ({ name: p.name, age: ageOf(p.at), chats: (p.chats ?? []).map((c) => c.title), open: () => choose(p.id) })),
    files: async () => {
      if (!state.open) return [];
      const skip = new Set(["node_modules", ".git", ".prism", ".claude", ".agents", "target"]);
      return (await walk(state.open.space.workspace, { path: "", limit: 2000 })).filter((e) => !e.dir && !e.path.split("/").some((part) => skip.has(part))).map((e) => ({ path: e.path, open: () => panel.openFile(e.path) }));
    },
    actions: [
      { name: "New chat", hint: "", run: () => choose("") },
      { name: "Customize", hint: "keys, models, MCP servers", run: () => $("customize").click() },
      { name: panel.isOpen() ? "Hide the panel" : "Show the panel", hint: "files, terminal, app", run: () => panel.toggle() },
      { name: "Open a terminal", hint: "in the panel", run: () => panel.open("terminal") },
      { name: "Open in the editor", hint: "IDE ↗", run: () => globalThis.open($("ide").href, "_blank", "noopener") },
      ...[["plan", "Plan mode"], ["agent", "Agent mode"], ["debug", "Debug mode"], ["ask", "Ask mode"]].map(([id, name]) => ({ name, hint: "mode", run: () => { if (state.ready) post({ type: "mode", id }); } })),
    ],
  }),
});
$("side-find").addEventListener("click", () => find.open());
$("side-search").addEventListener("click", () => find.open());
$("side-new-section").addEventListener("click", () => side.newSection());
$("start").addEventListener("change", () => choose($("start").value));

// The pickers (docs/GROK-BUILD-OBSERVED.md): each opens a small panel under itself, with a search over what it lists.
// What is chosen is kept in the page's two selects, as before; the panel is only how a person chooses.
const SVG = "http://www.w3.org/2000/svg";
const glyph = (d) => { const s = document.createElementNS(SVG, "svg"); s.setAttribute("viewBox", "0 0 24 24"); s.setAttribute("aria-hidden", "true"); const p = document.createElementNS(SVG, "path"); p.setAttribute("d", d); s.append(p); return s; };
const TICK = "M5 12.5l4.5 4.5L19 7.5", PLUS = "M12 5v14M5 12h14", FOLDER = "M4 7h6l2 2h8v9H4z", LAPTOP = "M5 6h14v9H5zM3 18h18";
let picking = null;
function closePick() {
  if (!picking) return;
  $("pick").hidden = true;
  $("pick-back").hidden = true;
  picking.setAttribute("aria-expanded", "false");
  picking = null;
}
function openPick(button, { placeholder = null, groups }) {
  if (picking === button) return closePick();
  closePick();
  picking = button;
  button.setAttribute("aria-expanded", "true");
  const search = $("pick-search");
  search.hidden = placeholder === null;
  search.placeholder = placeholder ?? "";
  search.value = "";
  const draw = () => {
    const wanted = search.value.trim().toLowerCase();
    const rows = [];
    for (const group of groups()) {
      const options = group.options.filter((o) => wanted === "" || o.name.toLowerCase().includes(wanted));
      if (!options.length) continue;
      rows.push(Object.assign(document.createElement("h4"), { textContent: group.title }));
      for (const o of options) {
        const row = Object.assign(document.createElement("button"), { type: "button", className: "opt" });
        row.setAttribute("role", "option");
        row.setAttribute("aria-selected", String(o.chosen === true));
        row.append(glyph(o.icon), Object.assign(document.createElement("span"), { className: "name", textContent: o.name }));
        if (o.age) row.append(Object.assign(document.createElement("span"), { className: "age", textContent: o.age }));
        if (o.chosen) row.append(glyph(TICK));
        row.addEventListener("click", () => { closePick(); o.pick(); });
        rows.push(row);
      }
    }
    $("pick-list").replaceChildren(...(rows.length ? rows : [Object.assign(document.createElement("div"), { className: "none", textContent: "Nothing by that name." })]));
  };
  search.oninput = draw;
  draw();
  const pick = $("pick");
  pick.hidden = false;
  $("pick-back").hidden = false; // over the chat's frame, so a press there closes the panel and is not lost in the frame
  const at = button.getBoundingClientRect(), within = $("main").getBoundingClientRect();
  pick.style.left = `${Math.max(8, Math.min(at.left - within.left, within.width - pick.offsetWidth - 8))}px`;
  pick.style.top = `${at.bottom - within.top + 6}px`;
  (search.hidden ? pick.querySelector(".opt") : search)?.focus({ preventScroll: true });
}
$("start-pick").addEventListener("click", () => openPick($("start-pick"), {
  placeholder: "Search projects…",
  groups: () => [
    { title: "Recents", options: [{ name: "Start from scratch", icon: PLUS, chosen: !state.open, pick: () => choose("") },
      // Hologram's own model, read from its repository once; listed with the projects after that.
      ...(remembered().some((p) => p.id === SELF_ID) ? [] : [{ name: "Hologram itself", icon: FOLDER, chosen: false, pick: () => openSelf() }])] },
    // A narrow window has no sidebar: the agents are chosen, and one is made, from here too.
    { title: DESK["agents.title"], options: agentsList.options() },
    { title: "Projects", options: remembered().filter((p) => !p.agent).map((p) => ({ name: p.name, icon: FOLDER, age: ageOf(p.at), chosen: state.open?.id === p.id, pick: () => choose(p.id) })) },
  ],
}));
$("run-pick").addEventListener("click", () => openPick($("run-pick"), { groups: () => [{ title: "Run on", options: [{ name: "This tab", icon: LAPTOP, chosen: true, pick: () => {} }] }] }));
// Escape closes it. Focus is not held on the button: in Firefox a button of this page that keeps the focus stops the
// next press on the chat's message box from focusing it, and the message box is where a person goes next.
document.addEventListener("keydown", (event) => { if (event.key === "Escape" && picking) { event.preventDefault(); const was = picking; closePick(); was.blur(); } });
document.addEventListener("pointerdown", (event) => { if (picking && !event.target.closest("#pick, .picker")) closePick(); });
$("pick-back").addEventListener("pointerdown", closePick);
// Customize: this page's own AI settings (keys, models, what an agent may do), which a new project begins with.
let settingsOpened = null;
$("customize").addEventListener("click", async () => {
  $("settings").hidden = false;
  settingsOpened ??= (async () => {
    const h = await library();
    const { agentPanel } = await import("./agent-panel.mjs");
    return agentPanel({ root: $("settings-root"), secrets: state.vault.secrets, store: h.store, space: HOME, plugins: await pluginsOf(h), kit: () => fetch(new URL("./plugins/surface-kit.holo", import.meta.url)).then((r) => r.arrayBuffer()), catalogue: catalogueOf(), addSkill: (name) => addSkillNamed(h, name) });
  })().catch((error) => { settingsOpened = null; say(`The settings could not open: ${error?.message ?? error}`); });
  // The screen as the person's own Hologram has it now, where they have kept a change to its model (followSelf).
  followSelf("none").catch(() => {});
});
$("settings-close").addEventListener("click", () => { $("settings").hidden = true; offerModels().catch(() => {}); });
// A deeplink in this page's own address (agent-link.mjs): read once, taken out of the address so a reload does not
// ask again, and followed only after the person says yes on the card. A prompt fills the message box; nothing is sent.
const linked = parseLink(location.hash);
if (linked) {
  history.replaceState(null, "", location.pathname + location.search);
  const consent = (link, words) => new Promise((answer) => {
    $("link-title").textContent = words.title;
    $("link-detail").textContent = words.detail;
    $("link-note").textContent = words.note;
    const done = (yes) => { $("link").hidden = true; $("link-yes").onclick = null; $("link-no").onclick = null; answer(yes); };
    $("link-yes").onclick = () => done(true);
    $("link-no").onclick = () => done(false);
    $("link").hidden = false;
    $("link-no").focus();
  });
  const whenReady = () => new Promise((go) => { const look = () => (state.ready ? go() : setTimeout(look, 50)); look(); });
  const add = linkAdders({
    fill: async (text) => { await whenReady(); post({ type: "fill", text }); },
    // A rule or a command is the open project's own file, written as the person.
    workspace: () => state.open?.space.workspace ?? null,
    // A server goes to the open project's settings, or to the person's own when no project is open.
    settings: {
      read: async () => readSettings((await library()).store, state.open?.id ?? HOME),
      write: async (next) => writeSettings((await library()).store, state.open?.id ?? HOME, next),
      empty: { schema: "holospace/agent-settings/1", models: [], privacy: "private", allowed: "write", budget: { perDay: 200000 }, mcp: [], secrets: [] },
    },
    changed: async (kind) => { if (kind === "command") await commands(); },
  });
  state.link = followLink({ link: linked, source: "address", consent, add }).then((done) => {
    if (done.outcome === "added" && done.kind !== "prompt") say(done.kind === "server" ? "The server was added with no permission. Open Customize to give it a key and class its tools." : `The ${done.kind} was added to this project.`);
    else if (done.outcome === "refused") say(`This link was not followed: ${done.why}.`);
    else if (done.outcome === "invalid") say(`This link could not be read: ${done.why}.`);
    else if (done.outcome === "unsupported") say(`A link that adds a ${done.kind} is not followed here yet.`);
    return done;
  }, (error) => { say(`Not added: ${error?.message ?? error}.`); return { outcome: "failed", code: error?.code ?? null }; });
}
shown();
// The library is opened ahead, so the first message does not wait for it.
library().then(() => { if (!linked) say(""); }, (error) => say(`This page could not start: ${error?.message ?? error}`));
