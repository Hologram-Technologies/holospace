// The cold start (docs/HOLO-BUILD-PLAN.md, step 1.4): an agent that knows nothing of LexLean, given one sentence and
// only what the tab hands it, adds a guarantee to a running app and reaches a verified check. What it is handed: the
// pinned Prism skill in its instructions, lexlean-mcp's tools, and a refusal that says what its code means.
// The model's turns are recorded (no network); each is written from what an agent could know at that turn: the first
// from the instructions alone, the second a guess at the syntax, the third from the refusal and the file's own forms.
// The project is the person's (New app): the agent writes LexLean modules and nothing else. Needs test/.toolchain.
import assert from "node:assert/strict";
import test from "node:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { TOOLCHAIN, labelOf, memoryBacking, openHolospace, pinnedReprover } from "../holospace.mjs";
import { inProcessHost } from "../toolchain.mjs";
import { mirrored } from "./toolchain-mirror.mjs";
import { createVfs } from "../vfs.mjs";
import { openBranch, filesOf } from "../agent-branch.mjs";
import { agentTools } from "../agent-tools.mjs";
import { prismExec } from "../agent-prism.mjs";
import { createVault, memoryStorage } from "../agent-vault.mjs";
import { anthropic } from "../agent-providers.mjs";
import { createMemo } from "../agent-memo.mjs";
import { agentSession } from "../agent-session.mjs";
import { kernels } from "./helpers.mjs";

const skip = process.env.PRISM_PARITY === "0" ? "PRISM_PARITY=0" : false;
const enc = new TextEncoder();
const dec = new TextDecoder();
const root = new URL("../", import.meta.url);


const sse = (events) => events.map((d) => `event: ${d.type}\ndata: ${JSON.stringify(d)}\n\n`).join("");
const start = { type: "message_start", message: { usage: { input_tokens: 10, output_tokens: 0 } } };
const reply = (calls, text = "") => sse([start,
  ...(text ? [{ type: "content_block_start", index: 0, content_block: { type: "text", text: "" } }, { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } }, { type: "content_block_stop", index: 0 }] : []),
  ...calls.flatMap(([id, name, input], i) => [{ type: "content_block_start", index: i + 1, content_block: { type: "tool_use", id, name: name.replace(/\./g, "__") } }, { type: "content_block_delta", index: i + 1, delta: { type: "input_json_delta", partial_json: JSON.stringify(input) } }, { type: "content_block_stop", index: i + 1 }]),
  { type: "message_delta", delta: { stop_reason: calls.length ? "tool_use" : "end_turn" }, usage: { output_tokens: 5 } }]);


/** The guarantee asked for, first as an agent that guesses the syntax writes it, then as the file's own forms have it. */
const GUESS = ["lemma{", "  name: answers_twice,", "  claim: ((dispatch (dispatch request)) = request)", "}", "", ""].join("\n");
const THEOREM = ["theorem{", "  name: answers_twice,", "  parameters: [request : Bytes],", "  statement: ((dispatch (dispatch request)) = request),", "  proof: simplify{", "    definitions: [dispatch]", "  },", "  axioms: []", "}", "", ""].join("\n");
const BEFORE = "definition{\n  name: application,";
const MODEL = "app/src/App.lex.tex";

test("1.4: an agent with no LexLean adds a proved guarantee from one sentence, taught by the skill and one refusal", { skip, timeout: 1_800_000 }, async (t) => {
  const disk = await mkdtemp(join(tmpdir(), "agent-cold-"));
  try {
    const kernelFetch = async (url) => new Response(await readFile(fileURLToPath(url)));
    const h = await openHolospace({ base: root, fetchBytes: async (url) => new Uint8Array(await readFile(fileURLToPath(url))), backing: memoryBacking(), locks: null });
    const project = await h.project({ files: { "prism.project": enc.encode(`id = "${"e5".repeat(32)}"\n`) } });
    const shell = project.shell({ toolchain: h.toolchain({ fetchBytes: mirrored, kernelFetch, host: await inProcessHost({ dir: join(disk, ".jobs") }) }) });
    const live = createVfs();
    live.fs.mkdir("/workspace", { recursive: true });
    live.fs.writeFile("/workspace/prism.project", `id = "${"e5".repeat(32)}"\n`);
    const store = h.store;
    const branch = await openBranch({ kernels, store, live, session: "cold" });
    const tools = agentTools({ kernels, branch, store, exec: prismExec({ project, shell, branch }) });
    const read = (p) => dec.decode(branch.vfs.fs.readFile(`/workspace/${p}`));

    // The person's New app: prism-code's own init at the workspace's root, so the project is theirs before any agent.
    const person = { granted: true, live: true, signed: true, bound: true, scope: "all", allowed: "write", consent: new Set() };
    const made = (await tools.call([{ id: "new", name: "prism.init", input: { dir: ".", name: "cold" } }], person))[0];
    assert.equal(made.result.status, 0, made.result.output);
    const starter = read(MODEL);
    assert.ok(starter.includes(BEFORE), "the starter's model, as init writes it");
    const writtenBefore = new Set(filesOf(branch.vfs, "/workspace").keys());

    const turns = [
      () => reply([["c1", "lexlean_check", { project: "." }], ["r1", "read_file", { path: MODEL }]], "I have not written LexLean before. The skill says to state the guarantee first and check after every edit, so I will check the model and read it."),
      () => reply([["w1", "write_file", { path: MODEL, content: read(MODEL).replace(BEFORE, GUESS + BEFORE) }], ["c2", "lexlean_check", { project: "." }]], "I will state the guarantee as a lemma."),
      () => reply([["w2", "write_file", { path: MODEL, content: starter.replace(BEFORE, THEOREM + BEFORE) }], ["c3", "lexlean_check", { project: "." }], ["p1", "prism.check", { dir: "." }]], "LexLean refused that form. The file states a guarantee as theorem{ name, parameters, statement, proof, axioms }, so I will write it that way."),
      () => reply([], "Added and proved: answering twice gives the request back."),
    ];
    const prompts = [];
    const fetch = async (url, init) => { prompts.push(JSON.parse(dec.decode(init.body))); return new Response(turns.shift()(), { status: 200 }); };
    const vault = createVault({ kernels, storage: memoryStorage(), fetch });
    await vault.grant({ name: "anthropic", host: "api.anthropic.com", route: "/v1/", header: "x-api-key", value: "sk-test" });
    const s = agentSession({ kernels, vault, store, live, branch, tools, memo: createMemo({ kernels }), session: "cold", model: { provider: anthropic, grant: { model: "claude-opus-5-5", secret: "anthropic", providerClass: "standard" } }, settings: { allowed: "write" } });

    const began = performance.now();
    const out = await s.run("Prove that answering a request twice gives the request back.", { maxTurns: 8 });
    const seconds = (performance.now() - began) / 1000;
    assert.equal(out.answer, "Added and proved: answering twice gives the request back.");
    const by = Object.fromEntries(out.calls.map((c) => [c.id, c]));
    assert.ok(out.calls.every((c) => c.answer === "ok"), "every call allowed by the tool word");

    // What the tab handed over before the agent did anything: the pinned skill, and lexlean-mcp's tools.
    const first = JSON.stringify(prompts[0]);
    assert.ok(first.includes("State it first"), "the Prism skill is in the agent's instructions");
    assert.ok(prompts[0].tools.some((tool) => tool.name === "lexlean_check") && prompts[0].tools.some((tool) => tool.name === "lexlean_explain"));
    // (What lexlean_check gave, said when it gave no report, so a failure says why rather than reading undefined.)
    assert.equal(by.c1.result?.report?.success, true, `the app the person started already checks: ${JSON.stringify(by.c1.result ?? by.c1).slice(0, 2000)}`);

    // The guess is refused where it is wrong, and the refusal says what its code means, in the one result.
    assert.equal(by.c2.result.status, 1);
    const refusal = by.c2.result.report.diagnostics[0];
    assert.match(refusal.code, /^LL[A-Z][0-9]{4}$/);
    assert.equal(refusal.primary.path, "src/App.lex.tex");
    assert.equal(typeof by.c2.result.explanations[refusal.code], "string");
    const third = JSON.stringify(prompts[2]);
    assert.ok(third.includes(refusal.code) && third.includes("explanations"), "the refusal and its meaning reached the model");

    // The guarantee, proved: LexLean takes the module, and Lean's kernel proves the new theorem with the old one.
    assert.equal(by.c3.result.report.success, true, JSON.stringify(by.c3.result.report.diagnostics));
    assert.equal(by.p1.result.report.ok, true, JSON.stringify(by.p1.result.report.diagnostics));
    assert.deepEqual([by.p1.result.report.summary.theoremsVerified, by.p1.result.report.summary.theoremsDeclared], [2, 2]);

    // The agent wrote LexLean and nothing else; the person's own tree never saw any of it.
    const writes = out.calls.filter((c) => c.name === "write_file");
    assert.equal(writes.length, 2, "the guess, and the theorem");
    const after = filesOf(branch.vfs, "/workspace");
    const changed = [...after.keys()].filter((path) => !writtenBefore.has(path) && !path.startsWith(".prism/") && !path.includes("/.prism/"));
    assert.deepEqual(changed.filter((path) => !path.endsWith("CONFORMANCE.md")), [], `no file but the model: ${changed.join(", ")}`);
    assert.ok(read(MODEL).includes("name: answers_twice"));
    assert.equal(live.fs.exists("/workspace/app"), false, "the live tree is untouched");

    // Measured, never asserted: what the cold start took here, with recorded turns (no model's own time in it).
    t.diagnostic(`cold start: ${prompts.length} model turns, ${out.calls.length} tool calls, ${seconds.toFixed(1)} s (recorded turns; Node)`);
  } finally { await rm(disk, { recursive: true, force: true }); }
});
