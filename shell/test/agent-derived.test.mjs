// What is derived from the model is never an agent's to change, by any tool (docs/LEXLEAN-IDE-TEST.md; HK-71 source,
// INV-001). write_file is refused by the branch. A command line of the agent's own (run_command) runs in the project
// holospace, where the build and the generated clients lie under .prism/: what it changes there is the agent's write
// too, so it is refused by the same word and the file is put back as the toolchain left it.
import assert from "node:assert/strict";
import test from "node:test";
import { createVfs } from "../vfs.mjs";
import { memoryBacking, openStore } from "../store.mjs";
import { openBranch } from "../agent-branch.mjs";
import { agentTools } from "../agent-tools.mjs";
import { prismExec } from "../agent-prism.mjs";
import { kernels } from "./helpers.mjs";

const enc = new TextEncoder();
const dec = new TextDecoder();
const caller = { granted: true, live: true, signed: true, bound: true, scope: "all", allowed: "write", consent: new Set() };
const PROJECT = { "app/prism.toml": "[app]\nname = \"app\"\n", "app/app/lexlean.toml": "[package]\n", "app/app/src/App.lex.tex": "model\n", "app/model/ids.toml": "[[id]]\n" };
const DERIVED = ["app/.prism/build/app.holo", "app/app/.prism/generate/js/client.js"];

/** A project holospace's workspace over a Map, as agent-source.test.mjs stands one in. */
function workspaceOver(held) {
  return {
    readDirectory: async (at) => {
      const seen = new Map();
      for (const path of held.keys()) {
        if (at && !path.startsWith(`${at}/`)) continue;
        const rest = path.slice(at ? at.length + 1 : 0).split("/");
        seen.set(rest[0], { name: rest[0], dir: rest.length > 1 });
      }
      return [...seen.values()];
    },
    readFile: async (path) => held.get(path),
    writeFile: async (path, bytes) => { held.set(path, bytes); },
    writeFiles: async (files) => { for (const [path, bytes] of files) held.set(path, bytes); },
    delete: async (path) => { held.delete(path); },
  };
}

async function setUp(session) {
  const live = createVfs();
  for (const [path, text] of Object.entries(PROJECT)) {
    const at = `/workspace/${path}`;
    live.fs.mkdir(at.slice(0, at.lastIndexOf("/")), { recursive: true });
    live.fs.writeFile(at, text);
  }
  const store = openStore(memoryBacking(new Map()), kernels);
  const branch = await openBranch({ kernels, store, live, session });
  const held = new Map();
  // The shell: `build` is the toolchain's verb and writes what it derives; any other line does what the agent said.
  const shell = { run: async (line) => {
    if (line.startsWith("'build'")) for (const path of DERIVED) held.set(path, enc.encode("derived by the toolchain\n"));
    else if (line.startsWith("echo")) held.set(line.split("> ")[1], enc.encode("edited by the agent\n"));
    else if (line.startsWith("rm ")) held.delete(line.slice(3));
    return { status: 0 };
  } };
  const tools = agentTools({ kernels, branch, store, exec: prismExec({ project: { workspace: workspaceOver(held) }, shell, branch }), runMode: "everything" });
  const [built] = await tools.call([{ id: "b", name: "prism.build", input: { dir: "app" } }], caller);
  assert.equal(built.result.status, 0);
  return { tools, held, branch };
}

test("INV-001: an agent's command line that changes a derived file is refused, and the file is as the toolchain left it", async () => {
  const { tools, held, branch } = await setUp("derived-edit");
  for (const path of DERIVED) {
    const [ran] = await tools.call([{ id: "r", name: "run_command", input: { command: `echo x > ${path}` } }], { ...caller, consent: new Set(["r"]) });
    assert.equal(ran.result?.error, "agent.source", `${path}: ${JSON.stringify(ran.result)}`);
    assert.match(ran.result.message, /derived from the model/);
    assert.equal(dec.decode(held.get(path)), "derived by the toolchain\n", `${path} is put back`);
  }
  assert.deepEqual(branch.diff(), []);
});

test("INV-001: an agent's command line that plants or removes a derived file is refused too", async () => {
  const { tools, held } = await setUp("derived-plant");
  const [planted] = await tools.call([{ id: "p", name: "run_command", input: { command: "echo x > app/.prism/generate/js/extra.js" } }], { ...caller, consent: new Set(["p"]) });
  assert.equal(planted.result?.error, "agent.source", JSON.stringify(planted.result));
  assert.equal(held.has("app/.prism/generate/js/extra.js"), false, "the planted file is taken out");
  const [removed] = await tools.call([{ id: "d", name: "run_command", input: { command: `rm ${DERIVED[0]}` } }], { ...caller, consent: new Set(["d"]) });
  assert.equal(removed.result?.error, "agent.source", JSON.stringify(removed.result));
  assert.equal(dec.decode(held.get(DERIVED[0])), "derived by the toolchain\n", "the removed file is put back");
});

test("the toolchain's own verb still writes what it derives, and a line that changes nothing derived is not refused", async () => {
  const { tools, held } = await setUp("derived-ok");
  const [again] = await tools.call([{ id: "b2", name: "prism.build", input: { dir: "app" } }], caller);
  assert.equal(again.result.status, 0);
  const [model] = await tools.call([{ id: "m", name: "run_command", input: { command: "echo x > app/app/src/Made.lex.tex" } }], { ...caller, consent: new Set(["m"]) });
  assert.equal(model.result.status, 0, JSON.stringify(model.result));
  for (const path of DERIVED) assert.equal(dec.decode(held.get(path)), "derived by the toolchain\n");
});

test("the page's session hands a verb's line on as a verb: build's own output is the toolchain's write, not the agent's", async () => {
  // agent-host.mjs sessionOn wraps the line runner the page gives (execFor). The wrapper dropped the options, so in
  // the page every prism-code verb ran as the agent's own line and prism.build was refused for writing CONFORMANCE.md.
  const { sessionOn } = await import("../agent-host.mjs");
  const live = createVfs();
  for (const [path, text] of Object.entries(PROJECT)) {
    const at = `/workspace/${path}`;
    live.fs.mkdir(at.slice(0, at.lastIndexOf("/")), { recursive: true });
    live.fs.writeFile(at, text);
  }
  const store = openStore(memoryBacking(new Map()), kernels);
  const branch = await openBranch({ kernels, store, live, session: "page" });
  const held = new Map();
  const shell = { run: async (line) => { if (line.startsWith("'build'")) { held.set("app/CONFORMANCE.md", enc.encode("# generated by build\n")); held.set("app/.prism/build/app.holo", enc.encode("holo")); } return { status: 0 }; } };
  const seen = [];
  const execFor = async (b) => { const run = prismExec({ project: { workspace: workspaceOver(held) }, shell, branch: b }); return (line, options) => { seen.push([line, options ?? null]); return run(line, options); }; };
  const s = sessionOn({ kernels, vault: null, store, live, branch, settings: { allowed: "write", runMode: "everything" }, session: "page", execFor });
  const [built] = await s.tools.call([{ id: "b", name: "prism.build", input: { dir: "app" } }], caller);
  assert.equal(built.result.status, 0, JSON.stringify(built.result));
  assert.deepEqual(seen[0], ["'build' 'app' '--json'", { verb: true }]);
  assert.equal(dec.decode(branch.vfs.fs.readFile("/workspace/app/CONFORMANCE.md")), "# generated by build\n", "build's register of claims reaches the branch as the toolchain's");
  assert.equal(branch.vfs.fs.exists("/workspace/app/.prism/build/app.holo"), false, "the holo stays in the project");
});
