// The guest code a machine compiled, kept by its label for the next wake (docs/LINUX-VM-SPEED.md, step 3).
//
// hologram-compute compiles a page of guest code into WebAssembly once it is hot, and can hand all of it out as
// one module and its index (X64Workspace.compiledModule) and take such a module back (installCompiled). A function
// installed that way runs only once the guest code it was made from is found in memory, byte for byte, so a module
// is safe on any machine of the same emulator: at worst it is never used. So each sleep keeps what that session
// compiled, under the BLAKE3 labels of its bytes, and each wake installs what was kept: the person's own hot code
// is WebAssembly from the first instruction, not after it has run hot again.
//
// The module format is the emulator's, so what is kept is filed under the emulator's own label: a new emulator
// starts with nothing. A session's module holds only what it compiled itself (code installed from a module is not
// in the next one), so the last few are kept, newest first, within a budget, and all of them are installed.
//
//   openCompiled()                       the store (IndexedDB, in the machine's worker), or null where there is none
//   store.keep(emulator, module, index)  keep one session's module and index; gives what is kept now
//   store.load(emulator)                 the kept modules, newest first: [{ module, index, matches }], `matches`
//                                        whether their bytes are still the labels they were kept under
import { labelOf } from "./store.mjs";

export const KEEP = Object.freeze({ modules: 3, bytes: 32 * 1024 * 1024 });
const DB = "holospace-compiled";

const done = (request) => new Promise((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
const finished = (tx) => new Promise((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onerror = tx.onabort = () => reject(tx.error); });

export async function openCompiled({ indexedDB = globalThis.indexedDB, keep = KEEP } = {}) {
  if (!indexedDB) return null;
  const open = indexedDB.open(DB, 1);
  open.onupgradeneeded = () => { open.result.createObjectStore("blobs"); open.result.createObjectStore("sets"); };
  const db = await done(open).catch(() => null);
  if (!db) return null;
  const setOf = async (emulator) => (await done(db.transaction("sets").objectStore("sets").get(String(emulator)))) ?? [];
  return Object.freeze({
    async keep(emulator, module, index) {
      const entry = { module: labelOf(module), index: labelOf(index), bytes: module.length + index.length };
      const before = await setOf(emulator);
      // Newest first; one the same as an earlier one moves to the front; then within the budget, oldest dropped.
      const kept = [];
      let bytes = 0;
      for (const e of [entry, ...before.filter((e) => e.module !== entry.module)]) {
        if (kept.length >= keep.modules || (kept.length && bytes + e.bytes > keep.bytes)) continue;
        kept.push(e);
        bytes += e.bytes;
      }
      const used = new Set(kept.flatMap((e) => [e.module, e.index]));
      const tx = db.transaction(["blobs", "sets"], "readwrite");
      const blobs = tx.objectStore("blobs");
      blobs.put(module, entry.module);
      blobs.put(index, entry.index);
      for (const e of before) for (const label of [e.module, e.index]) if (!used.has(label)) blobs.delete(label);
      tx.objectStore("sets").put(kept, String(emulator));
      await finished(tx);
      return kept;
    },
    async load(emulator) {
      const kept = await setOf(emulator);
      const blobs = db.transaction("blobs").objectStore("blobs");
      // Every read asked at once, in one transaction, so it cannot end between them.
      const read = await Promise.all(kept.map((e) => Promise.all([done(blobs.get(e.module)), done(blobs.get(e.index))])));
      // Each with whether its bytes are still their labels: the admission word decides on that (machine-worker.mjs).
      return read.flatMap(([module, index], i) => (module && index ? [{ module, index, matches: labelOf(module) === kept[i].module && labelOf(index) === kept[i].index }] : []));
    },
  });
}
