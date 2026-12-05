// Q coordinates helpers (docs/Q-HARNESS.md, feature 3): `agents.start({ role, model, goal, class })` starts a helper
// agent in this tab, on its own branch (a snapshot of Q's branch as it is) and its own transcript. Its role is a
// record of Hologram's model (HelperRoles.lex.tex: the class and the tools it may use), its class may only narrow Q's,
// and the same kernel words decide each of its calls. Q merges or discards each helper's branch; the person still
// promotes Q's. OpenCode's subagents run in the background and report back; here, too, a start answers at once and
// `agents.wait` gives the result, so Q can start several in one turn and they run side by side.
//
// The delegate word (HK-34, to=tab) decides the start (send), the run, and the merge (keep): a helper is started only
// within Q's grant, and its branch is merged only as a branch, once the LexLean it changed checks.
import { ask } from "./agent-kernel.mjs";
import { openBranch } from "./agent-branch.mjs";
import { ROLES } from "./ui-surfaces.mjs";

const refuse = (code, message, extra = {}) => { throw Object.assign(new Error(message), { code, ...extra }); };
const RANK = ["read", "write", "network"];
const narrower = (a, b) => RANK.indexOf(a) >= 0 && RANK.indexOf(a) <= RANK.indexOf(b);

/**
 * The helpers of one Q session. `branch` is Q's branch; `allowed` Q's class; `granted()` the models the person
 * granted ([{ model, provider }]); `prefer` the person's choice of model per role preference ({ fast, strong }, model
 * names) or null; `sessionFor({ name, branch, model, allowed, scope })` makes a helper's agent session; `check(session,
 * paths)` runs the checks a merge needs on the helper's branch and gives true when they pass.
 */
export function openHelpers({ kernels, store, branch, root = "/workspace", allowed = "write", granted = async () => [], prefer = null, sessionFor, check, roles = ROLES, onChange = () => {}, current = () => null, slots = null }) {
  const helpers = new Map();
  let n = 0;
  const view = (h) => ({ id: h.id, role: h.role.name, model: h.model, goal: h.goal, state: h.state, turns: h.out?.turns ?? h.turns, calls: h.out?.calls?.length ?? h.calls, changed: h.changed ?? [], answer: h.out?.answer ?? null, ms: h.ms ?? null, error: h.error ?? null });
  const changed = () => onChange([...helpers.values()].map(view));

  /** The model a helper runs on: the one named (it must be granted), else the person's pick for the role's kind, else Q's own (null). */
  async function modelFor(role, name) {
    const models = await granted();
    if (name && name !== "Auto") return models.some((m) => m.model === name) ? name : refuse("helpers.model", `${name} is not a model granted in this holospace`);
    const pick = prefer?.[role.model] ?? current();
    return pick && models.some((m) => m.model === pick) ? pick : null;
  }

  /** Starts one: answers at once with its id; its run goes on in the background. */
  async function start({ role: roleName, model = null, goal, class: wanted = null, holder = allowed }) {
    const t0 = performance.now();
    const role = roles.find((r) => r.name === roleName) ?? refuse("helpers.role", `there is no role ${JSON.stringify(roleName)}: ${roles.map((r) => r.name).join(", ")}`);
    if (typeof goal !== "string" || !goal.trim()) refuse("helpers.goal", "a helper needs a goal");
    const cls = wanted ?? role.effect;
    // Its class is what was asked, within the role's and within what Q holds now (its mode's class); a wider ask is the
    // delegate word's to refuse.
    const within = narrower(cls, role.effect) && narrower(cls, holder);
    const name = await modelFor(role, model).catch(() => "ungranted");
    const facts = { to: "tab", grant: within && name !== "ungranted" ? "subset" : "wider", expiry: "live", signature: "none", shape: "branch", proof: "unchecked" };
    const said = await ask(kernels, "delegate", { stage: "send", ...facts });
    if (said !== "send") refuse("agent.delegate", `the delegate word answered ${said}: a helper may not hold more than ${holder}, nor a model the person did not grant`, { answer: said });
    // One more helper only while a slot is free: the budget word's answer (HK-98), with its own words when it refuses.
    const room = slots ? await slots.start() : "start";
    if (room !== "start") refuse("agent.budget", room, { answer: room });
    n += 1;
    const id = `${role.name}-${n}`;
    const own = await openBranch({ kernels, store, live: branch.vfs, session: `helper-${id}`, root });
    const session = sessionFor({ name: `helper-${id}`, branch: own, model: name, allowed: cls, scope: new Set(role.tools) });
    const h = { id, role, model: name ?? "Auto", goal, cls, branch: own, session, state: "running", started: t0 };
    helpers.set(id, h);
    h.done = (async () => {
      if ((await ask(kernels, "delegate", { stage: "run", ...facts })) !== "run") { h.state = "refused"; return; }
      try { h.out = await session.run(goal, { model: name ?? null, mode: cls === "read" ? "ask" : "agent" }); h.state = "done"; } catch (error) { h.state = "failed"; h.error = String(error?.message ?? error); }
      h.changed = own.diff().map((d) => d.path);
      h.ms = Math.round(performance.now() - t0);
      changed();
    })().finally(() => slots?.finish());
    changed();
    return { id, role: role.name, model: h.model, class: cls, state: h.state, startMs: Math.round(performance.now() - t0) };
  }

  /** Waits for helpers (all when no ids): each one's answer, what it changed, its turns and calls. */
  async function wait(ids = null) {
    const which = (ids?.length ? ids : [...helpers.keys()]).map((id) => helpers.get(id) ?? refuse("helpers.missing", `no helper ${id}`));
    await Promise.all(which.map((h) => h.done));
    return which.map(view);
  }

  /**
   * Merges a helper's branch into Q's: the delegate word keeps it only once checked here (its changed LexLean
   * modules check), and only where Q's branch has not changed the same file since the helper started.
   */
  async function merge(id) {
    const h = helpers.get(id) ?? refuse("helpers.missing", `no helper ${id}`);
    await h.done;
    if (h.state === "merged" || h.state === "discarded") refuse("helpers.state", `${id} is already ${h.state}`);
    const diff = h.branch.diff();
    const checked = diff.length === 0 || (await check(h.session, diff.map((d) => d.path)));
    const said = await ask(kernels, "delegate", { stage: "keep", to: "tab", grant: "subset", expiry: "live", signature: "none", shape: "branch", proof: checked ? "checked" : "unchecked" });
    if (said !== "keep") return { id, answer: said, merged: [] };
    const ours = new Map(branch.diff().map((d) => [d.path, d.to]));
    const conflicts = diff.filter((d) => ours.has(d.path) && ours.get(d.path) !== d.from);
    if (conflicts.length) return { id, answer: "conflict", merged: [], conflicts: conflicts.map((d) => d.path) };
    for (const d of diff) {
      if (d.change === "deleted") await branch.remove(d.path);
      else await branch.write(d.path, h.branch.vfs.fs.readFile(`${root}/${d.path}`));
    }
    h.state = "merged";
    changed();
    return { id, answer: said, merged: diff.map((d) => d.path) };
  }

  /** Discards a helper's branch: nothing of it reaches Q's. */
  function discard(id) {
    const h = helpers.get(id) ?? refuse("helpers.missing", `no helper ${id}`);
    h.state = "discarded";
    changed();
    return { id, discarded: true };
  }

  return Object.freeze({ start, wait, merge, discard, list: () => [...helpers.values()].map(view), roles: () => roles });
}
