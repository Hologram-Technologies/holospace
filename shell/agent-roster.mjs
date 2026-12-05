// Named agents (docs/Q-BOT-PHASE1.md; the roster word, HK-96). Q is the primary agent. Any other agent is one the
// person named: it lasts, it has a conversation and a project of its own, and it holds no more than Q does.
//
// A named agent is a LexLean module of its own project, app/src/<Name>Agent.lex.tex: its name, what it is for, the
// class it may hold (0 reads, 1 writes the workspace), the hosts it may reach and where its memory is kept. As with a
// skill or a surface, the module's text is the agent: `writeAgent` writes LexLean's one canonical spelling, and
// `readAgent` reads only that form back. It is kept only when LexLean accepts it (the caller's check).
//
// Whether an agent is made, renamed, pinned, deleted or given what it may hold is the roster word's answer. This file
// states the facts in the word's order and decides nothing.
import { ask } from "./agent-kernel.mjs";

const refuse = (code, message, extra = {}) => { throw Object.assign(new Error(message), { code, ...extra }); };
/** The primary agent's name is taken: no other agent is called Q. */
export const PRIMARY = "Q";
const NAME = /^[A-Za-z][A-Za-z0-9 -]{0,29}$/;
const MODULE = /^[A-Z][A-Za-z0-9]{0,40}Agent$/;
const RANK = ["read", "write", "network"];
const EFFECTS = ["read", "write"];

/** A name as it is compared: case and the spaces around it do not make two names. */
const keyOf = (name) => String(name ?? "").trim().replace(/\s+/g, " ").toLowerCase();
/** A name as it is kept. */
export const tidyName = (name) => String(name ?? "").trim().replace(/\s+/g, " ");
/** Whether text is a name an agent may have (1 to 30 letters, digits, spaces or hyphens, starting with a letter). */
export const isName = (name) => NAME.test(tidyName(name)) && !/[ -]$/.test(tidyName(name));

/** The module an agent of this name is written as: its words, capitalised and joined, ending Agent. */
export function moduleOf(name) {
  const words = tidyName(name).split(/[ -]+/).filter(Boolean);
  return `${words.map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join("").slice(0, 36)}Agent`;
}
/** Where an agent's module lives in its project. */
export const pathOf = (name) => `app/src/${moduleOf(name)}.lex.tex`;
/** True when a path is where an agent's module lives. */
export const isAgentPath = (path) => /(^|\/)app\/src\/[A-Z][A-Za-z0-9]{0,40}Agent\.lex\.tex$/.test(path);

/**
 * The roster word's `name` fact for a name asked for: "same" when it is the agent's own already, "malformed" when it
 * is not a name, "taken" when Q or another agent has it (or its module), else "free". `others` are the other agents'
 * names.
 */
export function nameFact(wanted, { own = null, others = [] } = {}) {
  if (own !== null && keyOf(wanted) === keyOf(own) && tidyName(wanted) === tidyName(own)) return "same";
  if (!isName(wanted)) return "malformed";
  const taken = new Set([PRIMARY, ...others].flatMap((n) => [keyOf(n), moduleOf(n).toLowerCase()]));
  return taken.has(keyOf(wanted)) || taken.has(moduleOf(wanted).toLowerCase()) ? "taken" : "free";
}

/**
 * The roster word's `reach` fact: within when the class asked, each host and the model are within what Q holds. A
 * model is within only when the person granted it (`q.models`, names); none ("") is Q's own model (B11).
 */
export function reachFact(agent, q) {
  const cls = RANK.indexOf(agent?.effect ?? "read"), mine = RANK.indexOf(q?.allowed ?? "read");
  const hosts = new Set(q?.hosts ?? []);
  const model = agent?.model ?? "";
  return cls >= 0 && mine >= 0 && cls <= mine && (agent?.hosts ?? []).every((h) => hosts.has(h)) && (model === "" || (q?.models ?? []).includes(model)) ? "within" : "wider";
}

/** The class an agent's session runs under: its own, never wider than Q's. */
export const classWithin = (agent, allowed) => RANK[Math.min(Math.max(0, RANK.indexOf(agent?.effect ?? "read")), Math.max(0, RANK.indexOf(allowed ?? "read")))];

/** Asks the roster word. Gives its answer: allow, ask, or a refusal's name (primary, missing, taken, malformed, wider, owner). */
export const decideRoster = (kernels, { action, principal = "person", target = "named", name = "same", reach = "within", consent = false }) =>
  ask(kernels, "roster", { action, principal, target, name, reach, consent: consent ? "yes" : "no" });

/** A LexLean string literal, as surface.mjs writes one. */
function literal(s) {
  if (/[\u0000-\u001f\u007f]/.test(s)) refuse("agent.text", "an agent's text holds no control character");
  return `"${s.replace(/\\/g, "\\\\").replace(/"/g, "\\\"")}"`;
}
const unliteral = (s) => s.slice(1, -1).replace(/\\(["\\])/g, "$1");

/** Checks an agent's record: { name, role, effect: "read" | "write", hosts: [host], memory: "own" | "shared", model }. Gives it. */
export function checkAgent(agent) {
  if (!isName(agent?.name)) refuse("agent.name", `${JSON.stringify(agent?.name)} is not an agent's name`);
  if (keyOf(agent.name) === keyOf(PRIMARY)) refuse("agent.name", `${PRIMARY} is the primary agent's name`);
  if (!MODULE.test(moduleOf(agent.name))) refuse("agent.name", `${JSON.stringify(agent.name)} does not make a module name`);
  if (typeof agent.role !== "string" || agent.role.length > 300) refuse("agent.role", "what an agent is for is said in up to 300 characters");
  if (!EFFECTS.includes(agent.effect)) refuse("agent.effect", "an agent reads, or writes the workspace; it holds no more");
  if (!Array.isArray(agent.hosts) || agent.hosts.length > 16 || !agent.hosts.every((h) => /^[a-z0-9.-]{1,253}$/.test(h))) refuse("agent.hosts", "an agent's hosts are up to 16 host names");
  if (!["own", "shared"].includes(agent.memory)) refuse("agent.memory", "an agent's memory is its own, or shared with Q");
  if (typeof (agent.model ?? "") !== "string" || (agent.model ?? "").length > 200) refuse("agent.model", "an agent's model is a granted model's name, or none for Q's own");
  return agent;
}

/** The module's text, in LexLean's one canonical spelling. */
export function writeAgent(agent) {
  checkAgent(agent);
  const record = `(record AgentRecord {name := ${literal(tidyName(agent.name))}, role := ${literal(agent.role)}, effect := ${EFFECTS.indexOf(agent.effect)}, hosts := ${literal(agent.hosts.join(" "))}, memory := ${literal(agent.memory)}, model := ${literal(agent.model ?? "")}})`;
  return [
    `\\begin{lexlean}{${moduleOf(agent.name)}}`,
    "\\useglossary{lexlean.std.bool@1.2.0}",
    "\\useglossary{lexlean.std.nat@1.2.0}",
    "\\useglossary{prism.arch@1.0.0}",
    "\\title{Text application model}",
    "\\begin{semanticmodule}",
    "definition{name: effectRead, parameters: [], result: Nat, body: 0}",
    "",
    "definition{name: effectWrite, parameters: [], result: Nat, body: 1}",
    "",
    "structure{\n  name: AgentRecord,\n  type_parameters: [],\n  parameters: [],\n  fields: [\n    {name: name, type: String},\n    {name: role, type: String},\n    {name: effect, type: Nat},\n    {name: hosts, type: String},\n    {name: memory, type: String},\n    {name: model, type: String}\n  ]\n}",
    "",
    ["definition{", "  name: agent,", "  parameters: [],", "  result: AgentRecord,", `  body: ${record}`, "}"].join("\n"),
    "",
    ["definition{", "  name: holdsBeyondWrite,", "  parameters: [],", "  result: Bool,", "  body: ((effectWrite) <? (project (agent) effect))", "}"].join("\n"),
    "",
    ["theorem{", "  name: this_agent_holds_no_more_than_the_workspace,", "  parameters: [],", "  statement: ((holdsBeyondWrite) = false),", "  proof: decide{},", "  axioms: [Quot.sound, propext]", "}"].join("\n"),
    "\\end{semanticmodule}",
    "\\end{lexlean}",
    "",
  ].join("\n");
}

const STRING = String.raw`"(?:[^"\\]|\\.)*"`;
const RECORD = new RegExp(String.raw`^\(record AgentRecord \{name := (${STRING}), role := (${STRING}), effect := ([01]), hosts := (${STRING}), memory := (${STRING}), model := (${STRING})\}\)$`);

/** Reads a module `writeAgent` wrote. Anything else is refused. */
export function readAgent(text) {
  const src = String(text ?? "").replace(/\r\n/g, "\n");
  const body = /\n  name: agent,\n  parameters: \[\],\n  result: AgentRecord,\n  body: ([^\n]*)\n/.exec(src)?.[1] ?? refuse("agent.form", "no agent in the module");
  const m = RECORD.exec(body) ?? refuse("agent.form", "the agent is not in the writer's form");
  const agent = { name: unliteral(m[1]), role: unliteral(m[2]), effect: EFFECTS[Number(m[3])], hosts: unliteral(m[4]).split(" ").filter(Boolean), memory: unliteral(m[5]), model: unliteral(m[6]) };
  let again = null;
  try { again = writeAgent(agent); } catch { /* refused below */ }
  if (again !== src.replace(/\n*$/, "\n")) refuse("agent.form", "not an agent in the writer's form");
  return agent;
}

/**
 * The agents a person keeps, over what a page remembers of them. `list()` gives the remembered entries
 * ([{ id, name, pinned, at }]); `save(list)` keeps them; `q()` gives what Q holds now ({ allowed, hosts, models }).
 * `make({ id, agent, text, path })`, `rewrite({ id, agent, text, path, was })` and `drop({ id })` do the work in the
 * agent's project once the word has allowed it; `make` and `rewrite` answer true only when LexLean accepted the module.
 *
 * Each act gives { answer, agent? }: answer is the roster word's (allow, ask, or the refusal's name), or "unchecked"
 * when the word allowed it and LexLean refused the module, in which case nothing is kept.
 */
export function openRoster({ kernels, list, save, q, make, rewrite, drop, now = () => Date.now() }) {
  const names = (but = null) => list().filter((a) => a.id !== but).map((a) => a.name);
  const find = (id) => list().find((a) => a.id === id) ?? null;
  const targetOf = (id) => (id === PRIMARY ? "primary" : find(id) ? "named" : "none");

  async function create({ name, role = "", effect = null, hosts = [], principal = "person", consent = false }) {
    const held = await q();
    // A new agent starts with what Q holds for the workspace and no host: it asks for more when it needs it.
    const agent = { name: tidyName(name), role: String(role).slice(0, 300), effect: effect ?? (held.allowed === "read" ? "read" : "write"), hosts, memory: "own", model: "" };
    const answer = await decideRoster(kernels, { action: "create", principal, target: "none", name: nameFact(name, { others: names() }), reach: reachFact(agent, held), consent });
    if (answer !== "allow") return { answer };
    const id = await make({ agent, text: writeAgent(agent), path: pathOf(agent.name) });
    if (!id) return { answer: "unchecked" };
    save([...list(), { id, name: agent.name, pinned: false, at: now() }]);
    return { answer, agent: find(id) };
  }

  async function rename(id, name, { principal = "person", consent = false, read }) {
    const mine = find(id);
    const answer = await decideRoster(kernels, { action: "rename", principal, target: targetOf(id), name: nameFact(name, { own: mine?.name ?? null, others: names(id) }), consent });
    if (answer !== "allow" || !mine || tidyName(name) === mine.name) return { answer };
    const agent = { ...(await read(id)), name: tidyName(name) };
    if (!(await rewrite({ id, agent, text: writeAgent(agent), path: pathOf(agent.name), was: pathOf(mine.name) }))) return { answer: "unchecked" };
    save(list().map((a) => (a.id === id ? { ...a, name: agent.name } : a)));
    return { answer, agent: find(id) };
  }

  async function pin(id, pinned, { principal = "person" } = {}) {
    const answer = await decideRoster(kernels, { action: "pin", principal, target: targetOf(id) });
    if (answer === "allow" && find(id)) save(list().map((a) => (a.id === id ? { ...a, pinned: Boolean(pinned) } : a)));
    return { answer, agent: find(id) };
  }

  async function remove(id, { principal = "person", consent = false } = {}) {
    const answer = await decideRoster(kernels, { action: "delete", principal, target: targetOf(id), consent });
    if (answer !== "allow") return { answer };
    await drop({ id });
    save(list().filter((a) => a.id !== id));
    return { answer };
  }

  /** What an agent may hold, changed: only narrower than Q's, only by the person, only on their yes. */
  async function grant(id, { effect, hosts = [], model = "" }, { principal = "person", consent = false, read }) {
    const mine = find(id);
    const next = { effect, hosts, model };
    const answer = await decideRoster(kernels, { action: "grant", principal, target: targetOf(id), reach: reachFact(next, await q()), consent });
    if (answer !== "allow" || !mine) return { answer };
    const agent = { ...(await read(id)), ...next };
    if (!(await rewrite({ id, agent, text: writeAgent(agent), path: pathOf(agent.name), was: pathOf(agent.name) }))) return { answer: "unchecked" };
    return { answer, agent: mine };
  }

  /** The list as the sidebar shows it: Q first, then the pinned, then the rest, newest first. */
  const shown = () => [{ id: PRIMARY, name: PRIMARY, primary: true, pinned: true }, ...[...list()].sort((a, b) => Number(b.pinned) - Number(a.pinned) || (b.at ?? 0) - (a.at ?? 0))];

  return Object.freeze({ create, rename, pin, remove, grant, shown });
}
