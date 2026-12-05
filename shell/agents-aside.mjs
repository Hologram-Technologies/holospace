// The home's right panel (docs/GROK-BUILD-OBSERVED.md): a panel beside the chat with tabs, each opened from a card.
// What it shows is the open project's own, read where it is:
//   File      one file of the project, read only. For a LexLean module, what LexLean itself says of it (the pinned
//             LexLean over the project, agent-lexlean.mjs `check`), each diagnostic with its place and what its code
//             means. Nothing is written and no model is called.
//   Terminal  the project's own shell: prism-code's verbs and `lexlean`, as the editor's terminal runs them
//             (check, build, verify, vectors, lexlean …, explain <code>). One line at a time.
//   Preview   the project's interface, where it has one as LexLean data (a surface module, surface.mjs): drawn by the
//             one renderer every surface is drawn by, as Q's branch has it, and drawn again in place as each of
//             Q's changes lands there, before its check and before it is kept (a two-way door: nothing is written
//             by drawing). Opened by itself the first time Q changes a surface. Its controls answer nothing here.
//   App       the project's built app, in a sealed frame as every View is, once a build exists and verifies.
// The panel follows the agent (docs/Q-BOT-PHASE1.md): `follow(step)` is told each step the agent takes, and the File,
// Terminal and App tabs show what it is touching. The person can take the terminal or the app over at any moment;
// who holds each is the hold word's to decide (agent-hold.mjs), and this file only shows it and reports the presses.
// Under the File tab, the Library lists what the agent produced (agent-library.mjs).
// It is the page's own DOM: no frame, nothing fetched, nothing kept. A project must be open; without one each tab
// says so.
import { renderSurface } from "./surface-render.mjs";
import { readSurface } from "./surface.mjs";

const el = (tag, props = {}, ...children) => {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === "text") node.textContent = v;
    else if (k === "class") node.className = v;
    else if (k === "on") for (const [type, f] of Object.entries(v)) node.addEventListener(type, f);
    else if (v === true) node.setAttribute(k, "");
    else if (v !== false && v != null) node.setAttribute(k, v);
  }
  for (const child of children.flat()) if (child != null && child !== false) node.append(child);
  return node;
};
const SVG = "http://www.w3.org/2000/svg";
const glyph = (d) => { const s = document.createElementNS(SVG, "svg"); s.setAttribute("viewBox", "0 0 24 24"); s.setAttribute("aria-hidden", "true"); for (const part of d.split("|")) { const p = document.createElementNS(SVG, "path"); p.setAttribute("d", part); s.append(p); } return s; };
const ICON = { file: "M14 3H7a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V7z|M14 3v4h4", terminal: "M4 5h16v14H4z|M8 10l3 2.5L8 15|M13 15h4", app: "M4 5h16v14H4z|M4 9h16", preview: "M3 12s3.5-6 9-6 9 6 9 6-3.5 6-9 6-9-6-9-6z|M12 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z", plus: "M12 5v14M5 12h14", close: "M7 7l10 10M17 7L7 17", expand: "M9 4H4v5M15 20h5v-5M4 4l6 6M20 20l-6-6" };
const dec = new TextDecoder();
const SKIP = new Set(["node_modules", ".git", ".claude", ".agents", "target"]);
const derivedPath = (path) => path.split("/").includes(".prism");

/**
 * `root`: the panel's element. `project()`: the open project ({ space, name }) or null. `toolchain()`: the pinned
 * toolchain. `check(path)`: LexLean on a module of the project. `ideLink()`: the editor's address for the project.
 * `walk(workspace)`: the project's files. `surface(path)`: a surface module as the agent's branch has it,
 * { path, text, source: "branch" | "project" } or null; with no path, the project's first. Gives { toggle(),
 * open(kind), refresh(), isOpen(), surfaceChanged(path) }.
 */
export function aside({ root, project, toolchain, check, ideLink, walk, projection = async () => null, surface = async () => null, onChange = () => {},
  desk = {}, hold = null, library = async () => [], agentFile = async () => null, appView = null }) {
  const word = (key, what = "") => String(desk[key] ?? key).replace("{what}", what);
  const tabs = [];
  let active = -1, seq = 0;
  const strip = el("div", { class: "aside-tabs", role: "tablist", "aria-label": "Panel tabs" });
  const body = el("div", { class: "aside-body" });
  const add = el("button", { type: "button", class: "aside-icon", "aria-label": "New tab", title: "New tab", on: { click: () => open("new") } }, glyph(ICON.plus));
  const expand = el("button", { type: "button", class: "aside-icon", "aria-label": "Expand the panel", title: "Expand the panel", "aria-pressed": "false", on: { click: () => { const on = !document.body.classList.contains("aside-wide"); document.body.classList.toggle("aside-wide", on); expand.setAttribute("aria-pressed", String(on)); onChange(); } } }, glyph(ICON.expand));
  // In a narrow window the panel is shown in place of the chat: this is the way back to it.
  const back = el("button", { type: "button", class: "aside-icon aside-back", "aria-label": "Back to the chat", title: "Back to the chat", on: { click: () => show(false) } }, glyph("M19 12H5|M11 6l-6 6 6 6"));
  root.replaceChildren(el("div", { class: "aside-head" }, back, strip, add, el("span", { class: "spacer" }), expand), body);

  const none = (text) => el("p", { class: "aside-none", text });
  const TITLES = { new: "New tab", file: "File", terminal: "Terminal", preview: "Preview" };
  TITLES.app = "App";

  // ---- the cards ---------------------------------------------------------------------------------------------------
  function cards(tab) {
    const card = (kind, name, icon, does) => el("button", { type: "button", class: "aside-card", "data-card": kind, title: does, on: { click: () => { if (kind === "app" && !appView) { globalThis.open(ideLink(), "_blank", "noopener"); return; } tab.kind = kind; tab.title = TITLES[kind]; draw(); } } }, glyph(icon), el("span", { text: name }));
    return el("div", { class: "aside-cards" },
      card("file", "File", ICON.file, "A file of this project, read only, with what LexLean says of it"),
      card("terminal", "Terminal", ICON.terminal, "The project's own shell: check, build, verify, lexlean"),
      card("preview", "Preview", ICON.preview, "The project's interface, drawn from its model as Q changes it"),
      appView ? card("app", "App", ICON.app, "The project's built app, here beside the chat") : card("app", "App ↗", ICON.app, "The built app, in the editor"));
  }

  // ---- a file ------------------------------------------------------------------------------------------------------
  async function file(tab) {
    const open = project();
    if (!open) return none("Start or open a project to read its files here.");
    const list = el("div", { class: "aside-files", role: "listbox", "aria-label": "Files of this project" });
    const filter = el("input", { type: "search", class: "aside-filter", placeholder: "Find a file…", "aria-label": "Find a file", autocomplete: "off", spellcheck: "false" });
    const view = el("div", { class: "aside-view" });
    const entries = (await walk(open.space.workspace)).filter((e) => !e.dir && !e.path.split("/").some((part) => SKIP.has(part))).map((e) => e.path);
    // A LexLean module first: the model is what a project is.
    // What the toolchain derived from it (under .prism/) comes last, each said to be what it may be called.
    entries.sort((a, b) => (Number(derivedPath(a)) - Number(derivedPath(b))) || (Number(b.endsWith(".lex.tex")) - Number(a.endsWith(".lex.tex"))) || (a < b ? -1 : a > b ? 1 : 0));
    const show = async (path) => {
      tab.path = path; tab.title = path.split("/").pop();
      paintStrip();
      for (const row of list.children) row.setAttribute("aria-selected", String(row.dataset.path === path));
      view.replaceChildren(none("Reading…"));
      let text = "";
      // A file the agent wrote and the person has not kept yet is read from the agent's branch, and said to be.
      const theirs = await Promise.resolve().then(() => agentFile(path)).catch(() => null);
      try { text = dec.decode(theirs ?? await open.space.workspace.readFile(path)); } catch (error) { view.replaceChildren(none(`Not read: ${error?.message ?? error}`)); return; }
      const lines = text.split("\n");
      const code = el("ol", { class: "aside-code", "aria-label": path }, lines.slice(0, 4000).map((line, i) => el("li", { "data-line": String(i + 1), text: line === "" ? " " : line })));
      const parts = [el("div", { class: "aside-path", "data-from": theirs ? "branch" : "project", text: `${path} · ${theirs ? word("library.branch") : "read only"}` })];
      if (derivedPath(path)) {
        const mark = el("div", { class: "aside-said derived", role: "status", text: "Derived from the model by the toolchain." });
        parts.push(mark);
        Promise.resolve().then(() => projection(path)).then((said) => { if (tab.path === path && said?.derived) { mark.dataset.label = said.label; mark.textContent = said.says; } }, () => {});
      }
      if (path.endsWith(".lex.tex")) {
        const said = el("div", { class: "aside-said", role: "status", text: "LexLean is reading the model…" });
        parts.push(said);
        Promise.resolve().then(() => check(path)).then((result) => {
          if (tab.path !== path) return;
          if (!result?.checked) { said.textContent = `LexLean did not read it: ${result?.reason ?? "no result"}`; return; }
          const mine = result.diagnostics.filter((d) => d.path === path);
          const others = result.diagnostics.length - mine.length;
          said.className = `aside-said ${result.ok ? "ok" : "bad"}`;
          said.replaceChildren(el("div", { class: "aside-verdict", text: result.ok ? `LexLean accepts the model (${result.modules.length} module${result.modules.length === 1 ? "" : "s"}). Lean's kernel proves on check.` : `LexLean refuses the model: ${mine.length} here${others ? `, ${others} in other files` : ""}.` }),
            ...mine.map((d) => el("button", { type: "button", class: `aside-diag ${d.severity}`, title: d.explanation ?? "", on: { click: () => code.querySelector(`[data-line="${d.line}"]`)?.scrollIntoView({ block: "center" }) } },
              el("span", { class: "where", text: `${d.line}:${d.column}` }), el("span", { class: "code", text: d.code }), el("span", { class: "what", text: d.message }), d.explanation ? el("span", { class: "means", text: String(d.explanation).split("\n")[0].slice(0, 240) }) : null)));
          for (const d of mine) code.querySelector(`[data-line="${d.line}"]`)?.classList.add(d.severity === "warning" ? "warn" : "err");
        }, (error) => { if (tab.path === path) said.textContent = `LexLean did not read it: ${error?.message ?? error}`; });
      }
      view.replaceChildren(...parts, code);
    };
    const paintList = () => {
      const wanted = filter.value.trim().toLowerCase();
      const rows = entries.filter((p) => wanted === "" || p.toLowerCase().includes(wanted)).slice(0, 300).map((path) => el("button", { type: "button", class: "aside-file", role: "option", "data-path": path, "aria-selected": String(path === tab.path), title: path, on: { click: () => show(path) } }, el("span", { class: "name", text: path.split("/").pop() }), derivedPath(path) ? el("span", { class: "dir", text: "derived" }) : null, el("span", { class: "dir", text: path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "" })));
      list.replaceChildren(...(rows.length ? rows : [none(entries.length ? "No file by that name." : "This project has no files yet.")]));
    };
    filter.addEventListener("input", paintList);
    paintList();
    // The Library: what the agent produced here, the files not kept yet first. A press shows the file.
    const made = await Promise.resolve().then(() => library()).catch(() => []);
    const shelf = el("div", { class: "aside-library", role: "group", "aria-label": word("library.title") },
      el("h4", { text: word("library.title") }),
      made.length ? made.slice(0, 100).map((m) => el("button", { type: "button", class: "aside-file made", "data-made": m.path, "data-state": m.state, title: m.path, on: { click: () => show(m.path) } }, el("span", { class: "name", text: m.path.split("/").pop() }), el("span", { class: "dir", text: word(m.state === "kept" ? "library.kept" : "library.branch") }))) : el("p", { class: "aside-none small", text: word("library.none") }));
    const known = new Set([...entries, ...made.map((m) => m.path)]);
    const first = tab.path && known.has(tab.path) ? tab.path : entries[0];
    if (first) show(first);
    return el("div", { class: "aside-file-tab" }, el("div", { class: "aside-pick" }, filter, shelf, list), view);
  }

  // ---- the preview: a surface module, drawn as Q's branch has it ---------------------------------------------------
  async function preview(tab) {
    if (!project()) return none("Start or open a project to see its interface here.");
    const said = el("div", { class: "aside-path", role: "status" });
    const stage = el("div", { class: "aside-surface" });
    // A form of the surface is drawn, never sent: its controls answer in the app, not in this preview.
    stage.addEventListener("submit", (event) => event.preventDefault());
    // Drawn again in place: the renderer changes only what the model changed, so a change shows in the next frame.
    tab.paint = async () => {
      const found = await Promise.resolve().then(() => surface(tab.path ?? null)).catch(() => null);
      if (!found) { said.textContent = "This project has no interface as LexLean data yet (a module whose definition is surface)."; return; }
      tab.path = found.path;
      tab.title = `Preview ${found.path.split("/").pop().replace(/\.lex\.tex$/, "")}`;
      const from = performance.now();
      try {
        const did = renderSurface(stage, readSurface(found.text).elements);
        tab.drawn = (tab.drawn ?? 0) + 1;
        stage.dataset.drawn = String(tab.drawn);
        stage.dataset.source = found.source;
        said.textContent = `${found.path} · ${found.source === "branch" ? "as Q's branch has it, not yet kept" : "as the project has it"} · drawn in ${(performance.now() - from).toFixed(1)} ms (${did.created} made, ${did.changed} changed)`;
      } catch (error) { said.textContent = `${found.path} · the last drawing is kept: ${error?.message ?? error}`; }
    };
    await tab.paint();
    return el("div", { class: "aside-preview" }, said, stage);
  }

  // ---- the terminal ------------------------------------------------------------------------------------------------
  // Who holds a surface, said in one line with the one button that changes it. The person's press is put to the hold
  // word by the page (agent-hold.mjs); this only reports it and shows the answer.
  function holdStrip(surface) {
    if (!hold) return null;
    const mine = hold.holder(surface) === "person";
    return el("div", { class: `aside-hold${mine ? " mine" : ""}`, "data-hold": surface, "data-holder": hold.holder(surface), role: "status" },
      el("span", { class: "says", text: word(`hold.${mine ? "person" : "agent"}.${surface}`) }),
      el("button", { type: "button", class: "aside-hold-act", "data-act": mine ? "handback" : "take", text: word(mine ? "hold.back" : "hold.take"), on: { click: async () => { await (mine ? hold.handBack(surface) : hold.take(surface)); } } }));
  }
  // The terminal's screen is the project's one: the person's lines and the agent's are on it together, each marked.
  const SCREEN = [];
  // A screen is one project's: another project starts with a clear one.
  let screenOf = null;
  const mine = () => { const id = project()?.id ?? null; if (id !== screenOf) { SCREEN.length = 0; screenOf = id; } };
  const typed = (text) => { mine(); SCREEN.push(text); if (SCREEN.length > 2000) SCREEN.splice(0, SCREEN.length - 2000); for (const paint of painters) paint(); };
  const painters = new Set();
  function terminal(tab) {
    mine();
    tab.screen = SCREEN;
    const out = el("pre", { class: "aside-screen", "aria-live": "polite", "aria-label": "Terminal output" });
    const line = el("input", { type: "text", class: "aside-line", "aria-label": "A line for the project's shell", placeholder: "check, build, verify, lexlean --version, explain LLP2003 …", autocomplete: "off", spellcheck: "false" });
    const paint = () => { out.textContent = tab.screen.join(""); out.scrollTop = out.scrollHeight; };
    // One terminal is drawn at a time: what the agent types reaches the one on screen.
    painters.clear(); painters.add(paint);
    const run = async () => {
      const text = line.value.trim();
      if (!text || tab.busy) return;
      const open = project();
      line.value = "";
      // The person's line takes the terminal: from here the agent's lines are refused until the hand back.
      if (hold && hold.holder("terminal") !== "person") await hold.personInput("terminal");
      tab.screen.push(`$ ${text}\n`);
      if (!open) { tab.screen.push("Start or open a project first: the shell runs in a project.\n"); paint(); return; }
      tab.busy = true; line.disabled = true; paint();
      const told = (bytes) => { tab.screen.push(dec.decode(bytes)); if (tab.screen.length > 2000) tab.screen.splice(0, tab.screen.length - 2000); paint(); };
      try {
        const ran = await open.space.shell({ toolchain: toolchain() }).run(text, { out: told, err: told });
        if (ran.status !== 0) tab.screen.push(`(ended with ${ran.status})\n`);
      } catch (error) { tab.screen.push(`not run: ${error?.message ?? error}\n`); }
      tab.busy = false; line.disabled = false; paint(); line.focus();
      onChange("ran");
    };
    line.addEventListener("keydown", (event) => { if (event.key === "Enter") { event.preventDefault(); run(); } });
    paint();
    return el("div", { class: "aside-term" }, holdStrip("terminal"), out, el("label", { class: "aside-prompt" }, el("span", { text: "$", "aria-hidden": "true" }), line));
  }

  // ---- the app -----------------------------------------------------------------------------------------------------
  // The project's built app in a sealed frame (view.mjs), mounted by the page once a build exists and verifies. A
  // press inside the frame cannot be seen from here, so the frame taking the focus is what says the person took it.
  let appFrame = null;
  async function app(tab) {
    if (!project()) return none("Start or open a project to see its app here.");
    const frame = el("iframe", { class: "aside-app", title: "The app", referrerpolicy: "no-referrer" });
    const said = el("p", { class: "aside-none", role: "status", text: word("app.building") });
    const link = el("a", { class: "aside-app-link", href: ideLink(), target: "_blank", rel: "noopener", text: "Open in the editor ↗" });
    appFrame = frame;
    frame.hidden = true;
    const box = el("div", { class: "aside-app-tab" }, holdStrip("view"), said, frame, link);
    // Mounted once the frame is in the page: a frame that is not attached has no window to write the View into.
    queueMicrotask(async () => {
      for (let i = 0; i < 40 && !frame.isConnected; i += 1) await new Promise((r) => setTimeout(r, 25));
      const shown = await Promise.resolve().then(() => appView.mount(frame)).catch((error) => ({ shown: false, why: String(error?.message ?? error) }));
      if (appFrame !== frame) return;
      tab.shown = shown.shown === true;
      frame.hidden = !tab.shown;
      said.hidden = tab.shown;
      said.textContent = tab.shown ? "" : shown.why === "none" ? word("app.none") : shown.why === "blocked" ? word("app.blocked") : String(shown.why ?? word("app.none"));
      box.dataset.shown = String(tab.shown);
    });
    return box;
  }
  // A press or a key inside the app takes it too: the page hears it from the View itself (view.mjs serveTouched).

  // ---- following the agent ------------------------------------------------------------------------------------------
  const wide = () => (typeof matchMedia === "function" ? matchMedia("(min-width: 60.01rem)").matches : true);
  /** The tab of this kind, made when there is none, and put in front unless the person holds what is in front. */
  function front(kind, path = null) {
    let at = tabs.findIndex((t) => t.kind === kind && (kind !== "file" || path === null || t.path === path));
    if (at < 0 && kind === "file") at = tabs.findIndex((t) => t.kind === "file" && t.followed);
    if (at < 0) { tabs.push({ id: (seq += 1), kind, title: TITLES[kind], followed: true }); at = tabs.length - 1; }
    if (kind === "file" && path) { tabs[at].path = path; tabs[at].title = path.split("/").pop(); }
    const shownNow = tabs[active];
    const held = hold && shownNow && ((shownNow.kind === "terminal" && hold.holder("terminal") === "person") || (shownNow.kind === "app" && hold.holder("view") === "person"));
    // A narrow window shows the panel in place of the chat: there it is not opened unasked, only kept up to date.
    if (root.hidden && !wide()) return;
    if (held && at !== active) { paintStrip(); return; }
    const moved = at !== active || root.hidden;
    active = at;
    // A tab already in front is drawn again only for a file (its text may have changed): the terminal keeps its
    // screen, and the app keeps its frame, which the agent may be reading at this moment.
    if (root.hidden) show(true); else if (moved || kind === "file") draw(); else paintStrip();
  }
  /**
   * One step of the agent's (agent-hold.mjs withHold): the File tab opens the file it writes, the Terminal shows the
   * line it runs and what came back, the App tab comes forward when it reads or uses the app or a build finishes.
   */
  function follow(step) {
    const input = step.input ?? {};
    const refused = step.phase === "done" && step.surface && step.answer !== "ok" && step.answer !== "ask" && step.answer !== "refuse";
    if (step.surface === "terminal") {
      const line = step.name === "run_command" ? String(input.command ?? "") : `${String(step.name).replace("prism.", "prism-code ")}${input.dir ? ` ${input.dir}` : ""}`;
      if (step.phase === "start") { typed(`Q$ ${line}\n`); front("terminal"); }
      else if (refused) typed(`Q$ ${line}\n(not run: ${step.answer})\n`);
      else if (step.answer === "ok") {
        const r = step.result ?? {};
        const text = typeof r.output === "string" ? r.output : r.report ? (r.report.ok ? "passed" : `failed: ${r.report.diagnostics?.length ?? 0} diagnostics`) : typeof r.error === "string" ? `refused: ${r.message ?? r.error}` : "";
        typed(`${text ? `${text.replace(/\n?$/, "\n")}` : ""}${Number.isInteger(r.status) && r.status !== 0 ? `(ended with ${r.status})\n` : ""}`);
        // A build that passed is what the App tab shows next: an App tab in front is drawn again with it.
        if (step.name === "prism.build" && r.status === 0 && appView && !root.hidden && tabs[active]?.kind === "app") draw();
      }
    } else if (step.surface === "view") {
      if (step.phase === "start" && appView) front("app");
    } else if (step.phase === "done" && step.answer === "ok" && ["write_file", "delete_file", "surface.patch"].includes(step.name) && typeof input.path === "string" && !(step.result && typeof step.result.error === "string")) {
      if (step.name !== "delete_file") front("file", String(input.path).replace(/^\.?\//, ""));
    } else if (step.phase === "start" && step.name === "view_read" && appView) front("app");
  }
  // When who holds a surface changes, only its one line is drawn again: the terminal and the app stay as they are.
  if (hold) hold.watch((surface) => { const old = body.querySelector(`.aside-hold[data-hold="${surface}"]`); if (old) old.replaceWith(holdStrip(surface)); });

  // ---- tabs --------------------------------------------------------------------------------------------------------
  function paintStrip() {
    strip.replaceChildren(...tabs.map((tab, i) => el("div", { class: `aside-tab${i === active ? " active" : ""}` },
      el("button", { type: "button", role: "tab", "aria-selected": String(i === active), title: tab.path ?? tab.title, text: tab.title, on: { click: () => { active = i; draw(); } } }),
      el("button", { type: "button", class: "x", "aria-label": `Close ${tab.title}`, on: { click: () => close(i) } }, glyph(ICON.close)))));
  }
  let drawing = 0;
  async function draw() {
    const mine = (drawing += 1);
    paintStrip();
    const tab = tabs[active];
    if (!tab) { body.replaceChildren(); return; }
    const made = tab.kind === "new" ? cards(tab) : tab.kind === "file" ? await file(tab)
      : tab.kind === "preview" ? await preview(tab)
      : tab.kind === "app" ? await app(tab)
      : terminal(tab);
    if (mine !== drawing) return; // another tab was chosen while this one was being read
    body.replaceChildren(made);
    paintStrip();
    body.querySelector(".aside-line, .aside-filter")?.focus({ preventScroll: true });
  }
  function open(kind = "new") {
    tabs.push({ id: (seq += 1), kind, title: TITLES[kind] ?? "New tab" });
    active = tabs.length - 1;
    if (root.hidden) show(true); else draw();
  }
  function close(i) {
    tabs.splice(i, 1);
    active = Math.min(active > i ? active - 1 : active, tabs.length - 1);
    if (!tabs.length) show(false); else draw();
  }
  function show(on) {
    root.hidden = !on;
    document.body.classList.toggle("aside-open", on);
    if (!on) document.body.classList.remove("aside-wide");
    if (on && !tabs.length) { tabs.push({ id: (seq += 1), kind: "new", title: TITLES.new }); active = 0; }
    if (on) draw();
    onChange();
  }
  /** A file of the project in a File tab of its own (the one already showing it, when there is one). */
  function openFile(path) {
    const at = tabs.findIndex((tab) => tab.kind === "file" && tab.path === path);
    if (at >= 0) active = at; else { tabs.push({ id: (seq += 1), kind: "file", title: path.split("/").pop(), path }); active = tabs.length - 1; }
    if (root.hidden) show(true); else draw();
  }
  /**
   * A surface module changed on the agent's branch: its Preview tab is drawn again in place, or opened beside the chat
   * when there is none yet. Settles once it is drawn.
   */
  async function surfaceChanged(path) {
    const at = tabs.findIndex((tab) => tab.kind === "preview" && (tab.path === path || tab.path == null));
    if (at >= 0 && at === active && !root.hidden && tabs[at].paint) { tabs[at].path = path; await tabs[at].paint(); paintStrip(); return; }
    if (at >= 0) { tabs[at].path = path; active = at; } else { tabs.push({ id: (seq += 1), kind: "preview", title: TITLES.preview, path }); active = tabs.length - 1; }
    if (root.hidden) show(true); else await draw();
  }
  const refresh = () => {
    if (root.hidden) return;
    if (tabs[active]?.kind === "file") draw();
    else if (tabs[active]?.kind === "preview" && tabs[active].paint) tabs[active].paint();
  };
  return { toggle: () => show(root.hidden), open, openFile, refresh, surfaceChanged, isOpen: () => !root.hidden,
    follow, appFrame: () => appFrame, screen: () => SCREEN.join(""), tabs: () => tabs.map((t, i) => ({ kind: t.kind, path: t.path ?? null, active: i === active })) };
}
