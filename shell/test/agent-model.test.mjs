// Keys, providers and model calls against the built agent kernel, with a recorded provider: no network, no key of
// anyone's. Each test names the defect that would make it fail.
import assert from "node:assert/strict";
import test from "node:test";
import { memoryBacking, openStore } from "../store.mjs";
import { createVfs } from "../vfs.mjs";
import { createVault, memoryStorage } from "../agent-vault.mjs";
import { anthropic, gemini, openaiCompatible, sse } from "../agent-providers.mjs";
import { callModel, transcript } from "../agent-model.mjs";
import { buildPack } from "../agent-context.mjs";
import { kernels } from "./helpers.mjs";

const enc = new TextEncoder();
const dec = new TextDecoder();
const KEY = "sk-test-0123456789-not-a-real-key";

const streamOf = (text) => new ReadableStream({ start(c) { for (let i = 0; i < text.length; i += 7) c.enqueue(enc.encode(text.slice(i, i + 7))); c.close(); } });
const sseOf = (events) => events.map(([event, data]) => `${event ? `event: ${event}\n` : ""}data: ${JSON.stringify(data)}\n\n`).join("");

/** A recorded provider: answers every request with `body`, and keeps what it was sent. */
function recorded(body) {
  const seen = [];
  const fetch = async (url, init) => { seen.push({ url, headers: Object.fromEntries(new Headers(init.headers)), body: init.body ? dec.decode(init.body) : "" }); return new Response(streamOf(body), { status: 200, headers: { "content-type": "text/event-stream" } }); };
  return { fetch, seen };
}

const ANTHROPIC_REPLY = sseOf([
  ["message_start", { type: "message_start", message: { usage: { input_tokens: 12, output_tokens: 1 } } }],
  ["content_block_start", { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } }],
  ["content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "The answer " } }],
  ["content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "is 42." } }],
  ["content_block_stop", { type: "content_block_stop", index: 0 }],
  ["content_block_start", { type: "content_block_start", index: 1, content_block: { type: "tool_use", id: "tu_1", name: "prism.check" } }],
  ["content_block_delta", { type: "content_block_delta", index: 1, delta: { type: "input_json_delta", partial_json: "{\"dir\":" } }],
  ["content_block_delta", { type: "content_block_delta", index: 1, delta: { type: "input_json_delta", partial_json: "\"app\"}" } }],
  ["content_block_stop", { type: "content_block_stop", index: 1 }],
  ["message_delta", { type: "message_delta", delta: { stop_reason: "tool_use" }, usage: { output_tokens: 9 } }],
  ["message_stop", { type: "message_stop" }],
]);

async function setup({ cors = true, relays = {} } = {}) {
  const provider = recorded(ANTHROPIC_REPLY);
  const vault = createVault({ kernels, storage: memoryStorage(), fetch: provider.fetch, relays });
  await vault.grant({ name: "anthropic", host: "api.anthropic.com", route: "/v1/", header: "x-api-key", value: KEY, cors });
  return { vault, provider };
}

test("the vault attaches a key only to its granted host, only for the secret worker, and never hands it out", async () => {
  const { vault, provider } = await setup();
  const { path } = await vault.send("anthropic", "https://api.anthropic.com/v1/messages", { method: "POST", body: enc.encode("{}") });
  assert.equal(path, "direct");
  assert.equal(provider.seen[0].headers["x-api-key"], KEY);
  for (const url of ["https://evil.example/v1/messages", "https://api.anthropic.com/admin", "http://api.anthropic.com/v1/messages"]) {
    await assert.rejects(vault.send("anthropic", url, {}), (e) => e.code === "vault.egress" || e.code === "vault.refused", url);
  }
  for (const principal of ["page", "ide", "extension", "view", "model", "tool", "mcp", "someone"]) {
    await assert.rejects(vault.send("anthropic", "https://api.anthropic.com/v1/messages", {}, { principal }), (e) => e.code === "vault.refused", principal);
    await assert.rejects(vault.reveal("anthropic", { principal, consent: true }), (e) => e.code === "vault.refused", principal);
  }
  await assert.rejects(vault.reveal("anthropic", { principal: "person", consent: false }), (e) => e.code === "vault.refused");
  assert.equal(await vault.reveal("anthropic", { principal: "person", consent: true }), KEY);
  await assert.rejects(vault.send("anthropic", "https://api.anthropic.com/v1/messages", { headers: { "x-api-key": "mine" } }), (e) => e.code === "vault.header");
  assert.equal(provider.seen.length, 1, "nothing was sent but the one allowed request");
  const listed = await vault.list(["anthropic"]);
  assert.ok(!JSON.stringify(listed).includes(KEY));
});

test("the sealed record holds no key in the clear, and its sealing key cannot be exported", async () => {
  const storage = memoryStorage();
  const vault = createVault({ kernels, storage, fetch: async () => new Response("") });
  await vault.grant({ name: "k", host: "api.anthropic.com", header: "x-api-key", value: KEY });
  const record = storage.map.get("vault/secret/k");
  assert.ok(!dec.decode(record.sealed).includes(KEY) && !JSON.stringify({ ...record, sealed: [...record.sealed] }).includes(KEY));
  await assert.rejects(crypto.subtle.exportKey("raw", storage.map.get("vault/key")));
});

test("a host that refuses browsers is reached only through a relay the person enabled, and local content never leaves", async () => {
  const off = await setup({ cors: false });
  await assert.rejects(off.vault.send("anthropic", "https://api.anthropic.com/v1/messages", {}), (e) => e.code === "vault.egress");
  const on = await setup({ cors: false, relays: { "api.anthropic.com": "https://relay.example/" } });
  const { path } = await on.vault.send("anthropic", "https://api.anthropic.com/v1/messages", {});
  assert.equal(path, "relay");
  assert.equal(on.provider.seen[0].url, "https://relay.example/api.anthropic.com/v1/messages");
  const plain = await setup();
  await assert.rejects(plain.vault.send("anthropic", "https://api.anthropic.com/v1/messages", {}, { pack: "local" }), (e) => e.code === "vault.egress");
});

test("each adapter reads its provider's stream as the same events", async () => {
  const a = [];
  for await (const e of anthropic.events(streamOf(ANTHROPIC_REPLY))) a.push(e);
  assert.deepEqual(a.filter((e) => e.type !== "usage"), [{ type: "text", text: "The answer " }, { type: "text", text: "is 42." }, { type: "tool", id: "tu_1", name: "prism.check", input: { dir: "app" } }, { type: "stop", reason: "tool_use" }]);
  const openai = openaiCompatible();
  const o = [];
  const oBody = sseOf([[null, { choices: [{ delta: { content: "Hi" } }] }], [null, { choices: [{ delta: { tool_calls: [{ index: 0, id: "c1", function: { name: "prism.check", arguments: "{\"dir\"" } }] } }] }], [null, { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: ":\"app\"}" } }] }, finish_reason: "tool_calls" }] }]]) + "data: [DONE]\n\n";
  for await (const e of openai.events(streamOf(oBody))) o.push(e);
  assert.deepEqual(o, [{ type: "text", text: "Hi" }, { type: "tool", id: "c1", name: "prism.check", input: { dir: "app" } }, { type: "stop", reason: "tool_calls" }]);
  const g = [];
  for await (const e of gemini.events(streamOf(sseOf([[null, { candidates: [{ content: { parts: [{ text: "Hello" }] }, finishReason: "STOP" }] }]])))) g.push(e);
  assert.deepEqual(g, [{ type: "text", text: "Hello" }, { type: "stop", reason: "STOP" }]);
  // A split across chunks and CRLF line ends read the same.
  const crlf = []; for await (const r of sse(streamOf("data: a\r\n\r\ndata: b\n\n"))) crlf.push(r.data);
  assert.deepEqual(crlf, ["a", "b"]);
  // No adapter puts a key in its request.
  for (const p of [anthropic, openai, gemini]) {
    const r = p.request({ model: "m", messages: [{ role: "user", content: "q" }] });
    assert.ok(!Object.keys(r.headers).some((h) => /authorization|api-key/i.test(h)), p.name);
  }
});

test("a model call: the model word first, the prompt in the store before it is sent, the reply kept, the turn chained", async () => {
  const { vault, provider } = await setup();
  const store = openStore(memoryBacking(new Map()), kernels);
  const vfs = createVfs();
  vfs.fs.mkdir("/workspace", { recursive: true });
  vfs.fs.writeFile("/workspace/main.js", "export const answer = 42;\n");
  const pack = await buildPack({ kernels, fs: vfs.fs, items: [{ path: "main.js" }], privacy: "open" });
  const grant = { model: "claude-opus-5-5", secret: "anthropic", providerClass: "standard" };
  const seen = [];
  const out = await callModel({ kernels, vault, store, provider: anthropic, grant, pack, messages: [{ role: "user", content: "What is the answer?" }], onEvent: (e) => seen.push(e.type) });
  assert.equal(out.events.filter((e) => e.type === "text").map((e) => e.text).join(""), "The answer is 42.");
  const { firstMs, ...counts } = out.usage;
  assert.deepEqual(counts, { input: 12, output: 10, held: 12, cached: 0 }); // held: what the request put in the window (the ring)
  assert.ok(firstMs >= 0, "the time to the first text is measured");
  assert.equal(dec.decode(await store.getBlob(out.prompt)), provider.seen[0].body, "the prompt's κ names the bytes sent");
  assert.ok(provider.seen[0].body.includes("export const answer = 42;"));
  const t = transcript(store, "chat-1");
  const one = await t.append({ prompt: out.prompt, reply: out.reply, pack: pack.label });
  const two = await t.append({ note: "second" });
  const turns = await t.read();
  assert.deepEqual(turns.map((x) => x.label), [one, two]);
  assert.equal(turns[1].prev, one);
  // Refusals: no grant, a private pack to a provider that may keep it, local content, over budget. Nothing is sent.
  const before = provider.seen.length;
  await assert.rejects(callModel({ kernels, vault, store, provider: anthropic, grant: null, pack, messages: [] }), (e) => e.code === "agent.model");
  const priv = await buildPack({ kernels, fs: vfs.fs, items: [{ path: "main.js" }], privacy: "private" });
  await assert.rejects(callModel({ kernels, vault, store, provider: anthropic, grant, pack: priv, messages: [] }), (e) => e.answer === "refuse");
  assert.ok(await callModel({ kernels, vault, store, provider: anthropic, grant: { ...grant, providerClass: "noretention" }, pack: priv, messages: [] }));
  const local = await buildPack({ kernels, fs: vfs.fs, items: [{ path: "main.js" }], privacy: "local" });
  await assert.rejects(callModel({ kernels, vault, store, provider: anthropic, grant: { ...grant, providerClass: "noretention" }, pack: local, messages: [] }), (e) => e.answer === "refuse");
  await assert.rejects(callModel({ kernels, vault, store, provider: anthropic, grant, pack, messages: [], budget: { left: 10 } }), (e) => e.answer === "refuse");
  assert.equal(provider.seen.length, before + 1, "only the allowed no-retention call was sent");
});

test("a transcript whose head moved under another writer is refused, not overwritten", async () => {
  const store = openStore(memoryBacking(new Map()), kernels);
  const a = transcript(store, "s"), b = transcript(store, "s");
  await a.append({ note: "one" });
  const [x, y] = await Promise.allSettled([a.append({ note: "two" }), b.append({ note: "three" })]);
  assert.ok(x.status === "fulfilled" && y.status === "fulfilled");
  assert.deepEqual((await a.read()).map((t) => t.note), ["one", "two", "three"], "no turn lost");
});

test("one tool loop in every provider's own shape; tool names travel without dots and come back with them", async () => {
  const { openaiMessages, geminiContents, wireName, holoName } = await import("../agent-providers.mjs");
  const loop = [
    { role: "user", content: "Make it check." },
    { role: "assistant", content: [{ type: "text", text: "Checking." }, { type: "tool_use", id: "c1", name: "prism.check", input: { dir: "app" } }] },
    { role: "user", content: [{ type: "tool_result", tool_use_id: "c1", content: "{\"ok\":false}", is_error: false }] },
  ];
  assert.equal(wireName("prism.check"), "prism__check");
  assert.equal(holoName("prism__check"), "prism.check");
  const tools = [{ name: "prism.check", description: "check", schema: { type: "object", properties: {} } }];
  const a = anthropic.request({ model: "m", messages: loop, tools });
  assert.equal(a.body.tools[0].name, "prism__check");
  assert.equal(a.body.messages[1].content[1].name, "prism__check");
  assert.ok(/^[A-Za-z0-9_-]+$/.test(a.body.tools[0].name));
  assert.deepEqual(openaiMessages("sys", loop), [
    { role: "system", content: "sys" },
    { role: "user", content: "Make it check." },
    { role: "assistant", content: "Checking.", tool_calls: [{ id: "c1", type: "function", function: { name: "prism__check", arguments: "{\"dir\":\"app\"}" } }] },
    { role: "tool", tool_call_id: "c1", content: "{\"ok\":false}" },
  ]);
  assert.deepEqual(geminiContents(loop), [
    { role: "user", parts: [{ text: "Make it check." }] },
    { role: "model", parts: [{ text: "Checking." }, { functionCall: { name: "prism__check", args: { dir: "app" } } }] },
    { role: "user", parts: [{ functionResponse: { name: "prism__check", response: { content: "{\"ok\":false}", error: false } } }] },
  ]);
  assert.equal(gemini.request({ model: "m", messages: loop, tools }).body.tools[0].functionDeclarations[0].name, "prism__check");
  const ev = []; for await (const e of anthropic.events(streamOf(sseOf([["content_block_start", { type: "content_block_start", index: 0, content_block: { type: "tool_use", id: "x", name: "prism__check" } }], ["content_block_stop", { type: "content_block_stop", index: 0 }]])))) ev.push(e);
  assert.equal(ev[0].name, "prism.check");
});
