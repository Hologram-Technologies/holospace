// The Agent panel (Holospace Agent): Cursor's agent pane, drawn here, decided in the holospace. Every node is made with
// createElement and textContent; nothing is written as markup. It talks only to its extension (acquireVsCodeApi).
(() => {
  const AGENT = "Q"; // the agent's name (agent-name.mjs; held to it by test/agent-name.test.mjs)
  const vscode = typeof acquireVsCodeApi === "function" ? acquireVsCodeApi() : { postMessage: () => {}, getState: () => null, setState: () => {} };
  const NS = "http://www.w3.org/2000/svg";
  const ICONS = {
    plus: ["M12 5v14M5 12h14"], clock: ["M12 7v5l3 2", "circle:12,12,8.5"], more: ["circle:5,12,1.2", "circle:12,12,1.2", "circle:19,12,1.2"],
    agent: ["M8.5 12c-1.4-1.9-2.6-3-4.1-3a3 3 0 0 0 0 6c1.5 0 2.7-1.1 4.1-3zm0 0c1.4 1.9 2.6 3 4.1 3a3 3 0 0 0 0-6c-1.5 0-2.7 1.1-4.1 3z"],
    plan: ["M4 6h2M4 12h2M4 18h2M9 6h11M9 12h11M9 18h11"], debug: ["M9 8a3 3 0 0 1 6 0v1H9z", "M7 10h10v4a5 5 0 0 1-10 0z", "M3 13h4M17 13h4M5 7l2 2M19 7l-2 2M5 19l2-2M19 19l-2-2"],
    ask: ["M5 5h14v10H9l-4 4z"], chev: ["M7 10l5 5 5-5"], at: ["circle:12,12,3.5", "M15.5 12v1.5a2.5 2.5 0 0 0 5 0V12a8.5 8.5 0 1 0-3.3 6.7"],
    folder: ["M3.5 6.5a1 1 0 0 1 1-1h4.5l2 2h8.5a1 1 0 0 1 1 1v9.5a1 1 0 0 1-1 1h-15a1 1 0 0 1-1-1z"],
    branch: ["circle:6.5,5.5,2", "circle:6.5,18.5,2", "circle:17.5,8.5,2", "M6.5 7.5v9M17.5 10.5c0 4-5 3-9.5 6.5"],
    warn: ["M12 4l9 16H3z", "M12 10v4.5M12 17.5v.5"], code: ["M9 7l-5 5 5 5M15 7l5 5-5 5"],
    globe: ["circle:12,12,8.5", "M3.5 12h17M12 3.5c2.5 2.7 2.5 14.3 0 17M12 3.5c-2.5 2.7-2.5 14.3 0 17"], image: ["M4 5h16v14H4z", "M4 16l5-5 4 4 3-3 4 4", "circle:15.5,9,1.3"],
    up: ["M12 19V5M6 11l6-6 6 6"], stop: ["M8 8h8v8H8z"], file: ["M14 3H7a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V7z", "M14 3v4h4"],
    eye: ["M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6z", "circle:12,12,2.5"], edit: ["M4 20h4L19 9l-4-4L4 16z"], term: ["M4 6l5 6-5 6M11 18h9"],
    check: ["M5 12.5l4.5 4.5L19 7.5"], search: ["circle:10.5,10.5,6", "M15 15l5 5"], shield: ["M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6z"],
    mic: ["M12 3.5a3 3 0 0 1 3 3v5.5a3 3 0 0 1-6 0V6.5a3 3 0 0 1 3-3z", "M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v2.5"],
    restore: ["M4 12a8 8 0 1 0 2.4-5.7", "M4 4v4h4"], x: ["M6 6l12 12M18 6L6 18"], copy: ["M8 8h11v11H8z", "M5 16V5h11"], cube: ["M12 2.8 20 7.4v9.2L12 21.2 4 16.6V7.4z", "M12 12 20 7.4M12 12v9.2M12 12 4 7.4"],
  };
  function icon(name) {
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("viewBox", "0 0 24 24"); svg.setAttribute("fill", "none"); svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "1.6"); svg.setAttribute("stroke-linecap", "round"); svg.setAttribute("stroke-linejoin", "round"); svg.setAttribute("aria-hidden", "true");
    for (const d of ICONS[name] ?? []) {
      if (d.startsWith("circle:")) { const [cx, cy, r] = d.slice(7).split(","); const c = document.createElementNS(NS, "circle"); c.setAttribute("cx", cx); c.setAttribute("cy", cy); c.setAttribute("r", r); svg.append(c); }
      else { const p = document.createElementNS(NS, "path"); p.setAttribute("d", d); svg.append(p); }
    }
    return svg;
  }
  function el(tag, props = {}, ...children) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === "on") for (const [t, f] of Object.entries(v)) n.addEventListener(t, f);
      else if (k === "text") n.textContent = v;
      else if (k === "class") n.className = v;
      else if (v === true) n.setAttribute(k, "");
      else if (v !== false && v != null) n.setAttribute(k, v);
    }
    for (const c of children.flat()) if (c != null && c !== false) n.append(c);
    return n;
  }

  const MODES = [
    { id: "agent", name: "Agent", icon: "agent", hint: "Ctrl+I", placeholder: "Plan, Build, / for skills, @ for context" },
    { id: "plan", name: "Plan", icon: "plan", hint: "", does: "Generate an implementation plan", placeholder: "Describe what to plan. Nothing is changed until you build it." },
    { id: "debug", name: "Debug", icon: "debug", hint: "", does: "Pinpoint the root cause of an issue", placeholder: `Describe the bug. ${AGENT} reads, runs and checks.` },
    { id: "ask", name: "Ask", icon: "ask", hint: "", does: "Answer questions without making edits", placeholder: "Ask about your code. Nothing is changed." },
  ];
  const COMMANDS = [
    { name: "/check", text: "Run prism.check on the app and fix what it reports until every theorem is proved." },
    { name: "/build", text: "Run prism.build on the app and report the holo it writes." },
    { name: "/verify", text: "Run prism.verify on the app: prove it again with Lean's kernel and report the verdict." },
    { name: "/vectors", text: "Replay the app's acceptance vectors with prism.vectors and report any that fail." },
    { name: "/init", text: "Start a Prism app with prism.init in app/, then run prism.check." },
    { name: "/review", text: null },
    { name: "/side", side: true, text: null },
    { name: "/btw", side: true, text: null },
  ];
  const saved = vscode.getState() ?? {};
  // voice: the holospace listens while it is on; its phase is the voice loop's state (the turn word's).
  // Each open chat is a tab with its own thread and title (Cursor's chat tabs). state.thread and state.title are the
  // open tab's; a request is found again by its id, so a chat that is not in front still takes its answer.
  // A chat is named once, for the holospace to keep its conversation by (agent-session.mjs); the name says nothing.
  const CHATS = `c${Math.random().toString(36).slice(2, 8)}`;
  let chatSeq = 0;
  const newTab = (title = "New Chat") => ({ title, thread: [], id: `${CHATS}-${chatSeq += 1}` });
  const state = { helpers: [], skill: null, voice: { on: false, phase: "off", pending: false }, mode: saved.mode ?? "agent", model: saved.model ?? "Auto", models: ["Auto"], tabs: [newTab()], tab: 0, pills: [], running: null, queue: [], files: null, review: [], kept: false, chats: [], menu: null, next: 1 };
  Object.defineProperty(state, "thread", { get: () => state.tabs[state.tab].thread, set: (v) => { state.tabs[state.tab].thread = v; } });
  Object.defineProperty(state, "title", { get: () => state.tabs[state.tab].title, set: (v) => { state.tabs[state.tab].title = v; } });
  const tabOf = (id) => state.tabs.find((x) => x.thread.some((m) => m.id === id)) ?? null;
  const persist = () => vscode.setState({ mode: state.mode, model: state.model });

  // ---- layout -----------------------------------------------------------------------------------------------------
  const app = document.getElementById("app");
  const tabs = el("div", { class: "tabs", role: "tablist", "aria-label": "Open chats" });
  const head = el("div", { class: "head" }, tabs, el("span", { class: "spacer" }),
    el("button", { class: "icon", title: "New Chat (Ctrl+Shift+L)", "aria-label": "New Chat", on: { click: () => reset() } }, icon("plus")),
    el("button", { class: "icon", title: "Chats", "aria-label": "Chats", "aria-haspopup": "menu", on: { click: (e) => openMenu(e.currentTarget, chatsMenu(), { above: false }) } }, icon("clock")),
    el("button", { class: "icon", title: "More", "aria-label": "More", on: { click: (e) => openMenu(e.currentTarget, moreMenu()) } }, icon("more")));
  const thread = el("div", { class: "thread", role: "log", "aria-live": "polite" });
  const empty = el("div", { class: "empty" });
  const chips = el("div", { class: "chips" });
  const input = el("textarea", { rows: "3", "aria-label": `Message ${AGENT}`, spellcheck: "true" });
  // The composer as an agent window lays it out: a + at the left that holds the modes and what can be attached; the
  // mode as a chip beside it only when it is not the default; the model and send at the right.
  const setMode = (id) => { state.mode = id; persist(); paint(); input.focus(); };
  const plusMenu = () => [
    ...MODES.filter((m) => m.id !== "agent").map((m) => ({ name: m.name, icon: m.icon, hint: m.does, checked: m.id === state.mode, run: () => setMode(m.id === state.mode ? "agent" : m.id) })),
    { label: "Add" },
    { name: "Context", icon: "at", hint: "@", run: () => setTimeout(() => openMenu(plusBtn, contextMenu(""), { below: true }), 0) },
    { name: "Search the web", icon: "globe", hint: "", run: () => addPill({ web: true }) },
    { name: "Attach an image", icon: "image", hint: "paste or drop", run: () => notice("Paste or drop an image into the message.") },
  ];
  const plusBtn = el("button", { class: "icon plus", title: "Modes, context and attachments", "aria-label": "Add", "aria-haspopup": "menu", on: { click: (e) => openMenu(e.currentTarget, plusMenu(), { below: true }) } }, icon("plus"));
  const modeBtn = el("button", { class: "pick mode", "aria-haspopup": "menu", on: { click: (e) => (e.target.closest(".drop") ? setMode("agent") : openMenu(e.currentTarget, modeMenu())) } });
  // The most likely next mode, one press away, under an empty chat's composer.
  const suggest = el("button", { class: "suggest", title: "Plan first: nothing is changed until you build it (Shift+Tab)", on: { click: () => setMode("plan") } }, el("span", { text: "Plan New Idea" }), el("span", { class: "kbd", text: "⇧Tab" }));
  const modelBtn = el("button", { class: "pick", "aria-haspopup": "menu", on: { click: (e) => openMenu(e.currentTarget, modelMenu()) } });
  const mic = el("button", { class: "icon mic", "aria-pressed": "false", on: { click: () => talk() } }, icon("mic"));
  const send = el("button", { class: "send", "aria-label": "Send", title: "Send (Enter)", on: { click: () => (state.running ? stop() : submit()) } });
  // The context ring: how full the model's window was at the agent's last request, for the chat that is open.
  const ring = el("span", { class: "ring", role: "img", hidden: true });
  {
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("viewBox", "0 0 20 20");
    for (const cls of ["track", "fill"]) { const c = document.createElementNS(NS, "circle"); c.setAttribute("class", cls); c.setAttribute("cx", "10"); c.setAttribute("cy", "10"); c.setAttribute("r", "7"); c.setAttribute("fill", "none"); c.setAttribute("stroke-width", "3"); if (cls === "fill") c.setAttribute("transform", "rotate(-90 10 10)"); svg.append(c); }
    ring.append(svg);
  }
  const RING = 2 * Math.PI * 7;
  const PARTS = [["rules", "Rules"], ["files", "Files"], ["tools", "Tools"], ["pinned", "Your messages"], ["turns", `${AGENT}'s turns`], ["results", "Tool results"], ["summaries", "Summaries"]];
  // Where the composer is, told to the host when it changes: a page that frames the panel lines its own controls up
  // with it (the home's pickers sit just above an empty chat's composer).
  let laid = "";
  function told() {
    requestAnimationFrame(() => {
      const box = composer.getBoundingClientRect();
      const now = `${app.classList.contains("fresh")}:${Math.round(box.top)}:${Math.round(box.left)}`;
      if (now === laid) return;
      laid = now;
      vscode.postMessage({ type: "layout", fresh: app.classList.contains("fresh"), top: Math.round(box.top), left: Math.round(box.left) });
    });
  }
  window.addEventListener("resize", told);
  function paintRing() {
    const c = state.tabs[state.tab].context;
    ring.hidden = !c || !(c.window > 0);
    if (ring.hidden) return;
    const share = Math.min(1, c.used / c.window);
    ring.querySelector(".fill").setAttribute("stroke-dasharray", `${(share * RING).toFixed(2)} ${RING.toFixed(2)}`);
    ring.classList.toggle("high", share >= 0.8);
    const n = (x) => Number(x).toLocaleString("en-US");
    const said = [`Context: ${Math.round(share * 100)}% (${n(c.used)} of ${n(c.window)} tokens at ${AGENT}'s last request)`,
      `Estimated by part: ${PARTS.filter(([k]) => c.parts?.[k] > 0).map(([k, name]) => `${name} ${n(c.parts[k])}`).join(", ")}`,
      ...(c.compacted ? [`Earlier steps summarised ${c.compacted === 1 ? "once" : `${c.compacted} times`}; the full record is kept.`] : [])].join("\n");
    ring.title = said;
    ring.setAttribute("aria-label", said);
    ring.dataset.percent = String(Math.round(share * 100));
  }
  const useBtn = el("button", { class: "pick use", hidden: true, title: "Used for every message of this chat", on: { click: () => { delete state.tabs[state.tab].use; paint(); input.focus(); } } });
  const controls = el("div", { class: "controls" }, plusBtn, modeBtn, useBtn, el("span", { class: "spacer" }), ring, modelBtn, mic, send);
  const composer = el("div", { class: "composer" }, chips, input, controls);
  app.append(head, thread, empty, composer, suggest);

  // ---- painting ---------------------------------------------------------------------------------------------------
  const ages = (ms) => { const m = Math.round(ms / 60000); return m < 60 ? `${Math.max(m, 1)}m` : m < 1440 ? `${Math.round(m / 60)}h` : `${Math.round(m / 1440)}d`; };
  function paint() {
    const mode = MODES.find((m) => m.id === state.mode);
    modeBtn.replaceChildren(icon(mode.icon), el("span", { text: mode.name }), el("span", { class: "drop", role: "button", "aria-label": `Leave ${mode.name} mode`, title: "Back to the default mode", text: "×" }));
    modeBtn.hidden = mode.id === "agent";
    const used = state.tabs[state.tab].use ?? null;
    useBtn.hidden = used === null;
    if (used) useBtn.replaceChildren(icon(used.kind === "agent" ? "agent" : "file"), el("span", { text: used.name }), el("span", { class: "drop", "aria-label": `Stop using ${used.name}`, text: "×" }));
    modeBtn.dataset.mode = mode.id;
    composer.dataset.mode = mode.id;
    suggest.hidden = !(state.thread.length === 0 && mode.id === "agent" && !state.running);
    modelBtn.replaceChildren(el("span", { text: state.model }), icon("chev"));
    input.placeholder = state.running ? "Enter to queue, Ctrl+Enter to send now" : state.thread.length ? "Add a follow-up" : mode.placeholder;
    paintRing();
    send.replaceChildren(icon(state.running ? "stop" : "up"));
    send.classList.toggle("stop", Boolean(state.running));
    send.disabled = !state.running && !input.value.trim();
    send.title = state.running ? "Stop (Esc). Enter queues a message; Ctrl+Enter sends it now" : "Send (Enter)";
    send.setAttribute("aria-label", state.running ? "Stop" : "Send");
    // The open chat's label keeps the class "title"; the others are "label". A chat that is working says so.
    tabs.replaceChildren(...state.tabs.map((x, i) => el("div", { class: `tab${i === state.tab ? " active" : ""}${state.running != null && tabOf(state.running) === x ? " working" : ""}` },
      el("button", { class: i === state.tab ? "title" : "label", role: "tab", "aria-selected": String(i === state.tab), title: x.title, text: x.title, on: { click: () => show(i) } }),
      state.tabs.length > 1 ? el("button", { class: "close", "aria-label": `Close ${x.title}`, title: "Close", on: { click: () => closeTab(i) } }, "×") : null)));
    const v = state.voice;
    const VOICE_SAYS = { off: `Talk to ${AGENT} (Ctrl+Shift+Space)`, loading: "Getting the voice ready…", listening: "Listening: speak, then pause", hearing: "Hearing you", transcribing: "Writing down what you said", thinking: `${AGENT} is answering`, speaking: "Speaking: talk to interrupt" };
    mic.classList.toggle("on", v.on); mic.dataset.phase = v.phase;
    mic.setAttribute("aria-pressed", String(v.on));
    mic.title = v.on ? `${VOICE_SAYS[v.phase] ?? "Listening"} · click to stop` : VOICE_SAYS[v.pending ? "loading" : "off"];
    mic.setAttribute("aria-label", v.on ? "Stop talking" : `Talk to ${AGENT}`);
    chips.hidden = state.pills.length === 0;
    chips.replaceChildren(...state.pills.map((p, i) => el("span", { class: "chip" }, icon(pillIcon(p)), el("span", { text: pillName(p) }), el("button", { "aria-label": `Remove ${pillName(p)}`, on: { click: () => { state.pills.splice(i, 1); paint(); } } }, "×"))));
    // A chat with nothing said may still hold a card that stands on its own (a question asked before any message, data-loose:
    // trusting a project, the voice's download): it is shown, and the chat is not drawn empty. (The Voice session's rule.)
    const bare = state.thread.length === 0 && !state.helpers.some((h) => h.state !== "discarded") && !state.skill && ![...thread.children].some((c) => c.classList.contains("notice") || c.dataset.loose);
    app.classList.toggle("fresh", bare);
    app.classList.toggle("solo", state.tabs.length === 1); // one chat open: a window that lists chats elsewhere may hide the strip
    told();
    thread.hidden = bare;
    empty.hidden = !bare;
    if (!state.thread.length) {
      empty.replaceChildren(
        el("div", { class: "past-head" }, el("span", { text: "Past Chats" }), icon("chev")),
        ...(state.chats.length ? state.chats.slice(0, 8).map((c) => el("div", { class: "past" }, el("span", { text: c.title }), el("span", { class: "age", text: c.age }))) : [el("div", { class: "past" }, el("span", { text: "No chats yet." }))]),
      );
    }
  }
  // A pill is what the person pointed at with @: a file (or lines of it), a folder, a symbol, the terminal's last
  // output, the IDE's problems, or the agent's changes. It is sent as a mention; the holospace decides what enters.
  const KIND = { search: ["search", () => "Web search"], web: ["globe", (p) => { try { return new URL(p.web).host; } catch { return "Web"; } }], docs: ["globe", (p) => `Docs: ${p.docs}`], folder: ["folder", (p) => `${p.folder.split("/").pop() || "Workspace"}/`], code: ["code", (p) => p.code], terminal: ["term", () => "Terminal"], problems: ["warn", () => "Problems"], git: ["branch", () => "Git changes"] };
  const kindOf = (p) => Object.keys(KIND).find((k) => p[k] !== undefined) ?? "file";
  const pillIcon = (p) => KIND[kindOf(p)]?.[0] ?? "file";
  const pillName = (p) => (KIND[kindOf(p)] ? KIND[kindOf(p)][1](p) : p.lines ? `${p.path.split("/").pop()} (${p.lines[0]}–${p.lines[1]})` : p.path.split("/").pop());
  const pillKey = (p) => JSON.stringify([kindOf(p), p.path ?? p.folder ?? p.code ?? p.web ?? p.docs ?? null, p.lines ?? null]);
  const mentionOf = (p, text) => ({ search: { search: text }, web: { web: p.web }, docs: { docs: p.docs }, folder: { folder: p.folder }, code: { code: p.code }, terminal: { terminal: true }, problems: { problems: true }, git: { git: true } })[kindOf(p)] ?? (p.lines ? { file: p.path, lines: p.lines } : p.path);
  function addPill(p) { if (!state.pills.some((x) => pillKey(x) === pillKey(p))) state.pills.push(p); paint(); input.focus(); }
  function notice(text) { thread.hidden = false; thread.append(el("div", { class: "notice", text })); }

  function renderMarkdown(text) {
    const out = [];
    const lines = String(text ?? "").split("\n");
    let i = 0;
    const inline = (s) => {
      const span = el("span");
      for (const part of s.split(/(`[^`]+`|\*\*[^*]+\*\*)/g)) {
        if (!part) continue;
        if (part.startsWith("`")) span.append(el("code", { text: part.slice(1, -1) }));
        else if (part.startsWith("**")) span.append(el("strong", { text: part.slice(2, -2) }));
        else span.append(document.createTextNode(part));
      }
      return span;
    };
    while (i < lines.length) {
      const line = lines[i];
      const fence = /^```(\w*)/.exec(line);
      if (fence) {
        const body = []; i += 1;
        while (i < lines.length && !lines[i].startsWith("```")) body.push(lines[i++]);
        i += 1;
        const code = body.join("\n");
        out.push(el("div", { class: "code" }, el("div", { class: "code-head" }, el("span", { text: fence[1] || "text" }), el("span", { class: "spacer" }), el("button", { title: "Copy", on: { click: () => navigator.clipboard?.writeText(code) } }, "Copy")), el("pre", {}, el("code", { text: code }))));
        continue;
      }
      if (/^\s*[-*] /.test(line)) { const ul = el("ul"); while (i < lines.length && /^\s*[-*] /.test(lines[i])) ul.append(el("li", {}, inline(lines[i++].replace(/^\s*[-*] /, "")))); out.push(ul); continue; }
      if (/^\s*\d+\. /.test(line)) { const ol = el("ol"); while (i < lines.length && /^\s*\d+\. /.test(lines[i])) ol.append(el("li", {}, inline(lines[i++].replace(/^\s*\d+\. /, "")))); out.push(ol); continue; }
      const h = /^(#{1,3}) (.*)/.exec(line);
      if (h) { out.push(el(`h${h[1].length + 2}`, {}, inline(h[2]))); i += 1; continue; }
      if (line.trim()) { const para = []; while (i < lines.length && lines[i].trim() && !/^(```|\s*[-*] |\s*\d+\. |#)/.test(lines[i])) para.push(lines[i++]); out.push(el("p", {}, inline(para.join(" ")))); continue; }
      i += 1;
    }
    return out;
  }

  const TOOL = { read_file: ["eye", "Read"], list_files: ["search", "Listed"], search: ["search", "Searched"], write_file: ["edit", "Edited"], delete_file: ["edit", "Deleted"], diff: ["eye", "Diffed"], checkpoint: ["restore", "Checkpoint"], restore: ["restore", "Restored"], run_command: ["term", "Run"], read_rule: ["eye", "Read rule"], knowledge_search: ["search", "Searched knowledge"], codebase_search: ["search", "Searched the codebase"] };
  function toolCard(c) {
    const [ic, verb] = TOOL[c.name] ?? (c.name?.startsWith("prism.") ? ["shield", `Ran ${c.name}`] : c.name?.startsWith("mcp.") ? ["cube", c.name] : ["term", c.name]);
    const what = c.input?.command ?? c.input?.path ?? c.input?.dir ?? c.input?.name ?? c.input?.query ?? "";
    if (c.answer === "running") return [el("div", { class: "tool" }, icon(ic), el("span", { class: "name shimmer", text: `${verb}${what ? ` ${what}` : ""}` }))];
    // Allowed by the tool word, and still refused by the tool itself (the source rule, the frozen core): said as refused.
    const failed = c.answer === "ok" && c.result && typeof c.result === "object" && typeof c.result.error === "string";
    const ok = c.answer === "ok" && !failed;
    const target = c.input?.command ?? c.input?.path ?? c.input?.dir ?? c.input?.pattern ?? c.input?.name ?? "";
    const detail = failed ? `refused: ${String(c.result.message ?? c.result.error).slice(0, 160)}` : ok ? (c.result?.report ? (c.result.report.ok ? "passed" : `failed · ${c.result.report.diagnostics?.length ?? 0} diagnostics`) : "") : (c.answer === "ask" ? "waiting for you" : `refused by the kernel: ${c.answer}`);
    const body = el("div", { class: "tool-body", hidden: true, text: JSON.stringify(c.result ?? c.answer, null, 2).slice(0, 4000) });
    const row = el("button", { class: `tool${ok ? "" : " refused"}`, "aria-expanded": "false", on: { click: () => { body.hidden = !body.hidden; row.setAttribute("aria-expanded", String(!body.hidden)); } } }, icon(ic), el("span", { class: "name", text: `${failed ? `Not ${verb.toLowerCase()}` : verb}${target ? ` ${target}` : ""}` }), el("span", { class: "detail", text: detail }));
    return [row, body];
  }
  /** A call the kernel answered ask: Cursor's approval card, Run or Skip, for the person. */
  function approval(live, c) {
    const decide = (yes) => {
      const ids = yes ? [c.id] : [];
      live.asking = live.asking.filter((x) => x.id !== c.id);
      if (!live.asking.length) vscode.postMessage({ type: "consent", stream: live.id, ids: [...(live.approved ?? []), ...ids] });
      else if (yes) (live.approved ??= []).push(c.id);
      drawThread();
    };
    // What the call would do, as the person must see it before saying yes: a command's line, or the call's own input.
    const given = c.input && Object.keys(c.input).length ? JSON.stringify(c.input) : "";
    const what = c.input?.command ?? (given ? `${c.name} ${given.length > 600 ? `${given.slice(0, 600)}…` : given}` : c.name);
    return el("div", { class: "approve", role: "group", "aria-label": "Approve" },
      el("div", { class: "approve-head" }, icon(c.name === "run_command" ? "term" : "globe"), el("span", { text: c.name === "run_command" ? "Run this command?" : `Allow ${c.name}?` })),
      el("pre", { class: "approve-cmd", text: what }),
      el("div", { class: "approve-actions" }, el("button", { class: "btn", on: { click: () => decide(false) } }, "Skip"), el("button", { class: "btn primary", on: { click: () => decide(true) } }, "Run")));
  }
  function changesCard() {
    if (!state.review.length) return null;
    const added = state.review.reduce((s, f) => s + f.added, 0), removed = state.review.reduce((s, f) => s + f.removed, 0);
    return el("div", { class: "changes" },
      el("div", { class: "changes-head" }, el("span", { class: "count", text: `${state.review.length} file${state.review.length === 1 ? "" : "s"}` }), el("span", { class: "add", text: `+${added}` }), el("span", { class: "del", text: `−${removed}` }), el("span", { class: "spacer" }),
        el("button", { class: "btn", on: { click: () => vscode.postMessage({ type: "undoAll" }) } }, "Undo all"),
        el("button", { class: "btn primary", title: "Keep every change (Ctrl+Enter in a file)", on: { click: () => vscode.postMessage({ type: "keepAll" }) } }, "Keep all")),
      ...state.review.map((f) => el("div", { class: "file", role: "button", tabindex: "0", on: { click: () => vscode.postMessage({ type: "review", path: f.path }) } }, icon("file"), el("span", { class: "path", text: f.path }), el("span", { class: "add", text: `+${f.added}` }), el("span", { class: "del", text: `−${f.removed}` }))));
  }

  // Q's helpers, as Cursor lists background agents: each with its role, model and progress; a finished one's branch is
  // kept (merged into Q's) or undone (discarded) here. What is kept still waits, with Q's own changes, for Keep all.
  function helpersCard() {
    const shown = state.helpers.filter((h) => h.state !== "discarded");
    if (!shown.length) return null;
    return el("div", { class: "changes helpers", role: "group", "aria-label": "Helpers" },
      el("div", { class: "changes-head" }, el("span", { class: "count", text: `${shown.length} helper${shown.length === 1 ? "" : "s"}` }), el("span", { class: "spacer" })),
      ...shown.map((h) => el("div", { class: "file helper", "data-helper": h.id },
        icon(h.role === "explorer" ? "eye" : "branch"),
        el("span", { class: "path", text: `${h.role} · ${h.model}`, title: h.goal }),
        el("span", { class: h.state === "done" ? "add" : h.state === "failed" || h.state === "refused" ? "del" : "count", text: h.state === "running" ? "working…" : h.state === "done" ? `${h.calls} calls${h.changed.length ? `, ${h.changed.length} file${h.changed.length === 1 ? "" : "s"}` : ""}` : h.state }),
        h.state === "done" && h.changed.length ? el("button", { class: "btn", on: { click: () => vscode.postMessage({ type: "helper", action: "discard", id: h.id }) } }, "Undo") : null,
        h.state === "done" && h.changed.length ? el("button", { class: "btn primary", title: `Merge ${h.id}'s branch into ${AGENT}'s`, on: { click: () => vscode.postMessage({ type: "helper", action: "merge", id: h.id }) } }, "Keep") : null)));
  }
  // A run that changed something and whose checks passed may become a skill: one click proposes it, a second keeps it.
  const CHECKS = ["prism.check", "prism.build", "lexlean_check"];
  const learnable = (calls = []) => calls.some((c) => CHECKS.includes(c.name) && c.answer === "ok" && c.result?.status === 0) && calls.some((c) => c.answer === "ok" && !CHECKS.includes(c.name) && !/^(read_file|list_files|search|codebase_search|knowledge_search|diff|surface.read|read_rule)$/.test(c.name));
  function skillCard() {
    const k = state.skill;
    if (!k) return null;
    if (k.adopted) return el("div", { class: k.adopted.answer === "load" ? "waits taken" : "error", role: "status", text: k.adopted.answer === "load" ? `Kept the skill ${k.proposal.name}: ${AGENT} runs it when a request fits.` : `Not kept (${k.adopted.answer}): ${k.adopted.checks?.map((c) => `${c.tool} ${c.status}`).join(", ") ?? ""}` });
    return el("div", { class: "approve", role: "group", "aria-label": "Keep this skill" },
      el("div", { class: "approve-head" }, icon("shield"), el("span", { text: `Keep the skill ${k.proposal.name}?` })),
      el("div", { class: "approve-text", text: `${k.proposal.when} Steps: ${k.proposal.steps.join(", ")}.${k.proposal.variables.length ? ` It takes: ${k.proposal.variables.join(", ")}.` : ""} It is checked and built with your project before it is kept, as LexLean in ${k.proposal.path}.` }),
      el("div", { class: "approve-actions" },
        el("button", { class: "btn", on: { click: () => { state.skill = null; vscode.postMessage({ type: "adopt", consent: false }); drawThread(); } } }, "Not now"),
        el("button", { class: "btn primary", on: { click: () => vscode.postMessage({ type: "adopt", consent: true }) } }, "Keep skill")));
  }

  // The plain lines a host said of a run's steps: each one line, the last one moving while the run is under way.
  const saysOf = (m, moving = true) => (m.says?.length ? [el("div", { class: "says", role: "status" }, m.says.map((line, i) => el("div", { class: `say${moving && i === m.says.length - 1 ? " shimmer" : ""}`, text: line })))] : []);
  // A conversation the holospace kept (agent-session.mjs restore) comes back as it was: each chat a tab under its own
  // name, so a follow-up continues it; what was said, what was answered, and the steps taken, as cards. It is put
  // only while nothing runs: into a panel where nothing has been said, or, when the host says the panel now shows another
  // project (`replace`), in place of the chats that were open, which were the other project's.
  // A run that stopped before it answered comes back as it was left: what it said, its steps, and that it stopped.
  function restoreChats(chats, note, replace = false, stopped = "") {
    const tabs = (Array.isArray(chats) ? chats : []).filter((c) => /^[A-Za-z0-9._:-]{1,64}$/.test(c?.chat ?? "") && Array.isArray(c.turns) && c.turns.length).slice(-8).map((c) => ({
      id: c.chat,
      title: ((t) => (t.length > 48 ? `${t.slice(0, 47)}…` : t))(String(c.turns[0].person ?? "") || "Chat"),
      thread: [...(typeof note === "string" && note ? [{ role: "note", text: note.slice(0, 200) }] : []), ...c.turns.flatMap((x, n) => [
        { role: "user", text: String(x.person ?? ""), pills: [], mode: "agent" },
        { role: "assistant", text: String(x.answer ?? ""), calls: (Array.isArray(x.steps) ? x.steps : []).slice(0, 200).map((s, i) => ({ id: `kept-${n}-${i}`, name: String(s.name ?? ""), answer: String(s.answer ?? ""), input: {} })), grounding: null },
        ...(x.stopped ? [{ role: "error", text: String(stopped || `Stopped. What ${AGENT} wrote so far is on its branch, for you to keep or undo.`).slice(0, 200) }] : [])])],
    }));
    if (state.running == null && (replace === true || (tabs.length && state.tabs.every((x) => x.thread.length === 0)))) { state.tabs = tabs.length ? tabs : [newTab()]; state.tab = state.tabs.length - 1; state.pills = []; state.review = []; state.kept = false; state.helpers = []; state.skill = null; paint(); drawThread(); }
    requestAnimationFrame(() => vscode.postMessage({ type: "restored", chats: tabs.length }));
  }

  function drawThread() {
    // A card that stands on its own (data-loose) stays until it is answered; the rest is drawn again.
    thread.replaceChildren(...[...thread.children].filter((c) => c.dataset.loose));
    for (const m of state.thread) {
      if (m.role === "user") {
        thread.append(el("div", { class: "msg user" }, m.pills.length ? el("div", { class: "chips" }, m.pills.map((p) => el("span", { class: "chip" }, icon(pillIcon(p)), pillName(p)))) : null,
          el("div", { class: "text", text: m.text }),
          m.waits ? el("div", { class: `waits ${m.waits}`, text: m.waits === "queue" ? `Queued: sent when ${AGENT} finishes` : m.waits === "now" ? `Sending now: ${AGENT} takes it at its next step` : `Sent to ${AGENT} while it worked` }) : null,
          !m.waits ? el("button", { class: "restore fork", title: "Continue from before this message in a chat of its own", on: { click: () => forkAt(state.thread.indexOf(m)) } }, icon("branch"), "Fork from here") : null,
          m.checkpoint != null ? el("button", { class: "restore", title: "Put the files back as they were before this message", on: { click: () => vscode.postMessage({ type: "restore", n: m.checkpoint }) } }, icon("restore"), "Restore checkpoint") : null));
      } else if (m.role === "assistant") {
        thread.append(el("div", { class: "msg assistant" }, ...saysOf(m, false), ...(m.calls ?? []).flatMap(toolCard), ...renderMarkdown(m.text), ...grounded(m.grounding),
          m === state.thread.filter((x) => x.role === "assistant").at(-1) && learnable(m.calls) && !state.skill ? el("button", { class: "restore", title: `Make what ${AGENT} just did a skill it can run again`, on: { click: () => vscode.postMessage({ type: "learn", model: state.model }) } }, icon("branch"), "Save as skill") : null));
      } else if (m.role === "thinking") {
        // Live progress: tool cards as they happen and the answer as it streams, until the final answer replaces it.
        // One plain line per step, in front (a host that follows the work says them: stream kind "progress"); the
        // tool cards stay, after the lines, for whoever wants the detail.
        const live = el("div", { class: "msg assistant" }, ...saysOf(m), ...m.calls.flatMap(toolCard), ...(m.streamed ? renderMarkdown(m.streamed) : []), ...(m.asking ?? []).map((c) => approval(m, c)));
        if (!m.streamed && !m.says?.length) live.append(el("div", { class: "thinking" }, el("span", { class: "shimmer", text: m.text })));
        thread.append(live);
      }
      else if (m.role === "error") thread.append(el("div", { class: "error", role: "alert", text: m.text }));
      else if (m.role === "note") thread.append(el("div", { class: "notice restored", text: m.text }));
    }
    const helping = helpersCard();
    if (helping) thread.append(helping);
    const skill = skillCard();
    if (skill) thread.append(skill);
    const changes = changesCard();
    if (changes) thread.append(changes);
    // Keeping is a two-way door: the live files as they were just before are kept, and Undo puts them back exactly.
    else if (state.kept) thread.append(el("div", { class: "changes kept" },
      el("div", { class: "changes-head" }, el("span", { class: "count", text: "Kept" }), el("span", { class: "spacer" }),
        el("button", { class: "btn", title: "Put the files back as they were before Keep all", on: { click: () => { state.kept = false; vscode.postMessage({ type: "undoKeep" }); drawThread(); } } }, "Undo"))));
    thread.scrollTop = thread.scrollHeight;
  }

  // ---- menus ------------------------------------------------------------------------------------------------------
  function closeMenu() { state.menu?.node.remove(); state.menu = null; }
  function openMenu(anchor, items, { above = true, below = false } = {}) {
    closeMenu();
    const node = el("div", { class: "menu", role: "menu" });
    let active = items.findIndex((x) => !x.label);
    // Hovering marks the item; it does not draw the menu again, which would take the item from under a click.
    const mark = () => [...node.children].forEach((c, k) => c.classList.toggle("active", k === active && !items[k].label));
    const draw = () => node.replaceChildren(...items.map((it, i) => (it.label ? el("div", { class: "label", text: it.label }) : el("button", { class: `item${i === active ? " active" : ""}`, role: "menuitem", on: { click: () => { closeMenu(); it.run(); }, mouseenter: () => { active = i; mark(); } } }, it.icon ? icon(it.icon) : null, el("span", { text: it.name }), it.hint ? el("span", { class: "hint", text: it.hint }) : null, it.checked ? el("span", { class: "check" }, icon("check")) : null))));
    draw();
    document.body.append(node);
    const r = anchor.getBoundingClientRect(), h = node.getBoundingClientRect().height;
    node.style.left = `${Math.max(6, Math.min(r.left, innerWidth - node.offsetWidth - 6))}px`;
    // `below`: under the anchor when there is room there (an empty chat's composer mid-window), else over it.
    const under = below ? r.bottom + h + 6 <= innerHeight : !(above && r.top - h - 6 > 0);
    node.style.top = `${under ? r.bottom + 6 : Math.max(6, r.top - h - 6)}px`;
    state.menu = { node, items, move: (d) => { const n = items.length; for (let k = 0; k < n; k += 1) { active = (active + d + n) % n; if (!items[active].label) break; } draw(); }, pick: () => { const it = items[active]; if (it && !it.label) { closeMenu(); it.run(); } } };
  }
  const modeMenu = () => MODES.map((m) => ({ name: m.name, icon: m.icon, hint: m.hint, checked: m.id === state.mode, run: () => { state.mode = m.id; persist(); paint(); input.focus(); } }));
  const modelMenu = () => state.models.map((name) => ({ name, checked: name === state.model, run: () => { state.model = name; persist(); paint(); } }));
  // The clock: the chats that are open, to go to one, and the titles of past chats as the holospace remembers them.
  const chatsMenu = () => [
    { label: "Open" }, ...state.tabs.map((x, i) => ({ name: x.title, icon: "ask", checked: i === state.tab, run: () => show(i) })),
    ...(state.chats.length ? [{ label: "Past Chats" }, ...state.chats.slice(0, 8).map((c) => ({ name: c.title, hint: c.age, run: () => {} }))] : []),
  ];
  const moreMenu = () => [
    { name: "Review changes", icon: "eye", run: () => vscode.postMessage({ type: "review" }) },
    { name: "New chat", icon: "plus", hint: "Ctrl+Shift+L", run: reset },
  ];
  function contextMenu(query) {
    if (state.files === null) { vscode.postMessage({ type: "files" }); state.files = []; }
    const q = query.toLowerCase();
    const files = state.files.filter((f) => f.toLowerCase().includes(q)).slice(0, 8);
    const folders = [...new Set(state.files.flatMap((f) => f.split("/").slice(0, -1).map((_, i, parts) => parts.slice(0, i + 1).join("/"))))].filter((d) => d.toLowerCase().includes(q)).sort().slice(0, q ? 4 : 3);
    const take = (p) => () => { stripTrigger("@"); addPill(p); };
    const more = [
      { name: "Terminal", icon: "term", hint: "last output", run: take({ terminal: true }) },
      { name: "Problems", icon: "warn", hint: "diagnostics", run: take({ problems: true }) },
      { name: "Git changes", icon: "branch", hint: `${AGENT}'s branch`, run: take({ git: true }) },
      { name: "Web search", icon: "search", hint: "this message, searched", run: take({ search: true }) },
    ].filter((m) => !q || m.name.toLowerCase().includes(q));
    // @https://… is a Web page; the docs pages named in the AI settings come by name. Each is fetched by the holospace
    // only from a host the person granted, and enters as untrusted content.
    if (/^https:\/\/\S+$/.test(query)) more.unshift({ name: query, icon: "globe", hint: "Web page", run: take({ web: query }) });
    for (const d of (state.docs ?? []).filter((d) => !q || d.toLowerCase().includes(q)).slice(0, 4)) more.push({ name: d, icon: "globe", hint: "Docs", run: take({ docs: d }) });
    const code = /^[A-Za-z_$][\w$]*$/.test(query) ? [{ name: query, icon: "code", hint: "where it is defined", run: take({ code: query }) }] : [];
    const found = [...folders.map((d) => ({ name: `${d}/`, icon: "folder", run: take({ folder: d }) })), ...files.map((f) => ({ name: f, icon: "file", run: take({ path: f }) }))];
    return [
      ...(found.length ? [{ label: "Files & Folders" }, ...found] : []),
      ...(more.length ? [{ label: "More" }, ...more] : []),
      ...(code.length ? [{ label: "Code" }, ...code] : []),
      ...(found.length || code.length || more.length ? [] : [{ label: "Files & Folders" }, { name: state.files.length ? "No file matches" : "Reading the workspace…", run: () => {} }]),
    ];
  }
  // The project's own commands (.cursor/commands), told by the host; a built-in command of the same name stays.
  let projectCommands = [];
  // The project's own skills and custom agents (agent-extend.mjs), by name: picked from the / menu, one is used for
  // every message of the chat until it is removed ("use as a mode"). The holospace decides whether it loads.
  let projectExtras = [];
  let trustAsked = false;
  const allCommands = () => { const taken = (list, c) => list.some((b) => b.name === c.name); const mine = projectCommands.filter((c) => !taken(COMMANDS, c)); return [...COMMANDS, ...mine, ...projectExtras.filter((c) => !taken(COMMANDS, c) && !taken(mine, c))]; };
  const commandMenu = (query) => allCommands().filter((c) => c.name.startsWith(`/${query}`)).map((c) => ({ name: c.name, icon: c.name === "/review" ? "eye" : "shield", hint: c.side ? "Side chat" : c.use ? (c.use.kind === "agent" ? "Custom agent" : "Skill") : c.project ? "Project" : c.text ? "Prism" : "", run: () => {
    stripTrigger("/");
    if (c.side) return sideChat();
    if (c.use) { state.tabs[state.tab].use = c.use; paint(); input.focus(); return; }
    if (!c.text) return vscode.postMessage({ type: "review" });
    input.value = c.text; paint(); input.focus();
  } }));
  function stripTrigger(ch) { const v = input.value, at = v.lastIndexOf(ch, input.selectionStart); if (at >= 0) input.value = v.slice(0, at) + v.slice(input.selectionStart); }

  // ---- sending ----------------------------------------------------------------------------------------------------
  // New Chat: a tab of its own beside the others, unless the open one has nothing in it yet.
  function reset() { if (state.thread.length) { state.tabs.push(newTab()); state.tab = state.tabs.length - 1; } state.pills = []; closeMenu(); paint(); drawThread(); input.focus(); }
  function show(i) { if (i < 0 || i >= state.tabs.length || i === state.tab) return; state.tab = i; closeMenu(); paint(); drawThread(); input.focus(); }
  // Closing a chat that is working stops it first: its answer would have nowhere to be shown.
  function closeTab(i) {
    if (state.tabs.length < 2) return;
    if (state.running != null && tabOf(state.running) === state.tabs[i]) state.running = null;
    vscode.postMessage({ type: "forget", chat: state.tabs[i].id });
    state.tabs.splice(i, 1);
    state.tab = Math.min(i < state.tab ? state.tab - 1 : state.tab, state.tabs.length - 1);
    closeMenu(); paint(); drawThread(); input.focus();
  }
  // A chat continued in a tab of its own, from before one of the person's messages (a fork: that message goes back to
  // the box to be changed) or whole (a side chat). The holospace copies the conversation; the first stays as it was.
  const ownTurns = (thread, upTo) => thread.slice(0, upTo).filter((x) => x.role === "user" && x.waits !== "taken").length;
  function forkAt(index) {
    const from = state.tabs[state.tab];
    const at = from.thread[index];
    if (!at || at.role !== "user") return;
    const to = newTab(`Fork: ${from.title}`.slice(0, 48));
    to.thread = from.thread.slice(0, index).filter((x) => x.role !== "thinking").map((x) => ({ ...x, id: undefined, checkpoint: undefined }));
    vscode.postMessage({ type: "fork", from: from.id, to: to.id, turns: ownTurns(from.thread, index) });
    state.tabs.push(to); state.tab = state.tabs.length - 1; state.pills = []; input.value = at.text;
    closeMenu(); paint(); drawThread(); input.focus();
  }
  function sideChat() {
    const from = state.tabs[state.tab];
    const to = newTab(`Side: ${from.title}`.slice(0, 48));
    to.thread = from.thread.filter((x) => x.role !== "thinking" && !x.waits).map((x) => ({ ...x, id: undefined, checkpoint: undefined }));
    vscode.postMessage({ type: "fork", from: from.id, to: to.id });
    state.tabs.push(to); state.tab = state.tabs.length - 1; state.pills = [];
    closeMenu(); paint(); drawThread(); input.focus();
  }

  // Enter while the agent works queues the message: it is sent after the run, in the order shown. Ctrl+Enter sends it
  // now: the agent takes it at its next tool call. What each does is the holospace's to decide (agent-steer.mjs).
  const working = (id, mode) => ({ role: "thinking", id, text: mode === "ask" ? "Thinking" : "Working", streamed: "", calls: [] });
  function begin(id) {
    const at = tabOf(id);
    const user = at?.thread.find((x) => x.role === "user" && x.id === id);
    if (!user) return false;
    delete user.waits;
    state.queue = state.queue.filter((x) => x !== id);
    state.running = id;
    at.thread.splice(at.thread.indexOf(user) + 1, 0, working(id, user.mode));
    return true;
  }
  // Talking: the holospace holds the microphone and the speech models; this button only asks it to listen or stop.
  function talk({ approval = false } = {}) {
    if (state.voice.pending) return;
    state.voice.pending = true;
    vscode.postMessage({ type: "voice", action: state.voice.on ? "stop" : "start", approval });
    paint();
  }
  function voiceAnswered(r) {
    state.voice.pending = false;
    if (r?.answer === "listening") { state.voice.on = true; state.voice.phase = "listening"; }
    else if (r?.answer === "stopped") { state.voice.on = false; state.voice.phase = "off"; }
    else if (r?.answer === "ask") {
      const mb = Math.max(1, Math.round((r.size ?? 0) / 1e6));
      thread.hidden = false;
      const card = el("div", { class: "approve", role: "group", "aria-label": "Download the voice", "data-loose": "voice" },
        el("div", { class: "approve-head" }, icon("mic"), el("span", { text: `Talk to ${AGENT}` })),
        el("div", { class: "approve-text", text: `The speech models download once (${mb} MB) and stay on this device: everything you say is heard and spoken here, offline.` }),
        el("div", { class: "approve-actions" }, el("button", { class: "btn", on: { click: () => card.remove() } }, "Not now"), el("button", { class: "btn primary", on: { click: () => { card.remove(); talk({ approval: true }); } } }, "Download and talk")));
      thread.append(card); thread.scrollTop = thread.scrollHeight;
    } else notice(r?.message ?? `The voice is not available here (${r?.answer ?? "no answer"}).`);
    paint();
  }
  function onVoice(m) {
    if (m.event === "heard" && typeof m.text === "string" && m.text.trim()) {
      // Heard while the agent works, it is queued, as a typed message is.
      input.value = m.text; submit(false, { voice: true });
    } else if (m.event === "state" && state.voice.on) { state.voice.phase = m.state === "idle" ? "off" : m.state; if (m.state === "idle") state.voice.on = false; }
    else if (m.event === "loading") { state.voice.phase = "loading"; mic.title = m.text; }
    else if (m.event === "error") notice(`Voice: ${m.message}`);
    paint();
  }

  function submit(now = false, { voice = false } = {}) {
    const text = input.value.trim();
    if (!text) return;
    const id = state.next++;
    const pills = state.pills.slice();
    const busy = state.running != null;
    const steer = busy && now ? "now" : "queue";
    state.thread.push({ role: "user", text, pills, id, mode: state.mode, ...(busy ? { waits: steer } : {}) });
    if (state.title === "New Chat") state.title = text.length > 48 ? `${text.slice(0, 47)}…` : text;
    state.pills = []; input.value = "";
    if (!busy) {
      // What was queued when the person stopped is still ahead of this message, as the holospace holds it.
      state.queue.push(id);
      for (const first of state.queue.slice()) { if (begin(first)) break; state.queue = state.queue.filter((x) => x !== first); }
      for (const x of state.queue) { const u = tabOf(x)?.thread.find((m) => m.role === "user" && m.id === x); if (u) u.waits = "queue"; }
    } else if (steer === "queue") state.queue.push(id);
    vscode.postMessage({ type: "send", id, text, voice, mode: state.mode, model: state.model, steer, chat: state.tabs[state.tab].id, ...(state.tabs[state.tab].use ? { use: [state.tabs[state.tab].use.name] } : {}), context: pills.map((p) => mentionOf(p, text)) });
    paint(); drawThread();
  }
  // The answer's sources from the knowledge base and the cite word's judgement (HK-67), as one quiet line: the badge,
  // then each source by its number, which opens it. A source a model wrote, or from outside, says so.
  const GROUNDING = { grounded: ["ok", "Grounded in your documents"], partial: ["part", "Partly grounded"], ungrounded: ["no", "Not grounded: a citation or quote does not match its source"] };
  function grounded(g) {
    if (!g?.sources?.length) return [];
    const [kind, label] = GROUNDING[g.answer] ?? GROUNDING.ungrounded;
    const cited = new Set((g.sentences ?? []).flatMap((x) => x.cites ?? []));
    const sources = g.sources.filter((x) => cited.has(x.n));
    return [el("div", { class: `grounding ${kind}`, title: label }, el("span", { class: "badge", text: label }),
      ...sources.map((x) => el("button", { class: "source", title: x.marked ? (x.marked === "model" ? "Written by a model" : "From outside the workspace") : x.path, on: { click: () => vscode.postMessage({ type: "open", path: x.path }) } }, `[${x.n}] ${x.path.split("/").pop()}${x.page ? ` p. ${x.page}` : x.line ? `:${x.line}` : ""}${x.marked ? " ·" : ""}`)))];
  }

  function stop() { vscode.postMessage({ type: "stop" }); const at = tabOf(state.running) ?? state.tabs[state.tab]; state.running = null; at.thread = at.thread.filter((m) => m.role !== "thinking"); at.thread.push({ role: "error", text: `Stopped. What ${AGENT} wrote so far is on its branch, for you to keep or undo.` }); paint(); drawThread(); }

  function nextMode() { const i = MODES.findIndex((m) => m.id === state.mode); state.mode = MODES[(i + 1) % MODES.length].id; persist(); paint(); }

  window.addEventListener("message", ({ data: m }) => {
    if (m.type === "answer" || m.type === "error") {
      if (state.running !== m.id) return; // a stopped request's late answer is not shown
      state.running = null;
      // The next queued message is the one the holospace runs now.
      const next = state.queue.slice();
      const at = tabOf(m.id) ?? state.tabs[state.tab]; // the chat that asked, in front or not
      const user = [...at.thread].reverse().find((x) => x.role === "user" && x.id === m.id);
      if (user && m.checkpoint != null) user.checkpoint = m.checkpoint;
      const said = m.type === "error" ? { role: "error", text: m.message }
        : { role: "assistant", text: m.result?.answer ?? (m.result?.stopped ? "Stopped after the most steps one request may take." : ""), calls: m.result?.calls ?? [], grounding: m.result?.grounding ?? null };
      // The answer goes where its progress was: under its own question, above anything queued after it.
      const was = at.thread.findIndex((x) => x.role === "thinking" && x.id === m.id);
      if (was >= 0 && at.thread[was].says?.length && said.role === "assistant") said.says = at.thread[was].says;
      const under = was >= 0 ? was : user ? at.thread.indexOf(user) + 1 : at.thread.length;
      at.thread = at.thread.filter((x) => x.role !== "thinking");
      at.thread.splice(Math.min(under, at.thread.length), 0, said);
      for (const first of next) { if (begin(first)) break; state.queue = state.queue.filter((x) => x !== first); }
      paint(); drawThread();
    } else if (m.type === "steered") {
      // Sent now, and the agent has taken it at a tool call: it is part of the run under way.
      const user = tabOf(m.id)?.thread.find((x) => x.role === "user" && x.id === m.id);
      if (user) { user.waits = "taken"; drawThread(); }
    } else if (m.type === "stream" && m.kind === "voice") { onVoice(m);
    } else if (m.type === "voice") { voiceAnswered(m.result);
    } else if (m.type === "talk") { talk();
    } else if (m.type === "stream") {
      const live = tabOf(m.stream)?.thread.find((x) => x.role === "thinking" && x.id === m.stream);
      if (!live || state.running !== m.stream) return; // a stopped request's progress is not shown
      if (m.kind === "context") { tabOf(m.stream).context = { used: m.used, window: m.window, parts: m.parts ?? {}, compacted: m.compacted ?? 0 }; paintRing(); return; }
      if (m.kind === "progress") { if (typeof m.text === "string" && m.text) (live.says ??= []).push(m.text.slice(0, 200)); schedule(); return; }
      if (m.kind === "text") live.streamed += m.text;
      else if (m.kind === "tool") live.calls.push({ id: m.id, name: m.name, input: m.input, answer: "running" });
      else if (m.kind === "calls") { for (const c of m.calls ?? []) { const at = live.calls.find((x) => x.id === c.id); if (at) Object.assign(at, c); else live.calls.push(c); } if ((m.calls ?? []).some((c) => String(c.name).startsWith("agents."))) vscode.postMessage({ type: "helpers" }); }
      else if (m.kind === "ask") live.asking = (m.calls ?? []).map((c) => ({ ...c, input: live.calls.find((x) => x.id === c.id)?.input ?? {} }));
      if (m.kind !== "text") live.streamed = ""; // text before a tool call was the model thinking aloud; the cards carry it on
      schedule();
    } else if (m.type === "review") { state.review = m.files ?? []; drawThread(); }
    else if (m.type === "kept") { state.kept = m.undo === true; drawThread(); }
    else if (m.type === "helpers") { state.helpers = Array.isArray(m.helpers) ? m.helpers : []; paint(); drawThread(); }
    else if (m.type === "skill") { if (m.proposal) state.skill = { proposal: m.proposal }; else if (m.adopted && state.skill) state.skill.adopted = m.adopted; paint(); drawThread(); }
    else if (m.type === "docs") { state.docs = Array.isArray(m.docs) ? m.docs.map(String) : []; }
    else if (m.type === "files") { state.files = m.files ?? []; if (state.menu && input.value.includes("@")) openMenu(input, contextMenu(input.value.slice(input.value.lastIndexOf("@") + 1, input.selectionStart))); }
    else if (m.type === "pills") { for (const p of m.pills ?? []) addPill(p); }
    else if (m.type === "history") { state.chats = (m.chats ?? []).slice(0, 8).map((t) => ({ title: t.note, age: t.at ? ages(Date.now() - t.at) : "" })); paint(); }
    else if (m.type === "models") { state.models = ["Auto", ...(m.models ?? [])]; paint(); }
    // A prompt handed over to be read before it is sent (a deeplink): it fills the box, and nothing is sent.
    else if (m.type === "commands") { projectCommands = (Array.isArray(m.commands) ? m.commands : []).filter((c) => /^\/[a-z0-9][a-z0-9._-]{0,47}$/.test(c?.name ?? "") && typeof c.text === "string" && c.text).slice(0, 50).map((c) => ({ name: c.name, text: c.text.slice(0, 10000), project: true })); }
    // A project carrying skills, custom agents or MCP servers the person has not trusted: asked once, on a card,
    // before any loads or is added.
    else if (m.type === "extensions" && Number.isInteger(m.asked) && (m.asked > 0 || (Number.isInteger(m.servers) && m.servers > 0)) && !trustAsked) {
      trustAsked = true;
      const servers = Number.isInteger(m.servers) && m.servers > 0 ? m.servers : 0;
      const parts = [m.asked > 0 ? `${m.asked} skill${m.asked === 1 ? "" : "s"} or custom agent${m.asked === 1 ? "" : "s"}: text ${AGENT} would read as instructions when you pick one` : "",
        servers ? `${servers} MCP server${servers === 1 ? "" : "s"} (.cursor/mcp.json), added with none of their tools allowed until you allow each one` : ""].filter(Boolean);
      const card = el("div", { class: "approve", role: "group", "aria-label": "Trust this project", "data-loose": "trust" },
        el("div", { class: "approve-head" }, icon("shield"), el("span", { text: servers && !m.asked ? "Trust this project's MCP servers?" : "Trust this project's own skills and agents?" })),
        el("div", { class: "approve-text", text: `This project's files carry ${parts.join("; and ")}. Load them only if you trust where the project came from.` }),
        el("div", { class: "approve-actions" },
          el("button", { class: "btn", on: { click: () => { card.remove(); vscode.postMessage({ type: "trust", answer: false }); paint(); } } }, "Not now"),
          el("button", { class: "btn primary", on: { click: () => { card.remove(); vscode.postMessage({ type: "trust", answer: true }); paint(); } } }, "Trust and load")));
      thread.hidden = false; thread.append(card); paint();
    }
    if (m.type === "extensions") { const ok = (e) => /^[a-z0-9][a-z0-9._-]{0,47}$/.test(e?.name ?? ""); projectExtras = [...(Array.isArray(m.skills) ? m.skills : []).filter(ok).map((e) => ({ name: `/${e.name}`, use: { kind: "skill", name: e.name }, does: String(e.description ?? "").slice(0, 120) })), ...(Array.isArray(m.agents) ? m.agents : []).filter(ok).map((e) => ({ name: `/${e.name}`, use: { kind: "agent", name: e.name }, does: String(e.description ?? "").slice(0, 120) }))].slice(0, 60); }
    else if (m.type === "fill") { if (typeof m.text === "string") { input.value = m.text.slice(0, 10000); paint(); input.focus(); } }
    else if (m.type === "restore") { restoreChats(m.chats, m.note, m.replace === true, typeof m.stopped === "string" ? m.stopped : ""); }
    else if (m.type === "new") { reset(); if (typeof m.prompt === "string" && m.prompt.trim()) { input.value = m.prompt; paint(); submit(); } }
    // Cursor's keys pressed outside this panel (the extension's commands): cancel what is running; the next mode.
    else if (m.type === "stop") { if (state.running) stop(); }
    else if (m.type === "cycle" && m.what === "mode") { nextMode(); }
    // A mode chosen outside the panel (a host's search or menu): one of the panel's own, or nothing.
    else if (m.type === "mode") { if (MODES.some((x) => x.id === m.id)) setMode(m.id); }
  });

  // ---- keys -------------------------------------------------------------------------------------------------------
  input.addEventListener("input", () => {
    paint();
    const before = input.value.slice(0, input.selectionStart);
    const at = /(?:^|\s)@([^\s@]*)$/.exec(before), slash = /^\/([a-z]*)$/.exec(before);
    if (at) openMenu(input, contextMenu(at[1])); else if (slash) openMenu(input, commandMenu(slash[1])); else if (state.menu) closeMenu();
  });
  // Escape closes an open menu wherever the focus is (a menu opened from a button leaves it on the button).
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && state.menu && document.activeElement !== input) { e.preventDefault(); closeMenu(); input.focus(); } });
  input.addEventListener("keydown", (e) => {
    if (state.menu) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); state.menu.move(e.key === "ArrowDown" ? 1 : -1); return; }
      if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); state.menu.pick(); return; }
      if (e.key === "Escape") { e.preventDefault(); closeMenu(); return; }
    }
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); submit(e.ctrlKey || e.metaKey); }
    else if (e.key === "Tab" && e.shiftKey) { e.preventDefault(); nextMode(); }
    else if (e.key === "." && (e.ctrlKey || e.metaKey)) { e.preventDefault(); nextMode(); }
    else if (e.key === "Backspace" && e.shiftKey && (e.ctrlKey || e.metaKey) && state.running) { e.preventDefault(); stop(); }
    else if (e.key === "/" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); const i = state.models.indexOf(state.model); state.model = state.models[(i + 1) % state.models.length]; persist(); paint(); }
    else if (e.key === "Escape" && state.running) stop();
    else if (e.key === " " && e.shiftKey && (e.ctrlKey || e.metaKey)) { e.preventDefault(); talk(); }
  });
  document.addEventListener("click", (e) => { if (state.menu && !state.menu.node.contains(e.target) && !e.target.closest?.(".pick,.icon,.add-context")) closeMenu(); });

  // Streamed text is drawn once a frame, however many pieces arrive in it.
  let frame = 0;
  function schedule() { if (!frame) frame = requestAnimationFrame(() => { frame = 0; drawThread(); }); }

  paint(); drawThread();
  vscode.postMessage({ type: "ready" });
  input.focus();
})();
