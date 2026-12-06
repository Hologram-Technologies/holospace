// Who holds the input of a terminal or the app's View (docs/Q-BOT-PHASE1.md; the hold word, HK-97).
//
// Q works in the project's terminal and on the app's View, and the person can take either over at any moment: a
// press of Take over, or simply typing or clicking there. From then until they hand it back, nothing Q sends there is
// accepted. This file keeps who holds each one and puts each act to the hold word; the word decides, and its own
// words are what a refused call is answered with. Nothing here decides.
//
// The holder is kept for the page's life, per surface. A reload gives the input back to the agent, which is the
// word's initial state; a run does not survive a reload either, so nothing of the agent's is waiting to use it.
import { ask } from "./agent-kernel.mjs";

/** The surfaces a hold is kept for: the project's terminal, the app's View, and the person's Linux machine. */
export const SURFACES = Object.freeze(["terminal", "view", "machine"]);

/**
 * The tools that send input, and where: the terminal's lines and the toolchain's verbs; presses and typing on the View;
 * commands and keys on the machine (looking sends nothing).
 */
export const surfaceOfTool = (name) => (name === "run_command" || String(name).startsWith("prism.") ? "terminal" : name === "view_press" || name === "view_type" ? "view" : name === "machine.run" || name === "machine.input" ? "machine" : null);

/**
 * Gives { holder(surface), take(surface), handBack(surface), personInput(surface), agentInput(surface), watch(f) }.
 * Each act answers { accepted, holder, said }: `said` is the word's answer, which for a refusal is its recovery text.
 * `watch(f)` is told (surface, holder, { ms }) whenever a holder changes.
 */
export function openHold({ kernels, now = () => performance.now() }) {
  const holders = new Map(SURFACES.map((s) => [s, "agent"]));
  const watchers = new Set();
  async function act(surface, event, principal) {
    if (!holders.has(surface)) throw Object.assign(new Error(`${JSON.stringify(surface)} is not a surface whose input is held`), { code: "hold.surface" });
    const t0 = now();
    const holder = holders.get(surface);
    const said = String(await ask(kernels, "hold", { holder, event, principal }));
    const accepted = said === "agent" || said === "person";
    if (accepted && said !== holder) {
      holders.set(surface, said);
      for (const f of watchers) f(surface, said, { ms: now() - t0 });
    }
    return { accepted, holder: holders.get(surface), said };
  }
  return Object.freeze({
    holder: (surface) => holders.get(surface) ?? null,
    take: (surface) => act(surface, "take", "person"),
    handBack: (surface) => act(surface, "handback", "person"),
    personInput: (surface) => act(surface, "input", "person"),
    agentInput: (surface) => act(surface, "input", "agent"),
    watch: (f) => { watchers.add(f); return () => watchers.delete(f); },
  });
}

/**
 * `tools` (agentTools, with whatever a page added) given back with every call that sends input put to the hold word
 * first: one the word refuses is answered with the word's own text and is not run. `onStep(step)` is told each call
 * that is about to run and each result, so a page can show what the agent is touching:
 * { phase: "start" | "done", id, name, input, surface, answer?, result? }.
 */
export function withHold(tools, hold, { onStep = () => {} } = {}) {
  return Object.freeze({
    ...tools,
    async call(calls, caller) {
      const refused = new Map();
      for (const c of calls) {
        const surface = surfaceOfTool(c.name);
        if (!surface) continue;
        const said = await hold.agentInput(surface);
        if (!said.accepted) refused.set(c.id, { id: c.id, name: c.name, input: c.input ?? {}, answer: said.said, held: surface });
      }
      const going = calls.filter((c) => !refused.has(c.id));
      for (const c of going) onStep({ phase: "start", id: c.id, name: c.name, input: c.input ?? {}, surface: surfaceOfTool(c.name) });
      const done = going.length ? await tools.call(going, caller) : [];
      for (const r of done) onStep({ phase: "done", id: r.within ?? r.id, name: r.name, input: r.input ?? calls.find((c) => c.id === (r.within ?? r.id))?.input ?? {}, surface: surfaceOfTool(r.name), answer: r.answer, result: r.result ?? null });
      for (const r of refused.values()) onStep({ phase: "done", id: r.id, name: r.name, input: r.input, surface: r.held, answer: r.answer, result: null });
      const by = new Map([...done.filter((r) => !r.within), ...refused.values()].map((r) => [r.id, r]));
      // In the order asked; a call's inner steps (a skill's) follow as the tools gave them.
      return [...calls.map((c) => by.get(c.id)).filter(Boolean), ...done.filter((r) => r.within)];
    },
  });
}
