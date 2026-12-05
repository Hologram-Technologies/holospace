// An agent's branch over the live tree, its checkpoints, and how its work reaches the live tree
// (docs/CURSOR-PARITY.md 1.6 to 1.8, HK-29).
//
// A branch is a second live tree (vfs.mjs) started from the live tree as it was, the branch's base. The agent writes
// only there. After each step a checkpoint names the branch's files: each file a blob of the store under its κ, the
// checkpoint a blob listing path to κ and its parent, kept under a tag (agent/<session>, cp-<n>) so the store keeps
// it. Restore puts a checkpoint back into the branch. Promote writes the branch's changes into the live tree, file by
// file, only when the agent kernel's apply word answers apply: never over a live tree that moved since the base (a
// conflict, never an overwrite), and only on the person's accept or promote grant (otherwise the answer is ask).
import { createVfs } from "./vfs.mjs";
import { labelOf } from "./store.mjs";
import { ask } from "./agent-kernel.mjs";
import { canonical } from "./agent-context.mjs";
import { CORE_PROJECTS, decideDoor, isCore, projectName } from "./door.mjs";
import { sourceKind } from "./source-kind.mjs";

export const CHECKPOINT_SCHEMA = "holospace/agent-checkpoint/1";
const LIVE_SCHEMA = "holospace/agent-live/1";
const enc = new TextEncoder();
const dec = new TextDecoder();
const refuse = (code, message, extra = {}) => { throw Object.assign(new Error(message), { code, ...extra }); };

/** Every file under `root` of a vfs, path relative to root -> bytes as held (not copied). */
export function filesOf(vfs, root = "/") {
  const out = new Map();
  const base = root.replace(/\/$/, "");
  const walk = (dir, rel) => {
    for (const entry of vfs.fs.readdir(dir || "/", { withFileTypes: true })) {
      const full = `${dir}/${entry.name}`, here = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(full, here);
      else if (entry.isFile()) out.set(here, vfs.fs.readFile(full));
    }
  };
  if (vfs.fs.exists(base || "/")) walk(base, "");
  return out;
}

/** The κ of a tree's files: the canonical list of path and file κ. Labels of bytes seen before are remembered by identity. */
export function treeLabelOf(files, known = new WeakMap()) {
  const listing = {};
  for (const [path, bytes] of [...files].sort(([a], [b]) => (a < b ? -1 : 1))) {
    let label = known.get(bytes);
    if (label === undefined) { label = labelOf(bytes); known.set(bytes, label); }
    listing[path] = label;
  }
  return { label: labelOf(enc.encode(canonical(listing))), listing };
}

/**
 * Opens a branch for `session` over `live` (a vfs), under `root` (the workspace folder). `store` keeps checkpoints.
 * Gives { vfs, base, write, remove, checkpoint, checkpoints, restore, diff, promote }.
 */
export { sourceKind } from "./source-kind.mjs";
/** The Prism project folders of a tree's files (path -> bytes), relative to its root. */
export const prismProjects = (files) => new Set([...files.keys()].filter((p) => p === "prism.toml" || p.endsWith("/prism.toml")).map((p) => p.slice(0, -"prism.toml".length).replace(/\/$/, "")));

export async function openBranch({ kernels, store, live, session, root = "/workspace" }) {
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(session ?? "")) refuse("agent.branch", `${JSON.stringify(session)} is not a session name`);
  const known = new WeakMap();
  const vfs = createVfs();
  vfs.restore(live.snapshot());
  const base = treeLabelOf(filesOf(live, root), known);
  const repository = `agent/${session}`;
  const points = [];
  let projects = null;

  /** The label of bytes a tree holds (8 MB of files are labelled in about 30 ms; a vfs hands out a copy at each read, so nothing is kept by the bytes). */
  const labelKnown = (bytes) => { let label = known.get(bytes); if (label === undefined) { label = labelOf(bytes); known.set(bytes, label); } return label; };
  const full = (path) => {
    const base = root.replace(/\/$/, "");
    if (typeof path !== "string" || path.includes("\0") || path.split("/").some((p) => p === "..")) refuse("agent.path", `${JSON.stringify(path)} is not a path inside the workspace`);
    return path.startsWith(`${base}/`) ? path : `${base}/${path.replace(/^\/+/, "")}`;
  };
  // The Prism project that holds a path (its folder, "" for the workspace) and that project's name, read from the branch.
  const projectOf = (rel) => { const parts = rel.split("/"); for (let i = parts.length - 1; i >= 0; i -= 1) { const dir = parts.slice(0, i).join("/"); if (projects.has(dir)) return dir; } return null; };
  const nameOf = (dir) => { const at = full(dir ? `${dir}/prism.toml` : "prism.toml"); return vfs.fs.exists(at) ? projectName(dec.decode(vfs.fs.readFile(at))) : null; };
  /**
   * A change to the branch: source word, apply word, then the write. `expect` is the checkpoint the agent read, if it
   * says one. `principal` is who writes: "agent" unless the caller carries out a prism-code verb's own output, which
   * is the pinned toolchain's ("toolchain").
   */
  async function change(kind, path, bytes, expect, principal = "agent") {
    // The model is the source (HK-71): an agent writes only LexLean modules, and only where the tree holds a Prism
    // project; what is derived from the model (under .prism/) is written only by the toolchain.
    if (principal !== "agent" && principal !== "toolchain") refuse("agent.source", `${JSON.stringify(principal)} does not write on an agent's branch`);
    const rel = full(path).slice(root.replace(/\/$/, "").length + 1);
    // The tree's Prism projects, found once and again only when a write touches a prism.toml.
    projects ??= prismProjects(filesOf(vfs, root));
    const said = await ask(kernels, "source", { path: sourceKind(rel, projects), principal, mode: projects.size ? "modelfirst" : "open" });
    if (said !== "write") {
      const kind = sourceKind(rel, projects);
      const why = kind === "derived" ? `${rel} is derived from the model: change the model, and build or generate it again`
        : principal !== "agent" ? `the source word answered ${said} to ${principal} for ${rel}`
        : projects.size === 0 ? `${rel} is a file of a project whose files are code, and there an agent only reads`
        : kind === "lexlean" ? `${rel} is a LexLean module, and the source word answered ${said}`
        : kind === "register" ? `${rel} is a register or manifest of the project: the person writes it, an agent writes only LexLean modules (.lex.tex). To register a capability the model proves, call prism.register`
        : kind === "page" ? `${rel} is the app's page, which is code: an agent writes only LexLean modules (.lex.tex)`
        : `${rel} is not a LexLean module: an agent writes only LexLean modules (.lex.tex)`;
      refuse("agent.source", why, { answer: said });
    }
    // Hologram's frozen core (HK-92 door): an agent never changes its kernel words or a template's bound files, even
    // on its own branch. Such a change is a person's, proposed as its own pull request.
    // prism-code's own init making a new project writes the template's bound files as the template has them: that is
    // the toolchain creating them, not an agent changing the core. Any other write of them, and any write in a kernel
    // project, is the door word's.
    const bound = ["template.lock", "template-contract.json"].includes(rel.split("/").pop());
    const made = principal === "toolchain" && kind === "write" && bound && !vfs.fs.exists(full(path)) && !CORE_PROJECTS.includes(nameOf(projectOf(rel) ?? ""));
    if (!made && isCore(rel, projectOf, nameOf)) {
      const door = await decideDoor(kernels, { reversible: "yes", core: "yes", principal: "agent", consent: "none", checks: "none", alternative: "none" });
      if (door !== "go") refuse("agent.door", `${rel} is Hologram's frozen core: an agent never changes it. Propose the change as its own pull request, for a person to review`, { answer: door });
    }
    const head = points.length ? points[points.length - 1].label : null;
    const answer = await ask(kernels, "apply", { principal: "agent", action: "write", target: "branch", base: expect === undefined || expect === head ? "current" : "stale", accept: "none", grant: "none" });
    if (answer === "conflict") refuse("agent.conflict", `the branch moved past ${expect}; read it again`, { answer });
    if (answer !== "apply") refuse("agent.apply", `the apply word answered ${answer}`, { answer });
    const at = full(path);
    if (kind === "write") {
      const dir = at.slice(0, at.lastIndexOf("/")) || "/";
      if (!vfs.fs.exists(dir)) vfs.fs.mkdir(dir, { recursive: true });
      vfs.fs.writeFile(at, typeof bytes === "string" ? enc.encode(bytes) : bytes);
      if (rel === "prism.toml" || rel.endsWith("/prism.toml")) projects = null;
    } else if (vfs.fs.exists(at)) { vfs.fs.rm(at, { recursive: true }); projects = null; }
  }

  async function checkpoint(note = "") {
    const files = filesOf(vfs, root);
    const { label: tree, listing } = treeLabelOf(files, known);
    for (const bytes of files.values()) await store.putBlob(bytes);
    const record = { schema: CHECKPOINT_SCHEMA, session, n: points.length, parent: points.length ? points[points.length - 1].label : null, base: base.label, tree, files: listing, note: String(note) };
    const { label } = await store.putBlob(enc.encode(canonical(record)));
    await store.setTag(repository, `cp-${points.length}`, label);
    points.push({ label, tree, n: record.n, note: record.note });
    return points[points.length - 1];
  }

  /** Puts checkpoint `n` back into the branch: every file of it re-read from the store by its κ (the store re-hashes). */
  async function restore(n) {
    const point = points[n] ?? refuse("agent.checkpoint", `there is no checkpoint ${n}`);
    const answer = await ask(kernels, "apply", { principal: "agent", action: "restore", target: "branch", base: "current", accept: "none", grant: "none" });
    if (answer !== "apply") refuse("agent.apply", `the apply word answered ${answer}`, { answer });
    const record = JSON.parse(dec.decode(await store.getBlob(point.label)));
    projects = null;
    for (const path of filesOf(vfs, root).keys()) if (!(path in record.files)) vfs.fs.rm(full(path));
    const now = filesOf(vfs, root);
    for (const [path, label] of Object.entries(record.files)) {
      // A file that already is the one the checkpoint names (the same label) is left as it is: only what differs is read.
      if (now.has(path) && labelKnown(now.get(path)) === label) continue;
      const bytes = await store.getBlob(label) ?? refuse("store.missing", `${label} is not in the store`);
      const at = full(path), dir = at.slice(0, at.lastIndexOf("/"));
      if (!vfs.fs.exists(dir)) vfs.fs.mkdir(dir, { recursive: true });
      vfs.fs.writeFile(at, bytes);
    }
    return point;
  }

  /** The branch's changes against its base: [{ path, change: "added" | "modified" | "deleted", from, to }]. */
  function diff() {
    const now = treeLabelOf(filesOf(vfs, root), known).listing;
    const out = [];
    for (const path of new Set([...Object.keys(base.listing), ...Object.keys(now)])) {
      const from = base.listing[path] ?? null, to = now[path] ?? null;
      if (from !== to) out.push({ path, change: from === null ? "added" : to === null ? "deleted" : "modified", from, to });
    }
    return out.sort((a, b) => (a.path < b.path ? -1 : 1));
  }

  /**
   * Writes the branch's changes into the live tree when the apply word answers apply. `accept`: the person accepted
   * this promote; `grant`: the person granted this agent promote. Gives { answer, changes }.
   */
  async function promote({ accept = false, grant = false, only = null } = {}) {
    const current = treeLabelOf(filesOf(live, root), known).label === base.label ? "current" : "stale";
    const answer = await ask(kernels, "apply", { principal: "agent", action: "promote", target: "live", base: current, accept: accept ? "yes" : "none", grant: grant ? "promote" : "none" });
    if (answer !== "apply") return { answer, changes: [] };
    const changes = diff().filter((c) => only === null || only.includes(c.path));
    // A promote is a two-way door: the live tree as it was just before is kept by its label, so Undo puts it back.
    const undo = await keepLive();
    for (const c of changes) {
      const at = full(c.path);
      if (c.change === "deleted") { if (live.fs.exists(at)) live.fs.rm(at); continue; }
      const dir = at.slice(0, at.lastIndexOf("/"));
      if (!live.fs.exists(dir)) live.fs.mkdir(dir, { recursive: true });
      live.fs.writeFile(at, vfs.fs.readFile(at));
    }
    return { answer, changes, undo };
  }

  /** The live tree under `root`, every file kept in the store, and a record naming each by its label: the undo of a promote. */
  async function keepLive() {
    const files = filesOf(live, root);
    const { label: tree, listing } = treeLabelOf(files, known);
    for (const bytes of files.values()) await store.putBlob(bytes);
    const { label } = await store.putBlob(enc.encode(canonical({ schema: LIVE_SCHEMA, session, tree, files: listing })));
    await store.setTag(repository, `live-${tree.slice(-16)}`, label);
    return label;
  }

  /**
   * Undo a promote: the live tree back to the one kept just before it (`label`, from promote), exactly. The person asks
   * (`accept`); the door word sees a two-way door, and the apply word a promote of the person's. Gives { answer, restored }.
   */
  async function undoPromote(label, { accept = false } = {}) {
    const door = await decideDoor(kernels, { reversible: "yes", core: "no", principal: "person", consent: accept ? "fresh" : "none", checks: "none", alternative: "none" });
    if (door !== "go") return { answer: door, restored: 0 };
    const answer = await ask(kernels, "apply", { principal: "person", action: "promote", target: "live", base: "current", accept: accept ? "yes" : "none", grant: "none" });
    if (answer !== "apply") return { answer, restored: 0 };
    const record = JSON.parse(dec.decode(await store.getBlob(label) ?? refuse("store.missing", `${label} is not in the store`)));
    if (record.schema !== LIVE_SCHEMA) refuse("agent.undo", `${label} is not a live tree kept by a promote`);
    for (const path of filesOf(live, root).keys()) if (!(path in record.files)) live.fs.rm(full(path));
    let restored = 0;
    // Only a file that differs is read from the store: one whose bytes already have the label the record names is that
    // file exactly, so an undo costs what the promote changed, not the size of the project (540 store reads for
    // Hologram's own; over 15 s in Firefox; docs/SELF-EDIT-STRESS.md).
    const now = filesOf(live, root);
    for (const [path, blob] of Object.entries(record.files)) {
      if (now.has(path) && labelKnown(now.get(path)) === blob) continue;
      const bytes = await store.getBlob(blob) ?? refuse("store.missing", `${blob} is not in the store`);
      const at = full(path), dir = at.slice(0, at.lastIndexOf("/"));
      if (!live.fs.exists(dir)) live.fs.mkdir(dir, { recursive: true });
      live.fs.writeFile(at, bytes);
      restored += 1;
    }
    return { answer, restored };
  }

  return Object.freeze({
    vfs, base: base.label, repository,
    write: (path, bytes, { expect, principal } = {}) => change("write", path, bytes, expect, principal),
    remove: (path, { expect, principal } = {}) => change("remove", path, null, expect, principal),
    checkpoint, restore, diff, promote, undoPromote,
    /** The live tree kept by its label now, for an Undo of what follows (a Keep that accepts file by file). */
    snapshot: keepLive,
    checkpoints: () => points.slice(),
  });
}
