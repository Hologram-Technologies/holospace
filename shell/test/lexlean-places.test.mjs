// Where a problem in the model is shown (docs/LEXLEAN-IDE-TEST.md, the Cursor-like loop): on the line that has it.
// Both are held as to-do tests with their reasons: today the pinned LexLean places a name it cannot link at the first
// declaration of the module, and prism-code's check reports a theorem Lean's kernel did not prove with no file or line
// of the module that states it. Neither is the shell's to mend: the places come from the pinned toolchain.
// Needs the pinned toolchain's files once (test/.toolchain). PRISM_PARITY=0 skips it.
import assert from "node:assert/strict";
import test from "node:test";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { memoryBacking, openHolospace } from "../holospace.mjs";
import { inProcessHost } from "../toolchain.mjs";
import { mirrored } from "./toolchain-mirror.mjs";
import { createVfs } from "../vfs.mjs";
import { openBranch } from "../agent-branch.mjs";
import { agentTools } from "../agent-tools.mjs";
import { prismExec } from "../agent-prism.mjs";
import { kernels } from "./helpers.mjs";

const skip = process.env.PRISM_PARITY === "0" ? "PRISM_PARITY=0" : false;
const enc = new TextEncoder();
const root = new URL("../", import.meta.url);
const STATEMENT = "statement: ((dispatch request) = request)";

async function world(disk, id) {
  const kernelFetch = async (url) => new Response(await readFile(fileURLToPath(url)));
  const h = await openHolospace({ base: root, fetchBytes: async (url) => new Uint8Array(await readFile(fileURLToPath(url))), backing: memoryBacking(), locks: null });
  const project = await h.project({ files: { "prism.project": enc.encode(`id = "${id.repeat(32)}"\n`) } });
  const shell = project.shell({ toolchain: h.toolchain({ fetchBytes: mirrored, kernelFetch, host: await inProcessHost({ dir: join(disk, ".jobs") }) }) });
  const live = createVfs();
  live.fs.mkdir("/workspace", { recursive: true });
  live.fs.writeFile("/workspace/prism.project", `id = "${id.repeat(32)}"\n`);
  const branch = await openBranch({ kernels, store: h.store, live, session: `places-${id}` });
  const tools = agentTools({ kernels, branch, store: h.store, exec: prismExec({ project, shell, branch }) });
  const caller = { granted: true, live: true, signed: true, bound: true, scope: "all", allowed: "write", consent: new Set() };
  const call = async (name, input) => (await tools.call([{ id: name, name, input }], caller))[0].result;
  assert.equal((await call("prism.init", { dir: "app", name: "places" })).status, 0);
  const model = "app/app/src/App.lex.tex";
  const text = await call("read_file", { path: model });
  const line = text.split("\n").findIndex((l) => l.includes(STATEMENT)) + 1;
  assert.ok(line > 0, "the template states its theorem");
  return { call, model, text, line };
}

test("a name LexLean cannot link is reported on the line that has it", { skip, timeout: 900_000, todo: "the pinned LexLean (0.4.3, check-only) places LLT4001 at the module's first declaration, line 8 column 1, whatever line misspells the name: a squiggle in the editor is on the wrong line" }, async () => {
  const disk = await mkdtemp(join(tmpdir(), "places-a-"));
  try {
    const { call, model, text, line } = await world(disk, "a7");
    await call("write_file", { path: model, content: text.replace("(dispatch request) = request", "(dispatc request) = request") });
    const checked = await call("lexlean_check", { project: "app" });
    const found = checked.report.diagnostics.find((d) => d.code === "LLT4001");
    assert.ok(found, JSON.stringify(checked.report.diagnostics).slice(0, 400));
    assert.equal(found.primary.line_start, line, `LLT4001 is placed at line ${found.primary.line_start}; the name is on line ${line}`);
  } finally { await rm(disk, { recursive: true, force: true }); }
});

test("a theorem Lean's kernel does not prove is reported where the model states it", { skip, timeout: 900_000, todo: "prism-code 0.11.14's check reports proof.rejected with file and line null, and contract.theorem-unproved at the register's row (model/ids.toml): nothing names the module and line of the theorem, so the editor cannot show the failure where it is stated" }, async () => {
  const disk = await mkdtemp(join(tmpdir(), "places-b-"));
  try {
    const { call, model, text, line } = await world(disk, "b8");
    await call("write_file", { path: model, content: text.replace(STATEMENT, "statement: ((dispatch request) = 0x00)") });
    const checked = await call("prism.check", { dir: "app" });
    assert.notEqual(checked.status, 0, "a false theorem is refused");
    const placed = checked.report.diagnostics.filter((d) => String(d.file ?? "").endsWith("App.lex.tex"));
    assert.ok(placed.length > 0, `no diagnostic names the module: ${checked.report.diagnostics.map((d) => `${d.code} at ${d.file}:${d.line}`).join("; ")}`);
    assert.ok(placed.some((d) => Math.abs(d.line - line) <= 4), `none is at the theorem (line ${line})`);
  } finally { await rm(disk, { recursive: true, force: true }); }
});
