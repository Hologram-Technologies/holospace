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
import { storedBudget } from "./agent-budget.mjs";
import { SKIPPED_FOLDERS } from "./toolchain-job.mjs";
import { labelOf } from "./store.mjs";
import { openLocalChat, setLocalOpener } from "./agent-local-chat.mjs";

const FILE_MOST = 4 << 20;
const sameBytes = (a, b) => { if (a === b) return true; if (!a || !b || a.length !== b.length) return false; for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false; return true; };

/** The workspace's files into a vfs under `root`, leaving out build output and anything over 4 MiB. */
export async function mirrorOf(workspace, { root = "/workspace", limit = 20000 } = {}) {
  const live = createVfs();
  live.fs.mkdir(root, { recursive: true });
  // Files with the same bytes have one label (a stored workspace names it for each file of its tree): each is read
  // once. Of Hologram's own model, 330 of 629 files are copies of another (the skill each project carries), and a read
  // through the gated workspace is 3.6 ms in Chromium and 22 ms in Firefox (docs/SELF-EDIT-STRESS.md).
  // And where the folder answers for many files in one request (a stored workspace: its tag read once, not once a
  // file), one of each label is asked for together.
  const wanted = (await walk(workspace, { path: "", limit })).filter((entry) => !entry.dir && !entry.path.split("/").slice(0, -1).some((part) => SKIPPED_FOLDERS.includes(part)) && (entry.size ?? 0) <= FILE_MOST);
  const first = new Map(); // label -> the first path that has it
  for (const entry of wanted) if (entry.label && !first.has(entry.label)) first.set(entry.label, entry.path);
  const together = first.size > 1 && typeof workspace.readFiles === "function" ? await workspace.readFiles([...first.values()]) : null;
  const read = new Map(together ? [...first].filter(([, path]) => together.has(path)).map(([label, path]) => [label, together.get(path)]) : []);
  for (const entry of wanted) {
    const at = `${root}/${entry.path}`, dir = at.slice(0, at.lastIndexOf("/"));
    if (!live.fs.exists(dir)) live.fs.mkdir(dir, { recursive: true });
    let bytes = entry.label ? read.get(entry.label) : undefined;
    if (bytes === undefined) { bytes = await workspace.readFile(entry.path); if (entry.label) read.set(entry.label, bytes); }
    live.fs.writeFile(at, bytes);
  }
  return live;
}

/**
 * A session on `branch` under `settings` (already narrowed as the caller needs): its tools, memo, model and budget.
 * `execFor(branch)` gives the Prism shell's line runner for that branch (agent-prism.mjs prismExec over a project
 * holospace of the agent's own), made at the first verb the agent runs: without it prism-code's and LexLean's verbs
 * answer that no Prism shell is attached, which is all an agent could do in the page before this was given.
 */
export function sessionOn({ kernels, vault, store, live, branch, settings, session, root = "/workspace", execFor = null, wrap = (tools) => tools, plugins = null, onHelpers = () => {}, catalogue = null, budget = null, machine = null }) {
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
  // `machine`: the person's Linux machine's tools for this session (agent-machine.mjs machineTools), or null.
  const toolsOn = (b) => wrap(agentTools({ kernels, branch: b, store, root, exec: execOf(b), runMode: settings?.runMode ?? "ask", allowlist: settings?.allowlist ?? [], plugins, catalogue, personSkills: async () => (typeof settings?.skillsNow === "function" ? await settings.skillsNow() : []), machine }), settings);
  return agentSession({ kernels, vault, store, live, branch, tools: toolsOn(branch), memo: createMemo({ kernels }), session, root,
    model: granted ? { provider: granted.provider, grant: granted.grant } : { provider: null, grant: null },
    settings: { ...(settings ?? {}), allowed: settings?.allowed ?? "read", 
      // The day's budget is stored and decided by the budget word (HK-98) wherever the kernel has it; a caller may give its own.
      budget: budget ?? (kernels?.budget ? storedBudget({ kernels, store, settings: () => settings }) : dailyBudget(settings)) }, helperTools: toolsOn, onHelpers });
}

/**
 * The page's agent for the IDE: { ai, live }. `workspace` is the holospace's gated workspace; `settings()` gives the
 * effective settings or null. `ai.branch.promote` also writes each accepted change to `workspace`. `execFor` as sessionOn takes it.
 */
export async function pageAgent({ kernels, store, workspace, vault, settings, session = "ide", root = "/workspace", execFor = null, check = null, wrap, plugins = null, onHelpers = () => {}, catalogue = null, skills = async () => [], budget = null, transcript = session, machine = null }) {
  // The model in the tab, should the person have granted it (agent-local-chat.mjs): opened from this page's store, the
  // grant being their yes to fetch it once, at the first call that names it.
  setLocalOpener(() => openLocalChat({ kernels, store, approval: true }));
  const live = await mirrorOf(workspace, { root });
  const branch = await openBranch({ kernels, store, live, session, root });
  // Trust and the granted models are read from the settings when they are needed, so a yes the person gives, or a
  // model they grant, counts at once.
  const s = sessionOn({ kernels, vault, store, live, branch, settings: { ...((await settings()) ?? {}), trustNow: async () => (await settings())?.trust ?? null, modelsNow: async () => (await settings())?.models ?? [], skillsNow: skills,
      // Whether the person gave the machine is read at each turn, so their yes counts at once.
      machineNow: async () => (await settings())?.machine === true },
    // The branch is the session's; the transcript may be a chain of the caller's own naming (a page with many projects gives each its own).
    session: transcript, root, execFor, wrap, plugins, onHelpers, catalogue, budget, machine });
  // The person's own changes since the copy was made (docs/SELF-EDIT-STRESS.md): the copy is read once, when the
  // project opens, and the person goes on writing their project (the editor, a terminal, a build). Before the agent
  // reads and before a review is shown, each file of the workspace that differs from the copy is read again into it.
  // Told apart by label where the folder names content (a stored workspace does, for its whole tree in one request),
  // so nothing is read when nothing changed. The agent's branch follows where the agent has not changed that file;
  // where it has, the branch keeps the agent's and the review shows it against the person's new file. Without this
  // the agent worked on the old file and Keep all wrote the old file, with the agent's change, over the person's.
  const labels = new WeakMap();
  const labelFor = (bytes) => { let label = labels.get(bytes); if (label === undefined) { label = labelOf(bytes); labels.set(bytes, label); } return label; };
  const bytesAt = (vfs, at) => { if (!vfs.fs.exists(at)) return null; const held = vfs.fs.readFile(at); return typeof held === "string" ? new TextEncoder().encode(held) : held; };
  const put = (vfs, at, bytes) => { const dir = at.slice(0, at.lastIndexOf("/")); if (!vfs.fs.exists(dir)) vfs.fs.mkdir(dir, { recursive: true }); vfs.fs.writeFile(at, bytes); };
  let refreshing = null;
  const refreshNow = async () => {
    const limit = 20000;
    const entries = await walk(workspace, { path: "", limit });
    const there = new Set();
    let changed = 0;
    for (const entry of entries) {
      if (entry.dir || entry.path.split("/").slice(0, -1).some((part) => SKIPPED_FOLDERS.includes(part)) || (entry.size ?? 0) > FILE_MOST) continue;
      there.add(entry.path);
      const at = `${root}/${entry.path}`;
      const have = bytesAt(live, at);
      if (have && entry.label && have.length === entry.size && labelFor(have) === entry.label) continue;
      const bytes = await workspace.readFile(entry.path);
      if (have && sameBytes(have, bytes)) continue;
      const mine = bytesAt(s.branch.vfs, at);
      if ((have === null && mine === null) || (have && mine && sameBytes(have, mine))) put(s.branch.vfs, at, bytes);
      put(live, at, bytes);
      changed += 1;
    }
    // A file the person removed goes from the copy too, and from the branch where the agent had not changed it.
    if (entries.length < limit) for (const [path, have] of walkLive()) {
      if (there.has(path) || path.split("/").slice(0, -1).some((part) => SKIPPED_FOLDERS.includes(part))) continue;
      const at = `${root}/${path}`;
      const mine = bytesAt(s.branch.vfs, at);
      if (mine && sameBytes(typeof have === "string" ? new TextEncoder().encode(have) : have, mine)) s.branch.vfs.fs.rm(at);
      live.fs.rm(at);
      changed += 1;
    }
    if (changed) s.review?.rebase?.();
    return changed;
  };
  /** The copy brought up to the person's project as it is now; gives how many files had changed. One at a time. */
  const refresh = () => (refreshing ??= refreshNow().finally(() => { refreshing = null; }));
  const fresh = (work) => (typeof work === "function" ? async (...given) => { await refresh().catch(() => 0); return work(...given); } : work);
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
    // The review goes on from the tree the undo put back (agent-review.mjs rebase).
    s.review?.rebase?.();
    const after = walkLive();
    for (const path of before.keys()) if (!after.has(path)) await workspace.delete(path).catch(() => null);
    // Only what the undo changed is written: the tree put back holds new bytes for every file, so telling them apart
    // by identity wrote the whole project again (5.8 s for Hologram's own, 540 files; docs/SELF-EDIT-STRESS.md).
    for (const [path, bytes] of after) if (!sameBytes(before.get(path), bytes)) await workspace.writeFile(path, bytes);
    return out;
  };
  const walkLive = () => { const out = new Map(); const visit = (dir) => { for (const e of live.fs.readdir(dir, { withFileTypes: true })) { const at = `${dir}/${e.name}`; if (e.isDirectory()) visit(at); else out.set(at.slice(root.length + 1), live.fs.readFile(at)); } }; if (live.fs.exists(root)) visit(root); return out; };
  // `check` is the editor's LexLean (agent-lexlean.mjs editorCheck), over the person's own workspace, not the branch.
  // A skill the person keeps is written to the workspace too, as a promote writes, so it is there after a reload.
  const adoptLast = (o = {}) => s.adoptLast({ ...o, keep: (path, bytes) => workspace.writeFile(path, bytes) });
  return { ai: Object.freeze({ ...s, chat: fresh(s.chat), edit: fresh(s.edit), run: fresh(s.run), refresh, adoptLast, ...(check ? { check } : {}), branch: Object.freeze({ ...s.branch, promote, undoPromote }) }), live };
}
