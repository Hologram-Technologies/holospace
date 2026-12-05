// The day's budget, stored, and the cap on helpers (docs/Q-BOT-PHASE1.md; the budget word, HK-98).
//
// Before this, a day's spending was a number in memory (agent-grants.mjs dailyBudget): a reload gave a full day back,
// and nothing capped how many helpers ran at once. Here what was spent today is a record in the store, under the key
// the caller gives (the home gives one for the person, so every project draws on one day), and the helpers running
// are counted for the same key. Whether a call is paid for and whether one more helper starts is the budget word's
// answer, never this file's: it puts the facts in the word's order, and adds what a call really used afterwards.
//
// The word decides a spend from the amount asked (the most the call may write). What a call really used is known
// only when it ends, and it counts the request's own tokens too, so the stored figure can pass the limit by one
// call's size; every later spend is then refused. That gap is the provider's, and it is said here rather than hidden.
import { canonical } from "./agent-context.mjs";

export const BUDGET_SCHEMA = "holospace/agent-budget/1";
/** How many helpers and agents run at once when the person's settings name no cap. */
export const HELPERS_AT_ONCE = 4;
/** The budget word reads numbers of at most nine digits. */
const MOST = 999999999;
const enc = new TextEncoder();
const dec = new TextDecoder();
const whole = (n) => Math.max(0, Math.min(MOST, Math.floor(Number.isFinite(n) ? n : 0)));
const dayOf = (ms) => Math.floor(ms / 86400000);
// Helpers running, by store and key: every session of a page that draws on one day shares one count.
const RUNNING = new WeakMap();

/** The budget word's request line: the event, then the day's limit, what is spent, the amount, the cap, the running. */
export const budgetLine = ({ event, limit, spent, amount = 0, cap, running }) => [event, whole(limit), whole(spent), whole(amount), whole(cap), whole(running)].join(" ");

/**
 * `settings()` gives the person's settings now (budget.perDay tokens, budget.helpers the cap) or null; `key` names
 * whose day it is. Gives:
 *   fits(amount)   "within" when the budget word answers spend for that amount, else "over" (for the model word)
 *   refusal()      the budget word's last refusal, as it said it, or null
 *   left           what is left of the day (a getter, as callModel has always read it); setting it records a spend
 *   start()        the word's answer to one more helper: "start" counts it; anything else is the refusal's text
 *   finish()       one helper ended
 *   state()        { day, limit, spent, cap, running }
 */
export function storedBudget({ kernels, store, key = "person", settings = () => null, now = () => Date.now() }) {
  const repository = `agent-budget/${String(key).replace(/[^a-z0-9-]/gi, "-").slice(0, 80)}`;
  const counts = RUNNING.get(store) ?? new Map();
  RUNNING.set(store, counts);
  let record = null; // { day, spent }, read once and kept in step with the store
  let last = null;
  let writing = Promise.resolve();
  const limits = async () => { const s = (typeof settings === "function" ? await settings() : settings) ?? {}; return { limit: whole(s.budget?.perDay ?? 0), cap: whole(s.budget?.helpers ?? HELPERS_AT_ONCE) }; };
  let known = { limit: 0, cap: HELPERS_AT_ONCE };

  async function load() {
    if (!record) {
      let stored = null;
      try { const label = await store.getTag(repository, "day"); stored = label ? JSON.parse(dec.decode(await store.getBlob(label))) : null; } catch { stored = null; }
      record = stored?.schema === BUDGET_SCHEMA && Number.isSafeInteger(stored.day) ? { day: stored.day, spent: whole(stored.spent) } : { day: dayOf(now()), spent: 0 };
    }
    // A new day starts with nothing spent.
    if (record.day !== dayOf(now())) record = { day: dayOf(now()), spent: 0 };
    known = await limits();
    return record;
  }
  const save = () => (writing = writing.then(async () => {
    const { label } = await store.putBlob(enc.encode(canonical({ schema: BUDGET_SCHEMA, day: record.day, spent: record.spent })));
    await store.setTag(repository, "day", label);
  }).catch(() => {}));
  const running = () => counts.get(repository) ?? 0;
  const ask = async (event, amount = 0) => {
    const r = await load();
    const answer = String(await kernels.budget.decide(budgetLine({ event, limit: known.limit, spent: r.spent, amount, cap: known.cap, running: running() })));
    if (answer !== event) last = answer;
    return answer;
  };

  return Object.freeze({
    fits: async (amount) => ((await ask("spend", amount)) === "spend" ? "within" : "over"),
    refusal: () => last,
    get left() { return record ? Math.max(0, known.limit - record.spent) : Infinity; },
    set left(value) {
      // What a call used, as the session has always told it: left -= tokens.
      if (!record || !Number.isFinite(value)) return;
      record.spent = whole(known.limit - value);
      save();
    },
    async start() { const answer = await ask("start"); if (answer === "start") counts.set(repository, running() + 1); return answer; },
    async finish() { const answer = await ask("finish"); if (answer === "finish") counts.set(repository, running() - 1); return answer; },
    async state() { const r = await load(); return { day: r.day, limit: known.limit, spent: r.spent, cap: known.cap, running: running() }; },
    settled: () => writing,
  });
}
