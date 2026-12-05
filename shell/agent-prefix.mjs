// A prompt's stable prefix, named by κ (docs/Q-COMPUTE.md): computed once, reused wherever it recurs.
//
// Q's requests begin with the same long text: the tools, the instructions, the rules. Only the pack and the turns
// change. Two places can keep the work of reading that prefix:
//
// - The provider's prefix cache. The prefix's κ is the name of that text; the adapters send it as stable parts first
//   (agent-providers.mjs), with Anthropic's cache breakpoints or OpenAI's prompt_cache_key, and read back how many
//   tokens came from the cache (usage.cached).
// - The engine in this tab. A local model's KV state after reading a prefix (its "slot", wllama 4.0.0's
//   saveSlotState) is kept in the store under its own BLAKE3 label, and indexed by the κ of what it was computed from:
//   the engine's WebAssembly, the model's weights and the prefix's bytes. A later request with that prefix, in this
//   tab or after a reload, restores the state instead of reading the prefix again. The memo word (HK-37) decides each
//   reuse, as it does for every kept result, and the store re-hashes the state when it is read: a state that is not
//   its label is refused, never restored.
import { kappaOf } from "./agent-context.mjs";
import { labelOf } from "./store.mjs";

export const PREFIX_SCHEMA = "holospace/prompt-prefix/1";
/** Where the index from a prefix's κ to its kept KV state lives in the store. */
export const KV_REPOSITORY = "agent/kv";
const enc = new TextEncoder();
const refuse = (code, message) => { throw Object.assign(new Error(message), { code }); };

/** The κ of a request's stable prefix: the provider, the model, the instructions and rules, the tools in order. */
export function prefixOf({ provider, model, system = "", tools = [] }) {
  return kappaOf({ schema: PREFIX_SCHEMA, provider: String(provider ?? ""), model: String(model ?? ""), system: String(system ?? ""), tools: tools.map((t) => ({ name: t.name, description: t.description ?? "", schema: t.schema ?? {} })) });
}

/**
 * KV states of a local engine, kept by κ. `engine` and `model` are the labels of the engine's WebAssembly and of the
 * weights (a state is only good for the build and the model that made it). The engine gives three operations:
 * `prime(text)` reads text into its slot, `save()` gives the slot's state as bytes, `restore(bytes)` puts it back.
 * `memo` is createMemo's (agent-memo.mjs). `ready(text)` makes the slot hold `text` read: "held" (it already did),
 * "restored" (from a kept state) or "primed" (read now, and its state kept). `stats` counts each.
 */
export function prefixStates({ store, memo, engine, model, prime, save, restore }) {
  if (!/^blake3:[0-9a-f]{64}$/.test(engine ?? "") || !/^blake3:[0-9a-f]{64}$/.test(model ?? "")) refuse("prefix.engine", "a KV state is kept for a pinned engine and pinned weights");
  const stats = { held: 0, restored: 0, primed: 0, refused: 0 };
  let holding = null;

  async function ready(text) {
    const inputs = { engine, model, prefix: labelOf(enc.encode(String(text))) };
    if (holding === inputs.prefix) { stats.held += 1; return "held"; }
    const key = memo.keyOf("pure", inputs);
    // A state kept by an earlier page of this person's own store is this tab's own result: it is offered to the memo
    // word as such, and the word decides.
    if ((await memo.get("pure", inputs)) === undefined) {
      const kept = await store.getTag(KV_REPOSITORY, key.slice(7));
      if (kept) memo.put("pure", inputs, kept, { source: "own" });
    }
    const label = await memo.get("pure", inputs);
    if (label !== undefined) {
      let state = null;
      try { state = await store.getBlob(label); } catch { state = null; }
      if (state) {
        await restore(state);
        holding = inputs.prefix; stats.restored += 1;
        return "restored";
      }
      stats.refused += 1;
    }
    await prime(String(text));
    const state = await save();
    const { label: saved } = await store.putBlob(state instanceof Uint8Array ? state : new Uint8Array(state));
    await store.setTag(KV_REPOSITORY, key.slice(7), saved);
    memo.put("pure", inputs, saved, { source: "own" });
    holding = inputs.prefix; stats.primed += 1;
    return "primed";
  }

  return Object.freeze({ ready, stats, forget: () => { holding = null; } });
}
