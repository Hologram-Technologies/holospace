// The hold and budget words (HK-97, HK-98), as the shell runs them (the pinned agent kernel), held to a reference
// written again here by hand and sharing no code with the kernel. They are written by hand in LexLean because their
// guarantee is about a sequence of acts: the rule-table tests of kernels.test.mjs do not reach them. Also the roster
// word's refusals (HK-96), each with words a person reads (the desk's model, ui/app/src/AgentDesk.lex.tex).
import assert from "node:assert/strict";
import test from "node:test";
import { json, kernels } from "./helpers.mjs";
import { DESK } from "../ui-surfaces.mjs";
import { budgetLine } from "../agent-budget.mjs";
import { FIELDS, GO, lineOf } from "../agent-kernel.mjs";

const hold = await json("./specs/hold.json");
const budget = await json("./specs/budget.json");
const roster = await json("./specs/roster.json");
const HELD = "held: the person holds the input; wait for the hand back";
const OWNER = "refused: only the person hands the input back";

/** The hold word, written again: who holds afterwards, or the refusal. */
function holdReference(holder, event, principal) {
  if (principal === "person") return event === "handback" ? "agent" : "person";
  if (holder === "person") return HELD;
  return event === "handback" ? OWNER : "agent";
}

test("hold: the kernel answers every request as the reference does, and each example as stated", async () => {
  for (const holder of ["agent", "person"]) for (const event of ["input", "take", "handback"]) for (const principal of ["person", "agent"]) {
    assert.equal(await kernels.hold.decide(`${holder} ${event} ${principal}`), holdReference(holder, event, principal), `${holder} ${event} ${principal}`);
  }
  for (const v of hold.vectors) assert.equal(await kernels.hold.decide(v.request), v.response, JSON.stringify(v.request));
  assert.deepEqual(FIELDS.hold, hold.fields.map((f) => f.name));
});

test("hold: from the person taking the input until they hand it back, no agent input is accepted", async () => {
  // Every sequence of six acts from the initial state: 6^6 traces over the kernel's own answers (it keeps each).
  const acts = [["input", "person"], ["take", "person"], ["handback", "person"], ["input", "agent"], ["take", "agent"], ["handback", "agent"]];
  let checked = 0;
  const walk = async (holder, depth) => {
    if (depth === 0) return;
    for (const [event, principal] of acts) {
      const said = await kernels.hold.decide(`${holder} ${event} ${principal}`);
      const accepted = GO.hold.includes(said);
      checked += 1;
      // The invariant: an agent's act is never accepted while the person holds.
      if (holder === "person" && principal === "agent") assert.equal(accepted, false, `${holder} ${event} ${principal} was accepted`);
      // The person always wins: their input or take-over is accepted and leaves them holding.
      if (principal === "person" && event !== "handback") assert.equal(said, "person");
      // Only the person changes who holds.
      const next = accepted ? said : holder;
      if (principal === "agent") assert.equal(next, holder);
      await walk(next, depth - 1);
    }
  };
  await walk(hold.initial.holder, 6);
  assert.equal(checked, 6 + 36 + 216 + 1296 + 7776 + 46656);
});

test("hold: a request outside its fields is invalid, never a holder", async () => {
  for (const bad of ["", "agent input", "agent input agent agent", "nobody input agent", "AGENT INPUT AGENT", " agent input agent", "agent  input agent"]) {
    assert.equal(await kernels.hold.decide(bad), "invalid", JSON.stringify(bad));
  }
  assert.equal(lineOf("hold", { holder: "agent", event: "input" }), "agent input ?");
});

/** The budget word, written again. */
function budgetReference({ event, limit, spent, amount, cap, running }) {
  if (event === "spend") return spent + amount <= limit ? "spend" : "over: today's budget is spent; raise it in AI settings";
  if (event === "start") return running < cap ? "start" : "full: every helper slot is busy; wait for one to finish";
  return running > 0 ? "finish" : "idle: no helper is running, so none can finish";
}

test("budget: the kernel answers as the reference does, at the boundaries and on 600 requests chosen by a fixed rule", async () => {
  for (const v of budget.vectors) assert.equal(await kernels.budget.decide(v.request), v.response, JSON.stringify(v.request));
  let seed = 20261205;
  const next = (most) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % (most + 1); };
  for (let i = 0; i < 600; i += 1) {
    const limit = next(3) === 0 ? next(999999999) : next(400), spent = next(limit + 3), cap = next(6);
    const r = { event: ["spend", "start", "finish"][next(2)], limit, spent, amount: next(1) ? next(8) : next(400), cap, running: next(cap + 2) };
    assert.equal(await kernels.budget.decide(budgetLine(r)), budgetReference(r), budgetLine(r));
  }
});

test("budget: from an empty day, no sequence of spends, starts and finishes passes the limit or the cap", async () => {
  let seed = 7;
  const next = (most) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % (most + 1); };
  for (let trace = 0; trace < 40; trace += 1) {
    const limit = next(50), cap = next(3);
    let spent = budget.initial.spent, running = budget.initial.running;
    for (let step = 0; step < 30; step += 1) {
      const event = ["spend", "start", "finish"][next(2)], amount = event === "spend" ? next(20) : 0;
      const said = await kernels.budget.decide(budgetLine({ event, limit, spent, amount, cap, running }));
      // The shell's own bookkeeping, as agent-budget.mjs does it: only an allowed act moves a number.
      if (said === "spend") spent += amount; else if (said === "start") running += 1; else if (said === "finish") running -= 1;
      assert.ok(spent <= limit && running <= cap && running >= 0, `after ${event}: spent ${spent} of ${limit}, running ${running} of ${cap}`);
    }
  }
});

test("budget: a request that is not six fields of an event and five numbers is invalid", async () => {
  for (const bad of ["", "spend 1 0 1 1", "spend 1 0 1 1 0 0", "spend 01 0 1 1 0", "spend 1 0 1 1 -1", "spend 1 0 1.5 1 0", "lend 1 0 1 1 0", "spend 1000000000 0 1 1 0", "spend  1 0 1 1 0"]) {
    assert.equal(await kernels.budget.decide(bad), "invalid", JSON.stringify(bad));
  }
});

test("each refusal of roster, hold and budget is a registered answer with words the person reads", async () => {
  // roster: every outcome but allow has its words in the desk's model, and a failure row for each refusal.
  const refusals = roster.outcomes.filter((o) => o !== "allow" && o !== "ask");
  assert.deepEqual(roster.failures.map((f) => f.answer).sort(), [...refusals].sort());
  for (const answer of [...refusals, "ask"]) assert.ok(DESK[`roster.${answer}`]?.length > 20, `roster.${answer} has no words`);
  // hold and budget: the answer is the refusal's own text, begun with the word the desk's words are named by.
  for (const [word, spec] of [["hold", hold], ["budget", budget]]) {
    for (const f of spec.failures) {
      const key = f.answer.startsWith("refused:") ? `${word}.owner` : `${word}.${f.answer.split(":")[0]}`;
      assert.ok(DESK[key]?.length > 10, `${key} has no words`);
      assert.ok(spec.vectors.some((v) => v.response === f.answer), `${f.id} answers no example`);
      assert.ok(new TextEncoder().encode(f.answer).length <= 64);
    }
  }
  // The desk's model proves how many refusals it has words for; they are these.
  const counted = Object.keys(DESK).filter((k) => /^(roster\.(primary|missing|taken|malformed|wider|owner)|hold\.(held|owner)|budget\.(over|full|idle))$/.test(k));
  assert.equal(counted.length, refusals.length + hold.failures.length + budget.failures.length);
});
