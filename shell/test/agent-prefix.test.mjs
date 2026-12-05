// A prompt's stable prefix by κ (docs/Q-COMPUTE.md): the providers are sent it first and in parts they can cache,
// and a local engine's KV state for it is kept by κ, reused only as the memo word allows and only when the store's
// bytes are still their label. Against the built agent kernel, a recorded provider and a stand-in engine: no network.
// Each test names the defect that would make it fail.
import assert from "node:assert/strict";
import test from "node:test";
import { memoryBacking, openStore, labelOf } from "../store.mjs";
import { createVfs } from "../vfs.mjs";
import { createVault, memoryStorage } from "../agent-vault.mjs";
import { anthropic, featherless, openaiCompatible, systemParts } from "../agent-providers.mjs";
import { callModel } from "../agent-model.mjs";
import { buildPack } from "../agent-context.mjs";
import { createMemo } from "../agent-memo.mjs";
import { KV_REPOSITORY, prefixOf, prefixStates } from "../agent-prefix.mjs";
import { kernels } from "./helpers.mjs";

const enc = new TextEncoder();
const dec = new TextDecoder();
const streamOf = (text) => new ReadableStream({ start(c) { c.enqueue(enc.encode(text)); c.close(); } });
const sseOf = (records) => records.map((data) => `data: ${JSON.stringify(data)}\n\n`).join("");
const TOOLS = [{ name: "prism.check", description: "Check the model.", schema: { type: "object" } }];
const RULES = "You are Q. You edit LexLean only.\n".repeat(40);

async function packOf(text) {
  const vfs = createVfs();
  vfs.fs.mkdir("/workspace", { recursive: true });
  vfs.fs.writeFile("/workspace/main.js", text);
  return buildPack({ kernels, fs: vfs.fs, items: [{ path: "main.js" }], privacy: "open" });
}

async function openaiWorld(cached) {
  const seen = [];
  const fetch = async (url, init) => {
    seen.push(JSON.parse(dec.decode(init.body)));
    return new Response(streamOf(sseOf([{ choices: [{ delta: { content: "ok" } }] }, { choices: [{ delta: {}, finish_reason: "stop" }] }, { choices: [], usage: { prompt_tokens: 1500, completion_tokens: 1, prompt_tokens_details: { cached_tokens: cached } } }]) + "data: [DONE]\n\n"), { status: 200 });
  };
  const vault = createVault({ kernels, storage: memoryStorage(), fetch });
  await vault.grant({ name: "openai", host: "api.openai.com", route: "/v1/", header: "authorization", prefix: "Bearer ", value: "sk-test-not-a-real-key", cors: true });
  return { vault, seen };
}

test("the prefix's κ names the tools, instructions and rules, and nothing that changes per request", () => {
  const a = prefixOf({ provider: "anthropic", model: "m", system: RULES, tools: TOOLS });
  assert.match(a, /^blake3:[0-9a-f]{64}$/);
  assert.equal(prefixOf({ provider: "anthropic", model: "m", system: RULES, tools: TOOLS }), a, "the same prefix, the same κ");
  // Defect: a κ blind to the rules or the tools would name two prefixes one, and a cache would answer for the wrong one.
  assert.notEqual(prefixOf({ provider: "anthropic", model: "m", system: RULES + "x", tools: TOOLS }), a);
  assert.notEqual(prefixOf({ provider: "anthropic", model: "m", system: RULES, tools: [] }), a);
  assert.notEqual(prefixOf({ provider: "anthropic", model: "n", system: RULES, tools: TOOLS }), a);
  assert.deepEqual(systemParts(["a", "", "b"]), ["a", "b"]);
  assert.deepEqual(systemParts("a"), ["a"]);
});

test("Anthropic is sent the rules and the pack as two cached blocks, so a new pack still reads the rules from the cache", async () => {
  const one = anthropic.request({ model: "m", system: [RULES, "pack one"], messages: [{ role: "user", content: "q" }], tools: TOOLS });
  const two = anthropic.request({ model: "m", system: [RULES, "pack two"], messages: [{ role: "user", content: "q" }], tools: TOOLS });
  assert.equal(one.body.system.length, 2);
  // Defect: rules and pack in one block (as before) make the block's bytes, and its cache entry, change with every pack.
  assert.deepEqual(one.body.system[0], two.body.system[0], "the rules' block is the same bytes for both packs");
  const breakpoints = JSON.stringify(one.body).split("cache_control").length - 1;
  assert.equal(breakpoints, 4, "tools, rules, pack and the newest turn: Anthropic's four breakpoints, no more");
  const bare = anthropic.request({ model: "m", system: "", messages: [{ role: "user", content: "q" }] });
  assert.equal(bare.body.system, undefined, "no system text, no system block");
});

test("OpenAI is sent the prefix's κ as its cache key and its cached tokens are read back; a provider not known to take it is not sent it", async () => {
  const { vault, seen } = await openaiWorld(1408);
  const store = openStore(memoryBacking(new Map()), kernels);
  const grant = { model: "gpt-5.6", secret: "openai", providerClass: "standard" };
  const out = await callModel({ kernels, vault, store, provider: openaiCompatible(), grant, pack: await packOf("export const a = 1;\n"), system: RULES, tools: TOOLS, messages: [{ role: "user", content: "q" }] });
  assert.equal(out.prefix, prefixOf({ provider: "openai-compatible", model: "gpt-5.6", system: RULES, tools: TOOLS }));
  assert.equal(seen[0].prompt_cache_key, out.prefix.slice(7));
  assert.equal(out.usage.cached, 1408, "what the provider read from its cache");
  assert.ok(out.usage.firstMs >= 0, "the time to the first text is measured");
  // The system message starts with the rules, the pack after them: the stable bytes lead.
  assert.ok(seen[0].messages[0].content.startsWith(RULES));
  // Defect: an unknown parameter sent to every OpenAI-compatible host could be refused by one that does not take it.
  const r = featherless.request({ model: "m", system: [RULES, "p"], messages: [{ role: "user", content: "q" }], prefix: out.prefix });
  assert.equal(r.body.prompt_cache_key, undefined);
});

/** A stand-in engine: its slot is the text it read; a state is that text's bytes. Counts what it read. */
function engineStandIn() {
  const e = { slot: "", read: 0 };
  return Object.assign(e, {
    prime: async (text) => { e.slot = text; e.read += text.length; },
    save: async () => enc.encode(e.slot),
    restore: async (bytes) => { e.slot = dec.decode(bytes); },
  });
}
const ENGINE = labelOf(enc.encode("engine.wasm")), MODEL = labelOf(enc.encode("model.gguf"));

test("a local prefix is read once: held in the slot, then restored by κ after a reload, never read again", async () => {
  const backing = memoryBacking(new Map());
  const first = engineStandIn();
  const kv = prefixStates({ store: openStore(backing, kernels), memo: createMemo({ kernels }), engine: ENGINE, model: MODEL, ...first });
  assert.equal(await kv.ready(RULES), "primed");
  assert.equal(await kv.ready(RULES), "held");
  assert.equal(first.read, RULES.length);
  // A reload: a new engine, a new memo, the same store.
  const second = engineStandIn();
  const again = prefixStates({ store: openStore(backing, kernels), memo: createMemo({ kernels }), engine: ENGINE, model: MODEL, ...second });
  assert.equal(await again.ready(RULES), "restored");
  assert.equal(second.slot, RULES);
  assert.equal(second.read, 0, "the prefix was not read again");
  // Defect: a state kept for one model or engine build restored into another would be another model's numbers.
  const other = engineStandIn();
  const otherModel = prefixStates({ store: openStore(backing, kernels), memo: createMemo({ kernels }), engine: ENGINE, model: labelOf(enc.encode("other.gguf")), ...other });
  assert.equal(await otherModel.ready(RULES), "primed");
  assert.throws(() => prefixStates({ store: openStore(backing, kernels), memo: createMemo({ kernels }), engine: "wllama", model: MODEL, ...other }), (e) => e.code === "prefix.engine");
});

test("a kept state whose bytes are not its label is refused by the store and never restored: the prefix is read again", async () => {
  const map = new Map();
  const backing = memoryBacking(map);
  const kv = prefixStates({ store: openStore(backing, kernels), memo: createMemo({ kernels }), engine: ENGINE, model: MODEL, ...engineStandIn() });
  await kv.ready(RULES);
  // Defect: restoring whatever the index points at, unchecked, would run a forged state in the engine.
  const path = [...map.keys()].find((k) => k.startsWith("blobs/") && dec.decode(map.get(k)) === RULES);
  map.set(path, enc.encode("forged state"));
  const fresh = engineStandIn();
  const after = prefixStates({ store: openStore(backing, kernels), memo: createMemo({ kernels }), engine: ENGINE, model: MODEL, ...fresh });
  assert.equal(await after.ready(RULES), "primed");
  assert.equal(fresh.slot, RULES, "the slot holds the prefix as read, not the forged bytes");
  assert.equal(after.stats.refused, 1);
});

test("each reuse is the memo word's: an entry from a peer that was not re-derived is not restored", async () => {
  const backing = memoryBacking(new Map());
  const store = openStore(backing, kernels);
  const memo = createMemo({ kernels });
  const inputs = { engine: ENGINE, model: MODEL, prefix: labelOf(enc.encode(RULES)) };
  const { label } = await store.putBlob(enc.encode("a peer's state"));
  // Defect: a KV state offered by a peer used as it is would let anyone put numbers in this engine.
  memo.take(memo.keyOf("pure", inputs), label, { source: "peer", signed: false });
  const e = engineStandIn();
  const kv = prefixStates({ store, memo, engine: ENGINE, model: MODEL, ...e });
  assert.equal(await kv.ready(RULES), "primed");
  assert.equal(e.slot, RULES);
});
