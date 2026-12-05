// A session end to end with a recorded provider (scripted replies, no network): chat, inline edit, Tab with the memo,
// and the tool loop fixing a Prism model until check passes, then promoted only on the person's yes.
import assert from "node:assert/strict";
import test from "node:test";
import { memoryBacking, openStore } from "../store.mjs";
import { createVfs } from "../vfs.mjs";
import { createVault, memoryStorage } from "../agent-vault.mjs";
import { anthropic } from "../agent-providers.mjs";
import { openBranch } from "../agent-branch.mjs";
import { agentTools } from "../agent-tools.mjs";
import { createMemo } from "../agent-memo.mjs";
import { agentSession } from "../agent-session.mjs";
import { kernels } from "./helpers.mjs";

const enc = new TextEncoder();
const dec = new TextDecoder();
const sseOf = (events) => events.map((d) => `event: ${d.type}\ndata: ${JSON.stringify(d)}\n\n`).join("");
const textReply = (text) => sseOf([{ type: "message_start", message: { usage: { input_tokens: 10, output_tokens: 0 } } }, { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } }, { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } }, { type: "content_block_stop", index: 0 }, { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 5 } }]);
const toolReply = (id, name, input) => sseOf([{ type: "message_start", message: { usage: { input_tokens: 10, output_tokens: 0 } } }, { type: "content_block_start", index: 0, content_block: { type: "tool_use", id, name } }, { type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: JSON.stringify(input) } }, { type: "content_block_stop", index: 0 }, { type: "message_delta", delta: { stop_reason: "tool_use" }, usage: { output_tokens: 5 } }]);

async function world(replies, { exec = null, allowed = "write" } = {}) {
  const sent = [];
  const fetch = async (url, init) => { sent.push(JSON.parse(dec.decode(init.body))); const r = replies.shift() ?? textReply("(no more replies)"); return new Response(r, { status: 200 }); };
  const vault = createVault({ kernels, storage: memoryStorage(), fetch });
  await vault.grant({ name: "anthropic", host: "api.anthropic.com", route: "/v1/", header: "x-api-key", value: "sk-test" });
  const live = createVfs();
  live.fs.mkdir("/workspace/app/src", { recursive: true });
  live.fs.writeFile("/workspace/app/src/Game.lex.tex", "rule: a move is legal when the square is empty\n");
  live.fs.writeFile("/workspace/app/src/Notes.lex.tex", "line 1\nline 2\nline 3\n");
  live.fs.writeFile("/workspace/app/notes.md", "line 1\nline 2\nline 3\n");
  // The person's manifest: a Prism project, where an agent writes LexLean modules and nothing else (HK-71).
  live.fs.writeFile("/workspace/app/prism.toml", "[app]\nname = \"game\"\n");
  const store = openStore(memoryBacking(new Map()), kernels);
  const branch = await openBranch({ kernels, store, live, session: "s1" });
  const tools = agentTools({ kernels, branch, store, exec });
  const memo = createMemo({ kernels });
  const model = { provider: anthropic, grant: { model: "claude-opus-5-5", secret: "anthropic", providerClass: "standard" } };
  const s = agentSession({ kernels, vault, store, live, branch, tools, memo, model, session: "s1", settings: { allowed } });
  return { s, sent, live, branch, tools, store };
}

test("chat answers about the named files, and the turn is kept by its κ", async () => {
  const { s, sent } = await world([textReply("Moves are legal on empty squares.")]);
  const out = await s.chat("When is a move legal?", { files: ["app/src/Game.lex.tex", ".env"] });
  assert.equal(out.answer, "Moves are legal on empty squares.");
  assert.ok(sent[0].system.at(-1).text.includes("square is empty"), "the pack is the last system block");
  assert.ok(sent[0].system.every((b) => b.cache_control?.type === "ephemeral"), "each system block is a cache breakpoint");
  assert.deepEqual(out.refused.map((r) => r.name), [".env"]);
  assert.equal((await s.transcript.read()).at(-1).label, out.turn);
});

test("inline edit rewrites the selected lines on the branch only, as one checkpoint the person can undo", async () => {
  const { s, live, branch } = await world([textReply("line TWO"), textReply("line TWO")]);
  const out = await s.edit("app/src/Notes.lex.tex", { from: 1, to: 2, instruction: "shout it" });
  assert.equal(dec.decode(branch.vfs.fs.readFile("/workspace/app/src/Notes.lex.tex")), "line 1\nline TWO\nline 3\n");
  assert.equal(dec.decode(live.fs.readFile("/workspace/app/src/Notes.lex.tex")), "line 1\nline 2\nline 3\n");
  // The same edit of a file that is not a LexLean module is refused, and the branch keeps the file as it was (HK-71).
  await assert.rejects(s.edit("app/notes.md", { from: 1, to: 2, instruction: "shout it" }), (e) => e.code === "agent.source");
  assert.equal(dec.decode(branch.vfs.fs.readFile("/workspace/app/notes.md")), "line 1\nline 2\nline 3\n");
  assert.deepEqual(branch.diff().map((c) => c.path), ["app/src/Notes.lex.tex"]);
  await branch.restore(out.before.n);
  assert.equal(dec.decode(branch.vfs.fs.readFile("/workspace/app/src/Notes.lex.tex")), "line 1\nline 2\nline 3\n");
});

test("Tab: the same context is answered from the memo with no request; a cancelled completion is never returned", async () => {
  const { s, sent } = await world([textReply("Empty;"), textReply("other")]);
  const at = { path: "app/src/Game.lex.tex", prefix: "rule: square is ", suffix: "\n" };
  assert.equal(await s.complete(at), "Empty;");
  const t0 = performance.now();
  assert.equal(await s.complete(at), "Empty;");
  const hit = performance.now() - t0;
  assert.equal(sent.length, 1, "the second completion sent nothing");
  assert.ok(hit < 16, `a memo hit took ${hit.toFixed(2)} ms`);
  const controller = new AbortController(); controller.abort();
  await assert.rejects(s.complete({ ...at, prefix: "other ", signal: controller.signal }), (e) => e.code === "agent.cancelled");
});

test("the tool loop: check fails, the agent fixes the model, check passes; the live tree changes only on the person's yes", async () => {
  let checks = 0;
  const exec = async (line) => {
    if (line.startsWith("'check'")) { checks += 1; const ok = checks > 1; return { status: ok ? 0 : 1, out: JSON.stringify({ schema: "prism/report/1", ok, command: "check", diagnostics: ok ? [] : [{ code: "proof.rejected", message: "moveLegalHolds: not proved" }] }) }; }
    return { status: 0, out: "{}" };
  };
  const replies = [
    toolReply("t1", "prism.check", { dir: "app" }),
    toolReply("t2", "write_file", { path: "app/src/Game.lex.tex", content: "rule: a move is legal exactly when the square is empty\n" }),
    toolReply("t3", "prism.check", { dir: "app" }),
    textReply("check passes: 1 theorem proved."),
  ];
  const { s, live, branch, sent } = await world(replies, { exec });
  const out = await s.run("Make app check pass.");
  assert.equal(out.answer, "check passes: 1 theorem proved.");
  assert.deepEqual(out.calls.map((c) => [c.name, c.answer]), [["prism.check", "ok"], ["write_file", "ok"], ["prism.check", "ok"]]);
  assert.equal(out.calls[2].result.report.ok, true);
  assert.ok(JSON.stringify(sent[1].messages).includes("moveLegalHolds: not proved"), "the diagnostics went back to the model");
  assert.equal(dec.decode(live.fs.readFile("/workspace/app/src/Game.lex.tex")), "rule: a move is legal when the square is empty\n");
  assert.equal((await branch.promote()).answer, "ask");
  assert.equal((await branch.promote({ accept: true })).answer, "apply");
  assert.equal(dec.decode(live.fs.readFile("/workspace/app/src/Game.lex.tex")), "rule: a move is legal exactly when the square is empty\n");
  assert.equal((await s.transcript.read()).length, 4);
});

test("a session that read untrusted content asks the person before any network tool, and a no is a refusal", async () => {
  const replies = [toolReply("t1", "prism.share", { dir: "app" }), textReply("ok")];
  const { s, tools } = await world(replies, { allowed: "network" });
  tools.session.tainted = true;
  const out = await s.run("Publish it.");
  assert.deepEqual(out.calls.map((c) => c.answer), ["ask"]);
});

test("a read-only session cannot write, whatever the model asks", async () => {
  const replies = [toolReply("t1", "write_file", { path: "app/x", content: "y" }), textReply("done")];
  const { s, branch } = await world(replies, { allowed: "read" });
  const out = await s.run("Write x.");
  assert.equal(out.calls[0].answer, "effectBeyondGrant");
  assert.equal(branch.vfs.fs.exists("/workspace/app/x"), false);
});

test("Prism IDE reaches the agent only over holospace-ide/1, only from a walled frame, and never a secret", async () => {
  const { answer } = await import("../ide-bridge.mjs");
  const { s } = await world([textReply("It is legal on empty squares.")]);
  const out = await answer({ kernels, walled: true, space: {}, build: {}, ai: s }, "ai.chat", [{ question: "When?", files: ["app/src/Game.lex.tex"] }]);
  assert.equal(out.answer, "It is legal on empty squares.");
  await assert.rejects(answer({ kernels, walled: false, space: {}, build: {}, ai: s }, "ai.chat", [{ question: "x" }]), (e) => e.code === "ide.refused");
  for (const call of ["ai.reveal", "ai.grant", "vault.send", "secret.reveal"]) await assert.rejects(answer({ kernels, walled: true, space: {}, build: {}, ai: s }, call, []), (e) => e.code === "ide.refused", call);
  assert.equal((await answer({ kernels, walled: true, space: {}, build: {}, ai: s }, "ai.promote", [{}])).answer, "ask", "without the person's accept, the person is asked");
  assert.equal((await answer({ kernels, walled: true, space: {}, build: {}, ai: s }, "ai.promote", [{ accept: true }])).answer, "apply");
});

test("a turn runs at most maxCalls tool calls; the rest are refused as capped and the model is told", async () => {
  const many = sseOf([{ type: "message_start", message: { usage: { input_tokens: 10, output_tokens: 0 } } },
    ...Array.from({ length: 5 }, (_, i) => [{ type: "content_block_start", index: i, content_block: { type: "tool_use", id: `r${i}`, name: "read_file" } }, { type: "content_block_delta", index: i, delta: { type: "input_json_delta", partial_json: JSON.stringify({ path: "app/notes.md" }) } }, { type: "content_block_stop", index: i }]).flat(),
    { type: "message_delta", delta: { stop_reason: "tool_use" }, usage: { output_tokens: 5 } }]);
  const { s, sent } = await world([many, textReply("Read it.")]);
  const out = await s.run("Read the notes.", { maxCalls: 3 });
  assert.deepEqual(out.calls.map((c) => c.answer), ["ok", "ok", "ok", "capped", "capped"]);
  assert.ok(JSON.stringify(sent[1].messages.at(-1)).includes("at most 3 tool calls a turn"));
});

test("a local holospace's Tab runs on the pinned local model, with nothing sent; unpinned weights are refused", async () => {
  const { s: _s, sent } = await world([]);
  const { createVault, memoryStorage } = await import("../agent-vault.mjs");
  const live = createVfs(); live.fs.mkdir("/workspace", { recursive: true }); live.fs.writeFile("/workspace/a.js", "const x = 1;\n");
  const store = openStore(memoryBacking(new Map()), kernels);
  const branch = await openBranch({ kernels, store, live, session: "loc" });
  let asked = 0;
  const engine = { complete: async ({ prefix }) => { asked += 1; return { text: prefix.endsWith("= ") ? "42;" : "" }; } };
  const make = (pinned) => agentSession({ kernels, vault: createVault({ kernels, storage: memoryStorage(), fetch: async () => { throw new Error("nothing is sent"); } }), store, live, branch, tools: agentTools({ kernels, branch, store }), memo: createMemo({ kernels }), session: "loc",
    model: { grant: { model: "local" }, local: { label: "blake3:" + "8d".repeat(32), pinned, engine } }, settings: { privacy: "local" } });
  assert.equal(await make(true).complete({ path: "a.js", prefix: "const answer = ", suffix: "\n" }), "42;");
  assert.equal(asked, 1);
  await assert.rejects(make(false).complete({ path: "a.js", prefix: "const other = ", suffix: "\n" }), (e) => e.answer === "refuse");
  assert.equal(asked, 1, "unpinned weights never ran");
  assert.equal(sent.length, 0);
});

// A session that began with no model granted (a project opened before the person granted one): Auto takes the first
// model granted since, read when the message is sent. Before, the grant was not seen until the project opened again.
test("a model granted after the session began is the one Auto calls", async () => {
  const sent = [];
  const fetch = async (url, init) => { sent.push(JSON.parse(dec.decode(init.body))); return new Response(textReply("Granted and answering."), { status: 200 }); };
  const vault = createVault({ kernels, storage: memoryStorage(), fetch });
  await vault.grant({ name: "anthropic", host: "api.anthropic.com", route: "/v1/", header: "x-api-key", value: "sk-test" });
  const live = createVfs();
  live.fs.mkdir("/workspace/app", { recursive: true });
  const store = openStore(memoryBacking(new Map()), kernels);
  const branch = await openBranch({ kernels, store, live, session: "s9" });
  const granted = [];
  const s = agentSession({ kernels, vault, store, live, branch, tools: agentTools({ kernels, branch, store }), memo: createMemo({ kernels }), model: { provider: null, grant: null }, session: "s9", settings: { allowed: "read", budget: { left: 1e9 }, modelsNow: async () => granted } });
  await assert.rejects(s.chat("Hello?"), (e) => e.code === "agent.model" && /No model is granted yet/.test(e.message));
  granted.push({ model: "claude-opus-5-5", provider: "anthropic", secret: "anthropic", providerClass: "standard" });
  const out = await s.chat("Hello?");
  assert.equal(out.answer, "Granted and answering.");
  assert.equal(sent.length, 1);
  assert.equal(sent[0].model, "claude-opus-5-5");
});
