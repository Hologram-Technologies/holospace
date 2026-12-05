// prism-code's verbs on an agent's branch (docs/CURSOR-PARITY.md 1.16, 6.7).
//
// The Prism shell (prism-shell.mjs) runs prism-code's own verbs, from its npm release pinned file by file
// (toolchain-pin.mjs), in a holospace's workspace. An agent's files are on its branch, so each line runs in a project
// holospace that holds the branch's files: before a line, the branch's files are written there (one change); after
// it, what the verb wrote (init's template, build's holo and CONFORMANCE.md, a re-locked lexlean.lock) comes back to
// the branch as the pinned toolchain's writes (HK-71: an agent writes only LexLean modules, so a template's manifest,
// registers and page are the toolchain's), through the source and apply words. The live tree is never touched here.
import { filesOf } from "./agent-branch.mjs";
import { labelOf } from "./store.mjs";
import { walk } from "./workspace.mjs";

const dec = new TextDecoder();

/**
 * Every file of a project's workspace, path relative to its root -> what it holds: { size, label } where the folder
 * names content (a stored workspace does, for its whole tree in one request: workspace.mjs walk), else { bytes }.
 * Before, every file was read, before and after each line: with Hologram's own repository as the project (540 files,
 * 8 MB) that was 3.5 s of a check that itself took 0.3 s (docs/SELF-EDIT-STRESS.md).
 */
async function workspaceFiles(workspace) {
  const out = new Map();
  for (const entry of await walk(workspace, { path: "", limit: Number.MAX_SAFE_INTEGER })) {
    if (entry.dir) continue;
    out.set(entry.path, entry.label ? { size: entry.size, label: entry.label } : { bytes: await workspace.readFile(entry.path) });
  }
  return out;
}
// A file's label (found again at each line: the vfs hands out a copy at each read; 8 MB of files take about 30 ms).
const labels = new WeakMap();
const labelFor = (bytes) => { let label = labels.get(bytes); if (label === undefined) { label = labelOf(bytes); labels.set(bytes, label); } return label; };
const sameBytes = (a, b) => { if (a.length !== b.length) return false; for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false; return true; };
/** Whether what the project holds at a path (workspaceFiles) is these bytes. */
const same = (held, bytes) => Boolean(held && bytes) && (held.bytes ? sameBytes(held.bytes, bytes) : held.size === bytes.length && held.label === labelFor(bytes));

/**
 * `project` is a holospace project (holospace.project()) and `shell` its Prism shell with the toolchain attached.
 * Gives exec(line, { verb }) -> { status, out, err } for agentTools. `verb`: the line is one of prism-code's verbs, as
 * agentTools words it; what it wrote is then the pinned toolchain's. Any other line (run_command) is the agent's own,
 * and what it wrote is the agent's write: one the source word refuses is taken back out of the project, and the
 * refusal is the line's answer.
 */
const derived = (path) => path.split("/").includes(".prism");

export function prismExec({ project, shell, branch, root = "/workspace" }) {
  return async function exec(line, { verb = false } = {}) {
    const mine = filesOf(branch.vfs, root);
    const theirs = await workspaceFiles(project.workspace);
    const changed = [...mine].filter(([path, bytes]) => !same(theirs.get(path), bytes));
    if (changed.length) await project.workspace.writeFiles(changed);
    // Before a line of the agent's own, the bytes of what is derived (under .prism/), to compare and to put back.
    const derivedBefore = new Map();
    if (!verb) for (const [path, held] of theirs) if (derived(path)) derivedBefore.set(path, held.bytes ?? await project.workspace.readFile(path));
    const out = [], err = [];
    const result = await shell.run(line, { out: (b) => out.push(dec.decode(b)), err: (b) => err.push(dec.decode(b)) });
    const after = await workspaceFiles(project.workspace);
    // A project's prism.toml first, so the rest of what init made is classed inside that project (HK-71).
    const order = [...after].sort(([a], [b]) => (b === "prism.toml" || b.endsWith("/prism.toml")) - (a === "prism.toml" || a.endsWith("/prism.toml")));
    let refused = null;
    // What is derived from the model (under .prism/) stays in the project, and only a verb of the toolchain changes it
    // there. A line of the agent's own that changed, planted or removed such a file wrote it as the agent: the source
    // word is asked as for any write of the agent's (it refuses, INV-001), and the file is put back as it was.
    if (!verb) {
      for (const path of new Set([...derivedBefore.keys(), ...after.keys()].filter(derived))) {
        const was = derivedBefore.get(path) ?? null, held = after.get(path) ?? null;
        if (was && held ? same(held, was) : !was && !held) continue;
        try { if (held) await branch.write(path, held.bytes ?? await project.workspace.readFile(path)); else await branch.remove(path); } catch (error) {
          if (error?.code !== "agent.source") throw error;
          if (was) await project.workspace.writeFile(path, was); else await project.workspace.delete(path);
          refused ??= error;
        }
      }
    }
    for (const [path, held] of order) {
      if (path.split("/").some((p) => p === ".prism" || p === ".lexlean" || p === ".lake")) continue; // build output stays in the project
      if (same(held, mine.get(path))) continue;
      const bytes = held.bytes ?? await project.workspace.readFile(path);
      try { await branch.write(path, bytes, { principal: verb ? "toolchain" : "agent" }); } catch (error) {
        if (error?.code !== "agent.source") throw error;
        // Not on the branch, so not in the project either: a later verb would bring it back as its own.
        if (mine.has(path)) await project.workspace.writeFile(path, mine.get(path)); else await project.workspace.delete(path);
        refused ??= error;
      }
    }
    if (refused) throw refused;
    return { status: result.status, out: out.join(""), err: err.join("") };
  };
}
