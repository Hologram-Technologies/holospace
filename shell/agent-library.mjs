// The Library: what an agent produced in a project (docs/Q-BOT-PHASE1.md). Two things make the list. What is on the
// agent's branch and not kept yet comes from the review of that branch. What the person kept is a record in the
// store, under the project's own key, added to at each Keep: the paths and when, newest first. So the list is there
// after a reload and offline, and it names only files: the files themselves are the project's.
import { canonical } from "./agent-context.mjs";

export const LIBRARY_SCHEMA = "holospace/agent-library/1";
const enc = new TextEncoder();
const dec = new TextDecoder();
const MOST = 500;

/** `key` names the project. Gives { kept(), keep(paths), drop(paths), clear(), list(changed) }. */
export function openLibrary({ store, key, now = () => Date.now() }) {
  const repository = `agent-library/${String(key).replace(/[^a-z0-9-]/gi, "-").slice(0, 80)}`;
  let items = null;
  async function kept() {
    if (items) return items;
    let stored = null;
    try { const label = await store.getTag(repository, "kept"); stored = label ? JSON.parse(dec.decode(await store.getBlob(label))) : null; } catch { stored = null; }
    items = stored?.schema === LIBRARY_SCHEMA && Array.isArray(stored.items) ? stored.items.filter((x) => typeof x?.path === "string" && x.path).map((x) => ({ path: x.path, at: Number(x.at) || 0 })) : [];
    return items;
  }
  async function save() {
    const { label } = await store.putBlob(enc.encode(canonical({ schema: LIBRARY_SCHEMA, items })));
    await store.setTag(repository, "kept", label);
  }
  return Object.freeze({
    kept,
    /** The person kept these files of the agent's: each is listed once, the newest first. */
    async keep(paths) {
      const mine = new Set(paths);
      items = [...paths.map((path) => ({ path, at: now() })), ...(await kept()).filter((x) => !mine.has(x.path))].slice(0, MOST);
      await save();
      return items;
    },
    /** A kept file that was removed (an agent's deletion the person kept, or an Undo after Keep) leaves the list. */
    async drop(paths) {
      const mine = new Set(paths);
      items = (await kept()).filter((x) => !mine.has(x.path));
      await save();
      return items;
    },
    async clear() { items = []; await store.deleteTag?.(repository, "kept"); },
    /**
     * The list as shown: what is on the agent's branch now (`changed`: [{ path, deleted? }], from the review), then
     * what was kept. A file that is both is shown once, as not kept yet: that is its newest state.
     */
    async list(changed = []) {
      const pending = changed.filter((c) => c?.path && !c.deleted).map((c) => ({ path: c.path, state: "branch", at: null }));
      const seen = new Set(pending.map((c) => c.path));
      return [...pending, ...(await kept()).filter((x) => !seen.has(x.path)).map((x) => ({ path: x.path, state: "kept", at: x.at }))];
    },
  });
}
