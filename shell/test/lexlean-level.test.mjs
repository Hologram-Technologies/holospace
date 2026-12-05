// Which LexLean checks a module in the tab, and at which language level (docs/Q-BOT-PHASE1.md, section 6). The pinned
// toolchain's own LexLean (the check-only wasm the page runs) is asked here, in Node, as the page asks it. A named
// agent's module (agent-roster.mjs) declares the 1.2 glossaries; this holds that the tab's LexLean accepts it in a
// project of language 1.2, and that the acceptance means something: the same LexLean refuses a language it does not
// know, and refuses a glossary version it does not have. Needs the toolchain mirror (test/.toolchain) or the network.
import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { memoryBacking, openHolospace } from "../holospace.mjs";
import { inProcessHost } from "../toolchain.mjs";
import { mirrored } from "./toolchain-mirror.mjs";
import { writeAgent } from "../agent-roster.mjs";

const skip = process.env.PRISM_PARITY === "0" ? "PRISM_PARITY=0" : false;
const enc = new TextEncoder();
const dec = new TextDecoder();

test("the tab's LexLean checks a named agent's 1.2 module at language 1.2, and refuses a language or glossary it does not know", { skip, timeout: 900_000 }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), "lexlean-level-"));
  try {
    const h = await openHolospace({ base: new URL("../", import.meta.url), fetchBytes: async (url) => new Uint8Array(await readFile(fileURLToPath(url))), backing: memoryBacking(), locks: null });
    const toolchain = h.toolchain({ fetchBytes: mirrored, kernelFetch: async (url) => new Response(await readFile(fileURLToPath(url))), host: inProcessHost({ dir: scratch }) });
    const space = await h.blank({ id: "f".repeat(64) });
    const out = [];
    const ran = await space.shell({ toolchain }).run("init . --name level", { out: (b) => out.push(dec.decode(b)), err: (b) => out.push(dec.decode(b)) });
    assert.equal(ran.status, 0, out.join(""));
    const ws = space.workspace;
    const agent = writeAgent({ name: "Scout", role: "", effect: "write", hosts: [], memory: "own", model: "" });
    await ws.writeFile("app/src/ScoutAgent.lex.tex", enc.encode(agent));
    const toml = dec.decode(await ws.readFile("app/lexlean.toml"));
    assert.match(toml, /^language = "1\.2"$/m, "init's project is language 1.2");
    const check = async () => { const r = await toolchain.lexlean({ workspace: ws, dir: "", args: ["--diagnostic-format", "json", "check", "--all"] }); return JSON.parse(r.stdout); };
    const version = await toolchain.lexlean({ workspace: ws, dir: "", args: ["--version"] });
    console.log(`LEXLEAN ${version.stdout.trim()}`);

    const accepted = await check();
    assert.equal(accepted.success, true, JSON.stringify(accepted.diagnostics));
    assert.ok(accepted.modules.some((m) => /ScoutAgent/.test(JSON.stringify(m))), "the agent's module was among those checked");

    // The same LexLean refuses a glossary version it does not have: its acceptance is a check, not a pass-through.
    await ws.writeFile("app/src/ScoutAgent.lex.tex", enc.encode(agent.replace("lexlean.std.nat@1.2.0", "lexlean.std.nat@9.9.0")));
    const badGlossary = await check();
    assert.equal(badGlossary.success, false, "a glossary at a version it does not know is refused");
    await ws.writeFile("app/src/ScoutAgent.lex.tex", enc.encode(agent));

    // And a language level it does not know.
    await ws.writeFile("app/lexlean.toml", enc.encode(toml.replace('language = "1.2"', 'language = "9.9"')));
    const r = await toolchain.lexlean({ workspace: ws, dir: "", args: ["--diagnostic-format", "json", "check", "--all"] });
    let badLanguage = null;
    try { badLanguage = JSON.parse(r.stdout); } catch { badLanguage = { success: false, stderr: r.stderr }; }
    assert.equal(badLanguage.success, false, "a language it does not know is refused");
    console.log(`LEVEL accepted 1.2 with lexlean.std.*@1.2.0; refused glossary @9.9.0 (${badGlossary.diagnostics?.[0]?.code ?? "?"}) and language 9.9 (${badLanguage.diagnostics?.[0]?.code ?? String(badLanguage.stderr ?? "").slice(0, 80)})`);
  } finally { await rm(scratch, { recursive: true, force: true }); }
});
