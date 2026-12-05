// The home's agents (docs/Q-BOT-PHASE1.md): the list in the sidebar, and the one small card that names, renames or
// deletes one. Q is first and primary; the others are the person's named agents, pinned ones first. An agent is a
// project of its own with its module in it (agent-roster.mjs), so opening one is opening its project, and everything
// the home already does for a project (the chat, the files, the terminal, the app) it does for an agent.
//
// The page decides nothing here either: each act is the roster word's (HK-96), and a module LexLean refuses is not
// kept. Every word on screen is the desk's model's (ui/app/src/AgentDesk.lex.tex, projected into ui-surfaces.mjs).
import { DESK } from "./ui-surfaces.mjs";
import { sayWith } from "./desk-words.mjs";
import { PRIMARY, openRoster, pathOf, readAgent } from "./agent-roster.mjs";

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
const glyph = (d) => { const s = document.createElementNS(SVG, "svg"); s.setAttribute("viewBox", "0 0 24 24"); s.setAttribute("aria-hidden", "true"); s.setAttribute("class", "row-icon"); for (const part of d.split("|")) { const p = document.createElementNS(SVG, "path"); p.setAttribute("d", part); s.append(p); } return s; };
export const AGENT_ICON = "M12 4a4 4 0 0 1 4 4v1a4 4 0 0 1-8 0V8a4 4 0 0 1 4-4z|M5 20a7 7 0 0 1 14 0";
const ICON = { more: "M6 12h.01M12 12h.01M18 12h.01", plus: "M12 5v14M5 12h14", pin: "M9 4h6l-1 6 3 3H7l3-3z|M12 13v7", edit: "M4 20h4L19 9l-4-4L4 16z", trash: "M5 7h14M9 7V4h6v3M7 7l1 13h8l1-13" };
const dec = new TextDecoder(), enc = new TextEncoder();

/**
 * `list` and `card`: the sidebar's list and the card's element. `kernels()`: the kernels. `remembered()` and
 * `remember(list)`: what this browser keeps of projects (an agent is an entry with `agent: { pinned }`). `open()`: the
 * open project or null. `choose(id)`: opens one. `begin(name)`: makes a project of that name ({ id, space, ai }).
 * `project(id)`: an agent's project, opened. `q()`: what Q holds now. `forget(id)`: removes what is kept of a project.
 * `menu(button, groups)`: the page's own picker. `working(id)`: whether the agent works there. `say(text)`.
 * `changed()`: the page draws itself again (it calls draw).
 * Gives { draw(), create(), options() }.
 */
export function agentsSide({ list, card, kernels, remembered, remember, open, choose, begin, project, q, forget, menu, working = () => false, say = () => {}, changed = () => {} }) {
  const agents = () => remembered().filter((p) => p.agent).map((p) => ({ id: p.id, name: p.name, pinned: p.agent.pinned === true, at: p.at }));
  const save = (next) => {
    const by = new Map(next.map((a) => [a.id, a]));
    remember(remembered().filter((p) => !p.agent || by.has(p.id)).map((p) => (by.has(p.id) ? { ...p, name: by.get(p.id).name, agent: { pinned: by.get(p.id).pinned === true } } : p)));
  };
  const check = async (p, path) => { const said = await p.ai.check({ path }).catch(() => null); return said?.checked === true && said.ok === true; };
  const read = async (id) => { const p = await project(id); const mine = agents().find((a) => a.id === id); return readAgent(dec.decode(await p.space.workspace.readFile(pathOf(mine.name)))); };
  const roster = () => openRoster({
    kernels: kernels(), list: agents, save, q,
    // A new agent: a project of its own begun by init, its module written as the person's file, kept only when LexLean accepts it.
    make: async ({ agent, text, path }) => {
      const p = await begin(agent.name);
      await p.space.workspace.writeFile(path, enc.encode(text));
      if (await check(p, path)) return p.id;
      await forget(p.id);
      return null;
    },
    rewrite: async ({ id, text, path, was }) => {
      const p = await project(id);
      const before = await p.space.workspace.readFile(was).catch(() => null);
      await p.space.workspace.writeFile(path, enc.encode(text));
      if (await check(p, path)) { if (was !== path) await p.space.workspace.delete(was).catch(() => null); return true; }
      // Refused: the module is put back as it was, and nothing of the change is kept.
      if (was !== path) await p.space.workspace.delete(path).catch(() => null); else if (before) await p.space.workspace.writeFile(was, before);
      return false;
    },
    drop: ({ id }) => forget(id),
  });

  // ---- the card: one name field, or one question ------------------------------------------------------------------
  const title = el("h3", { id: "agent-card-title" });
  const field = el("input", { id: "agent-name", type: "text", maxlength: "30", autocomplete: "off", spellcheck: "false", "aria-labelledby": "agent-card-title" });
  const note = el("p", { id: "agent-note", role: "status" });
  // The details: what the agent may hold, and its model (B11). Each choice offers only what Q holds now.
  const holds = el("select", { id: "agent-holds", "aria-label": DESK["agents.holds"] });
  const modelPick = el("select", { id: "agent-model", "aria-label": DESK["agents.model"] });
  const details = el("div", { id: "agent-details", hidden: true },
    el("label", {}, el("span", { text: DESK["agents.holds"] }), holds), el("label", {}, el("span", { text: DESK["agents.model"] }), modelPick));
  const yes = el("button", { id: "agent-yes", type: "button" });
  const no = el("button", { id: "agent-no", type: "button", text: DESK["agents.cancel"] });
  card.replaceChildren(title, field, details, note, yes, no);
  let act = null;
  const close = () => { card.hidden = true; act = null; };
  const refusal = (answer) => (answer === "unchecked" ? sayWith(DESK, "agents.unchecked", { name: field.value.trim() }) : DESK[`roster.${answer}`] ?? answer);
  async function submit() {
    if (!act || yes.disabled) return;
    yes.disabled = true;
    try {
      const out = await act();
      if (out.answer === "allow") { close(); changed(); if (typeof out.go === "string") await choose(out.go); return; }
      note.textContent = refusal(out.answer);
      note.className = "refused";
    } catch (error) { note.textContent = String(error?.message ?? error); note.className = "refused"; } finally { yes.disabled = false; }
  }
  yes.addEventListener("click", submit);
  no.addEventListener("click", close);
  card.addEventListener("keydown", (event) => { if (event.key === "Enter") { event.preventDefault(); submit(); } else if (event.key === "Escape") { event.preventDefault(); close(); } });
  function ask({ heading, button, value = null, hint = "", run, detail = false }) {
    details.hidden = !detail;
    title.textContent = heading;
    yes.textContent = button;
    field.hidden = value === null;
    field.value = value ?? "";
    field.placeholder = DESK["agents.name"];
    note.textContent = hint;
    note.className = "";
    act = run;
    card.hidden = false;
    (detail ? holds : value === null ? no : field).focus();
    if (value !== null) field.select();
  }

  /** "New agent": a name, and it is made. What it is for is the first message. */
  const create = () => ask({ heading: DESK["agents.new"], button: DESK["agents.create"], value: "", hint: DESK["agents.hint"], run: async () => {
    const name = field.value;
    say(sayWith(DESK, "agents.making", { name: name.trim() }));
    const out = await roster().create({ name }).finally(() => say(""));
    return { ...out, go: out.agent?.id };
  } });
  const rename = (a) => ask({ heading: `${DESK["agents.rename"]} ${a.name}`, button: DESK["agents.save"], value: a.name, run: async () => {
    const out = await roster().rename(a.id, field.value, { read });
    // The open agent's title follows its new name.
    if (out.answer === "allow" && open()?.id === a.id && out.agent) open().name = out.agent.name;
    return out;
  } });
  // The person's press on Delete, on a card that says what cannot be undone, is the fresh yes the word asks for.
  const remove = (a) => ask({ heading: `${DESK["agents.delete"]} ${a.name}`, button: DESK["agents.delete"], hint: sayWith(DESK, "agents.delete.ask", { name: a.name }), run: async () => {
    const out = await roster().remove(a.id, { consent: true });
    return out.answer === "allow" && open()?.id === a.id ? { ...out, go: "" } : out;
  } });
  const pin = async (a) => { await roster().pin(a.id, !a.pinned); changed(); };
  /**
   * Details: what the agent may hold (reading, or changing the project) and its model. The choices are only what Q
   * holds now and the models the person granted, and the roster word decides again on Save, the person's fresh yes.
   */
  const detailsOf = async (a) => {
    const [now, held] = await Promise.all([read(a.id), q()]);
    holds.replaceChildren(...["read", "write"].filter((e) => e === "read" || held.allowed !== "read").map((e) => el("option", { value: e, text: DESK[`agents.holds.${e}`] })));
    holds.value = now.effect;
    modelPick.replaceChildren(el("option", { value: "", text: DESK["agents.model.q"] }), ...(held.models ?? []).map((m) => el("option", { value: m, text: m })));
    modelPick.value = (held.models ?? []).includes(now.model) ? now.model : "";
    ask({ heading: `${DESK["agents.details"]}: ${a.name}`, button: DESK["agents.save"], hint: DESK["agents.details.hint"], detail: true, run: async () => {
      const out = await roster().grant(a.id, { effect: holds.value, hosts: now.hosts, model: modelPick.value }, { consent: true, read });
      // The open agent works under its new details from its next request.
      if (out.answer === "allow" && open()?.id === a.id) open().agent = await read(a.id);
      return out;
    } });
  };

  /** What an agent's menu offers, as the page's picker takes it. */
  const actions = (a) => [{ title: a.name, options: [
    { name: DESK["agents.details"], icon: ICON.more, pick: () => detailsOf(a) },
    { name: DESK["agents.rename"], icon: ICON.edit, pick: () => rename(a) },
    { name: a.pinned ? DESK["agents.unpin"] : DESK["agents.pin"], icon: ICON.pin, pick: () => pin(a) },
    { name: DESK["agents.delete"], icon: ICON.trash, pick: () => remove(a) },
  ] }];

  function draw() {
    const at = open();
    const shown = openRoster({ kernels: null, list: agents, save, q }).shown();
    const isAgent = agents().some((a) => a.id === at?.id);
    list.replaceChildren(...shown.map((a) => {
      const current = a.primary ? !isAgent : at?.id === a.id;
      const row = el("button", { type: "button", class: "row", "data-agent": a.primary ? PRIMARY : a.id, "aria-current": String(current), on: { click: () => choose(a.primary ? "" : a.id) } },
        glyph(AGENT_ICON), el("span", { class: "dot", hidden: !(a.primary ? false : working(a.id)) }), el("span", { class: "name", text: a.name }),
        a.primary ? el("span", { class: "age", text: DESK["agents.primary"] }) : a.pinned ? el("span", { class: "age pinned", text: "•", title: DESK["agents.unpin"] }) : null);
      if (a.primary) return row;
      const more = el("button", { type: "button", class: "side-icon agent-more", "aria-label": sayWith(DESK, "agents.more", { name: a.name }), title: sayWith(DESK, "agents.more", { name: a.name }), "aria-haspopup": "dialog", "aria-expanded": "false", on: { click: () => menu(more, () => actions(a)) } }, glyph(ICON.more));
      return el("div", { class: "agent-row" }, row, more);
    }), el("button", { type: "button", class: "row", id: "new-agent", on: { click: create } }, glyph(ICON.plus), DESK["agents.new"]));
  }

  /** The agents as the start picker's options (a narrow window has no sidebar): each one, then "New agent". */
  const options = () => [...agents().map((a) => ({ name: a.name, icon: AGENT_ICON, chosen: open()?.id === a.id, pick: () => choose(a.id) })), { name: DESK["agents.new"], icon: ICON.plus, pick: create }];

  return Object.freeze({ draw, create, options, agents, read });
}
