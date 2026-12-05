// A model call and the transcript it adds to (docs/CURSOR-PARITY.md 6.3, 6.4, 1.3, 1.5, 1.12; HK-25).
//
// The call is made only when the agent kernel's model word answers call: the model granted for this holospace, the
// pack built by agent-context.mjs (every item admitted), its class within the provider's, within the budget. The
// request's bytes go to the store first, so the prompt is named by its κ before anything is sent; the vault sends it
// (egress and secret words); the reply's events are read as they stream and kept. Each turn is an object naming the
// previous turn's κ, so a transcript is a chain anyone holding its head can read back and check.
import { ask } from "./agent-kernel.mjs";
import { canonical } from "./agent-context.mjs";
import { prefixOf } from "./agent-prefix.mjs";
import { requestBytes } from "./agent-providers.mjs";

export const TURN_SCHEMA = "holospace/agent-turn/1";
const enc = new TextEncoder();
const dec = new TextDecoder();
const refuse = (code, message, extra = {}) => { throw Object.assign(new Error(message), { code, ...extra }); };

/**
 * `grant` is the person's grant for this model in this holospace: { model, secret, providerClass: "standard" |
 * "noretention" }, or null. `budget` is { left } in tokens. `pack` is buildPack's result. Calls `onEvent` for each event
 * as it streams; gives { events, prompt, reply, usage, path, prefix }: `prefix` is the κ of the request's stable
 * prefix, `usage.cached` what the provider read of it from its cache.
 */
export async function callModel({ kernels, vault, store, provider, grant, pack, system = "", messages, tools = [], budget = { left: Infinity }, maxTokens = 16000, onEvent = () => {} }) {
  const answer = await ask(kernels, "model", {
    grant: grant && grant.model ? "granted" : "none",
    pack: pack && Array.isArray(pack.pack?.items) ? "admitted" : "refused",
    privacy: pack?.pack?.privacy ?? "?",
    provider: grant?.providerClass ?? "?",
    // A model in the tab (agent-local-chat.mjs) runs only from weights held to their pinned label (openPinned).
    weights: provider?.inTab ? "pinned" : "remote",
    budget: budget.left >= maxTokens ? "within" : "over",
  });
  // The refusal says what to do next. With no model granted the word's answer alone ("invalid") told a person on
  // their first message nothing: it is said in plain words first, and the word's answer after it.
  if (answer !== "call") {
    const why = !(grant && grant.model) ? "No model is granted yet, so nothing was sent. Open Customize and grant the model that runs in this tab (no key, fetched once), or seal a key for a provider and grant one of its models; then send this again"
      : budget.left < maxTokens ? "Today's token budget is used up, so nothing was sent. Raise Tokens a day in Customize, or wait until tomorrow"
      : null;
    refuse("agent.model", why ? `${why} (the model word answered ${answer}).` : `the model word answered ${answer}`, { answer });
  }
  // The system text and the pack go as two parts, the stable one first, and the stable prefix (tools, instructions,
  // rules) is named by its κ, so a provider's prefix cache holds it across packs (agent-prefix.mjs). The model in the
  // tab has no such cache and reads one text.
  const parts = [system, pack.text].filter(Boolean);
  const prefix = prefixOf({ provider: provider.name, model: grant.model, system, tools });
  const request = provider.request({ model: grant.model, system: provider.inTab ? parts.join("\n\n") : parts, messages, tools, maxTokens, prefix });
  const body = requestBytes(request);
  const prompt = (await store.putBlob(body)).label;
  // In the tab: nothing is sent; the prompt kept by its label above is run here, and its events kept as a provider's.
  if (provider.inTab) {
    const events = [];
    const usage = { input: 0, output: 0, held: 0 };
    for await (const event of provider.run(request)) {
      if (event.type === "usage") { usage.input += event.input; usage.output += event.output; usage.held = Math.max(usage.held, event.input ?? 0); }
      events.push(event);
      onEvent(event);
    }
    const reply = (await store.putBlob(enc.encode(canonical(events)))).label;
    return { events, prompt, reply, usage, path: "tab" };
  }
  const sent = performance.now();
  const { response, path } = await vault.send(grant.secret, request.url, { method: "POST", headers: request.headers, body }, { principal: "worker", pack: pack.pack.privacy });
  if (!response.ok) refuse("provider.status", `the provider answered ${response.status}`, { status: response.status, text: await response.text().catch(() => "") });
  const events = [];
  // `held`: every token the request put in the window, those read from the provider's cache included (the ring).
  // `cached`: tokens the provider read from its prefix cache; `firstMs`: from send to the first text or tool call.
  const usage = { input: 0, output: 0, held: 0, cached: 0, firstMs: null };
  for await (const event of provider.events(response.body)) {
    if (event.type === "usage") { usage.input += event.input; usage.output += event.output; usage.held = Math.max(usage.held, event.held ?? event.input ?? 0); usage.cached = Math.max(usage.cached, event.cached ?? 0); }
    else if (usage.firstMs === null && (event.type === "text" || event.type === "tool")) usage.firstMs = performance.now() - sent;
    events.push(event);
    onEvent(event);
  }
  const reply = (await store.putBlob(enc.encode(canonical(events)))).label;
  return { events, prompt, reply, usage, path, prefix };
}

/**
 * A transcript kept in `store` as a chain of turns, its head under the tag agent/<session> head. `append(turn)` adds
 * { prompt, reply, pack, tools, note } after the head and moves it, refusing if another writer moved it first.
 * `read()` walks the chain from the head, each turn re-read by its κ (the store re-hashes), oldest first.
 */
export function transcript(store, session) {
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(session ?? "")) refuse("agent.session", `${JSON.stringify(session)} is not a session name`);
  const repository = `agent/${session}`;
  // The store's compare-and-set reads and then writes, so two appends in one tab could both pass it: appends to one
  // session's transcript in this tab are taken one after another, and the tag's expect still refuses another tab's.
  const queues = QUEUES.get(store) ?? new Map();
  QUEUES.set(store, queues);
  const serial = (work) => { const next = (queues.get(session) ?? Promise.resolve()).then(work, work); queues.set(session, next.catch(() => {})); return next; };
  return Object.freeze({
    head: () => store.getTag(repository, "head"),
    append: (turn) => serial(() => appendNow(turn)),
    read,
  });
  async function appendNow(turn) {
      const prev = await store.getTag(repository, "head");
      const record = { schema: TURN_SCHEMA, session, prev, at: turn.at ?? null, pack: turn.pack ?? null, prompt: turn.prompt ?? null, reply: turn.reply ?? null, tools: turn.tools ?? [], note: turn.note ?? "" };
      const { label } = await store.putBlob(enc.encode(canonical(record)));
      await store.setTag(repository, "head", label, { expect: prev });
      return label;
  }
  async function read() {
      const turns = [];
      let at = await store.getTag(repository, "head");
      while (at) {
        const bytes = await store.getBlob(at) ?? refuse("store.missing", `${at} is not in the store`);
        const turn = JSON.parse(dec.decode(bytes));
        if (turn.schema !== TURN_SCHEMA || turn.session !== session) refuse("agent.transcript", `${at} is not a turn of ${session}`);
        turns.push({ label: at, ...turn });
        at = turn.prev;
      }
      return turns.reverse();
  }
}
const QUEUES = new WeakMap();
