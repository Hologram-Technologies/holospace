// The page's own agent (docs/CURSOR-PARITY.md 1.5 to 3.11): the agent session the space page gives Prism IDE
// (ide-bridge.mjs `ai`), assembled from what the person granted and nothing else. The settings are the person's
// (agent-grants.mjs) with every team policy applied (agent-policy.mjs, HK-35); the first model they granted is the
// one called; keys stay in the secret worker (`vault`, whose send attaches them; HK-24). The agent works on a branch of
// a copy of the workspace (a vfs in memory, read once when the IDE opens); promoting writes the accepted changes to
// the workspace itself, through its gated calls, so the capability gate still decides every path (HK-04).
// With no settings, the session is made all the same and every model call is refused by the model word (D7).
import { createVfs } from "./vfs.mjs";
import { walk } from "./workspace.mjs";
import { openBranch } from "./agent-branch.mjs";
import { agentTools } from "./agent-tools.mjs";
import { createMemo } from "./agent-memo.mjs";
import { agentSession } from "./agent-session.mjs";
import { dailyBudget, grantFor } from "./agent-grants.mjs";
import { SKIPPED_FOLDERS } from "./toolchain-job.mjs";

const FILE_MOST = 4 << 20;

/** The workspace's files into a vfs under `root`, leaving out build output and anything over 4 MiB. */
export async function mirrorOf(workspace, { root = "/workspace", limit = 20000 } = {}) {
  const live = createVfs();
  live.fs.mkdir(root, { recursive: true });
  for (const entry of await walk(workspace, { path: "", limit })) {
    if (entry.dir || entry.path.split("/").slice(0, -1).some((part) => SKIPPED_FOLDERS.includes(part))) continue;
    if ((entry.size ?? 0) > FILE_MOST) continue;
    const at = `${root}/${entry.path}`, dir = at.slice(0, at.lastIndexOf("/"));
    if (!live.fs.exists(dir)) live.fs.mkdir(dir, { recursive: true });
    live.fs.writeFile(at, await workspace.readFile(entry.path));
  }
  return live;
}

/**
 * A session on `branch` under `settings` (already narrowed as the caller needs): its tools, memo, model and budget.
 * `execFor(branch)` gives the Prism shell's line runner for that branch (agent-prism.mjs prismExec over a project
 * holospace of the agent's own), made at the first verb the agent runs: without it prism-code's and LexLean's verbs
 * answer that no Prism shell is attached, which is all an agent could do in the page before this was given.
 */
export function sessionOn({ kernels, vault, store, live, branch, settings, session, root = "/workspace", execFor = null, wrap = (tools) => tools, plugins = null, onHelpers = () => {}, catalogue = null }) {
  const granted = settings?.models?.[0] ? grantFor(settings, settings.models[0].model) : null;
  // Each branch runs prism-code's verbs in a project holospace of its own, made at its first verb (Q's and each helper's).
  // The options go with the line: `verb` says the line is a prism-code verb, whose writes are the toolchain's (HK-71).
  // Dropped, every verb's own output (build's CONFORMANCE.md, init's template) was refused as the agent's write.
  const execOf = (b) => {
    let made = null;
    return execFor ? async (line, options) => (await (made ??= Promise.resolve(execFor(b)).catch((error) => { made = null; throw error; })))(line, options) : null;
  };
  // `wrap` adds tools the page has and this module does not know of (the network's: agent-net.mjs; the app's View:
  // agent-drive.mjs). It is given the settings too, for a tool that follows the person's run mode. `plugins` are the
  // person's (agent-plugins.mjs), offered to Q and its helpers alike.
  const toolsOn = (b) => wrap(agentTools({ kernels, branch: b, store, root, exec: execOf(b), runMode: settings?.runMode ?? "ask", allowlist: settings?.allowlist ?? [], plugins, catalogue, personSkills: async () => (typeof settings?.skillsNow === "function" ? await settings.skillsNow() : []) }), settings);
  return agentSession({ kernels, vault, store, live, branch, tools: toolsOn(branch), memo: createMemo({ kernels }), session, root,
    model: granted ? { provider: granted.provider, grant: granted.grant } : { provider: null, grant: null },
    settings: { ...(settings ?? {}), allowed: settings?.allowed ?? "read", budget: dailyBudget(settings) }, helperTools: toolsOn, onHelpers });
}

/**
 * The page's agent for the IDE: { ai, live }. `workspace` is the holospace's gated workspace; `settings()` gives the
 * effective settings or null. `ai.branch.promote` also writes each accepted change to `workspace`. `execFor` as sessionOn takes it.
 */
export async function pageAgent({ kernels, store, workspace, vault, settings, session = "ide", root = "/workspace", execFor = null, check = null, wrap, plugins = null, onHelpers = () => {}, catalogue = null, skills = async () => [] }) {
  const live = await mirrorOf(workspace, { root });
  const branch = await openBranch({ kernels, store, live, session, root });
  // Trust and the granted models are read from the settings when they are needed, so a yes the person gives, or a
  // model they grant, counts at once.
  const s = sessionOn({ kernels, vault, store, live, branch, settings: { ...((await settings()) ?? {}), trustNow: async () => (await settings())?.trust ?? null, modelsNow: async () => (await settings())?.models ?? [], skillsNow: skills }, session, root, execFor, wrap, plugins, onHelpers, catalogue });
  const promote = async (options) => {
    const out = await s.branch.promote(options);
    for (const c of out.changes) {
      if (c.change === "deleted") await workspace.delete(c.path).catch(() => null);
      else await workspace.writeFile(c.path, live.fs.readFile(`${root}/${c.path}`));
    }
    return out;
  };
  // Undo a promote (a two-way door, HK-92): the live tree back to the one kept just before it, and each file the
  // promote changed written back to the workspace (or removed), through its gated calls.
  const undoPromote = async (undo, options) => {
    const before = new Map([...walkLive()].map(([path, bytes]) => [path, bytes]));
    const out = await s.branch.undoPromote(undo, options);
    if (out.answer !== "apply") return out;
    const after = walkLive();
    for (const path of before.keys()) if (!after.has(path)) await workspace.delete(path).catch(() => null);
    for (const [path, bytes] of after) if (before.get(path) !== bytes) await workspace.writeFile(path, bytes);
    return out;
  };
  const walkLive = () => { const out = new Map(); const visit = (dir) => { for (const e of live.fs.readdir(dir, { withFileTypes: true })) { const at = `${dir}/${e.name}`; if (e.isDirectory()) visit(at); else out.set(at.slice(root.length + 1), live.fs.readFile(at)); } }; if (live.fs.exists(root)) visit(root); return out; };
  // `check` is the editor's LexLean (agent-lexlean.mjs editorCheck), over the person's own workspace, not the branch.
  // A skill the person keeps is written to the workspace too, as a promote writes, so it is there after a reload.
  const adoptLast = (o = {}) => s.adoptLast({ ...o, keep: (path, bytes) => workspace.writeFile(path, bytes) });
  return { ai: Object.freeze({ ...s, adoptLast, ...(check ? { check } : {}), branch: Object.freeze({ ...s.branch, promote, undoPromote }) }), live };
}
