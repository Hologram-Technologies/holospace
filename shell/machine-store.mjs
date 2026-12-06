// Every piece of every machine this browser has met, kept once by its BLAKE3 label (docs/Q-BOT-PHASE2.md).
//
// A machine resumed by name asks for 4 KiB pieces, RAM pages and disk blocks, each by the BLAKE3 digest of its bytes,
// synchronously (machine-pieces.mjs). A piece is the same bytes whichever machine, pack or visit it came from: Debian
// and Debian's desktop share 73,727 of them, and a machine put to sleep shares nearly all of its own with the one it
// woke from. So the store is keyed by the label alone. A piece fetched once, or made once by a sleep, is never fetched
// again, here or by another machine.
//
// It lives in the origin's private file system (OPFS), in this worker, opened with synchronous access handles, because
// the emulator's ask cannot wait: two files, `pieces` (4096 bytes each, appended) and `labels` (the 32-byte digest of
// piece i at 32 i). The index is read into memory when the store opens. Nothing here trusts what it reads: the emulator
// takes a piece only if its bytes are the digest it asked for (resumeLazy, providePage), and a piece it refuses is
// fetched again from the machine's places.
//
// A worker with no synchronous access handle (Playwright's WebKit on Windows has no private file system at all) keeps
// its pieces in IndexedDB instead (`openIndexedPieceStore`), as backing.mjs falls back for the holospace's own store:
// batches of 1,024 pieces, each batch one record, the labels apart so the index is read without the bytes. IndexedDB
// answers only asynchronously, and the emulator asks synchronously, so there a piece is read ahead of the ask
// (`getMany`, for the hot pack and each pack as it streams) or comes from the batches read last; one asked for
// otherwise is fetched from the machine's places as before. Which backing is used is not a decision about what may
// happen, only where bytes are kept, so no kernel word decides it. A second tab that finds the files held by the first
// gets no store, and the machine fetches as it did before.

const SIZE = 4096;
const DIGEST = 32;
// Pieces are written a batch at a time: two small synchronous writes per piece, on the thread that runs the machine,
// stalled it (Debian woke in 58 s, not 9). 1,024 pieces are 4 MiB, written as one.
const BATCH = 1024;
const hex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
const unhex = (text) => Uint8Array.from(text.match(/../g), (h) => parseInt(h, 16));

/**
 * Gives { has(label), get(label), put(label, bytes), count, bytes, stats } over the store, or null when this browser
 * gives no synchronous access to its private file system.
 */
export async function openPieceStore({ folder = "holospace-pieces", indexed = true } = {}) {
  let pieces, labels;
  try {
    if (typeof navigator?.storage?.getDirectory !== "function") throw new Error("no private file system");
    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle(folder, { create: true });
    const file = async (name) => (await dir.getFileHandle(name, { create: true })).createSyncAccessHandle();
    pieces = await file("pieces");
    labels = await file("labels").catch((error) => { pieces.close(); throw error; });
  } catch {
    return indexed ? openIndexedPieceStore({ name: folder }).catch(() => null) : null;
  }
  const at = new Map(); // 64 hex → index
  // A write cut short (the tab closed mid-append) leaves a label without its whole piece, or the reverse: only whole
  // pairs count, and the files are cut back to them.
  const whole = Math.min(Math.floor(labels.getSize() / DIGEST), Math.floor(pieces.getSize() / SIZE));
  if (whole > 0) {
    const all = new Uint8Array(whole * DIGEST);
    labels.read(all, { at: 0 });
    for (let i = 0; i < whole; i++) at.set(hex(all.subarray(i * DIGEST, (i + 1) * DIGEST)), i);
  }
  labels.truncate(whole * DIGEST);
  pieces.truncate(whole * SIZE);
  let count = whole;
  // Time spent here, on the machine's thread: what the store costs a machine that waits on it.
  const stats = { reads: 0, writes: 0, refused: 0, batches: 0, readMs: 0, writeMs: 0 };
  const key = (label) => (label.startsWith("blake3:") ? label.slice(7) : label);
  // Pieces kept but not written yet: index → bytes, from `written` on.
  let written = whole;
  let pending = [];
  let pendingLabels = [];
  function flush() {
    if (pending.length === 0) return;
    const t0 = performance.now();
    const body = new Uint8Array(pending.length * SIZE);
    const names = new Uint8Array(pending.length * DIGEST);
    pending.forEach((bytes, i) => { body.set(bytes, i * SIZE); names.set(unhex(pendingLabels[i]), i * DIGEST); });
    pieces.write(body, { at: written * SIZE });
    labels.write(names, { at: written * DIGEST });
    written += pending.length;
    pending = [];
    pendingLabels = [];
    stats.batches++;
    stats.writeMs += performance.now() - t0;
  }
  return {
    has: (label) => at.has(key(label)),
    /** The piece's bytes, or undefined. */
    get(label) {
      const i = at.get(key(label));
      if (i === undefined) return undefined;
      if (i >= written) return pending[i - written];
      const t0 = performance.now();
      const bytes = new Uint8Array(SIZE);
      const read = pieces.read(bytes, { at: i * SIZE });
      stats.readMs += performance.now() - t0;
      if (read !== SIZE) return undefined;
      stats.reads++;
      return bytes;
    },
    /** Keep a piece under its label, once. A piece of another size is not a piece. */
    put(label, bytes) {
      const k = key(label);
      if (at.has(k) || bytes?.length !== SIZE || !/^[0-9a-f]{64}$/.test(k)) return false;
      pending.push(bytes.slice());
      pendingLabels.push(k);
      at.set(k, count);
      count++;
      stats.writes++;
      if (pending.length >= BATCH) flush();
      return true;
    },
    /** A piece the emulator refused (its bytes are not its label): forgotten, so it is fetched again. */
    forget(label) { if (at.delete(key(label))) stats.refused++; },
    /** Pieces by label, read now: those the store holds (a Map). */
    async getMany(list) { const out = new Map(); for (const l of list) { const b = this.get(l); if (b) out.set(l, b); } return out; },
    flush() { flush(); pieces.flush(); labels.flush(); },
    backing: "opfs",
    close() { try { flush(); pieces.flush(); labels.flush(); } finally { pieces.close(); labels.close(); } },
    get count() { return count; },
    get bytes() { return count * SIZE; },
    stats,
  };
}

/** IndexedDB, for a worker with no synchronous access handle: the same interface, `get` answering from memory alone. */
export async function openIndexedPieceStore({ name = "holospace-pieces" } = {}) {
  const db = await new Promise((resolve, reject) => {
    const open = indexedDB.open(name, 1);
    open.onupgradeneeded = () => { open.result.createObjectStore("bodies"); open.result.createObjectStore("labels"); };
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
  const done = (request) => new Promise((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
  const at = new Map(); // 64 hex → [batch, slot]
  // Only batches whose bytes and labels were both written count (one transaction writes both).
  const keys = await done(db.transaction("labels").objectStore("labels").getAllKeys());
  let batches = 0;
  for (const batch of keys) {
    const names = new Uint8Array(await done(db.transaction("labels").objectStore("labels").get(batch)));
    for (let i = 0; i * DIGEST < names.length; i++) at.set(hex(names.subarray(i * DIGEST, (i + 1) * DIGEST)), [batch, i]);
    batches = Math.max(batches, batch + 1);
  }
  const stats = { reads: 0, writes: 0, refused: 0, batches: 0, readMs: 0, writeMs: 0, batchReads: 0 };
  const key = (label) => (label.startsWith("blake3:") ? label.slice(7) : label);
  let pending = [];
  let pendingLabels = [];
  // Batches being written, and the last few read: answered from memory while they are.
  const inMemory = new Map(); // batch → Uint8Array of bodies
  const recent = [];
  const RECENT = 8;
  const writing = new Set();
  const remember = (batch, body) => { inMemory.set(batch, body); recent.push(batch); while (recent.length > RECENT) { const old = recent.shift(); if (!recent.includes(old) && ![...writing].some((w) => w.batch === old)) inMemory.delete(old); } };
  function writeBatch() {
    if (pending.length === 0) return;
    const t0 = performance.now();
    const batch = pending.batch;
    const body = new Uint8Array(pending.length * SIZE);
    const names = new Uint8Array(pending.length * DIGEST);
    pending.forEach((bytes, i) => { body.set(bytes, i * SIZE); names.set(unhex(pendingLabels[i]), i * DIGEST); });
    inMemory.set(batch, body);
    const tx = db.transaction(["bodies", "labels"], "readwrite");
    tx.objectStore("bodies").put(body.buffer, batch);
    tx.objectStore("labels").put(names.buffer, batch);
    const job = { batch, done: new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error); }) };
    writing.add(job);
    job.done.finally(() => { writing.delete(job); if (!recent.includes(batch)) inMemory.delete(batch); }).catch(() => {});
    pending = [];
    pendingLabels = [];
    stats.batches++;
    stats.writeMs += performance.now() - t0;
  }
  const slotOf = (label) => at.get(key(label));
  const fromMemory = ([batch, slot]) => {
    if (pending.batch === batch) return pending[slot];
    const body = inMemory.get(batch);
    return body ? body.subarray(slot * SIZE, (slot + 1) * SIZE) : undefined;
  };
  pending.batch = batches;
  return {
    backing: "indexeddb",
    has: (label) => at.has(key(label)),
    /** The piece's bytes when it is in memory (being written, or in a batch read lately); else undefined. */
    get(label) {
      const where = slotOf(label);
      const bytes = where ? fromMemory(where) : undefined;
      if (bytes) stats.reads++;
      return bytes;
    },
    /** Pieces by label, read from IndexedDB batch by batch. */
    async getMany(list) {
      const out = new Map();
      const want = new Map();
      for (const l of list) {
        const where = slotOf(l);
        if (!where) continue;
        const bytes = fromMemory(where);
        if (bytes) { out.set(l, bytes); continue; }
        if (!want.has(where[0])) want.set(where[0], []);
        want.get(where[0]).push([l, where[1]]);
      }
      for (const [batch, wanted] of want) {
        const t0 = performance.now();
        const buffer = await done(db.transaction("bodies").objectStore("bodies").get(batch));
        stats.readMs += performance.now() - t0;
        if (!buffer) continue;
        stats.batchReads++;
        const body = new Uint8Array(buffer);
        remember(batch, body);
        for (const [l, slot] of wanted) { out.set(l, body.subarray(slot * SIZE, (slot + 1) * SIZE)); stats.reads++; }
      }
      return out;
    },
    put(label, bytes) {
      const k = key(label);
      if (at.has(k) || bytes?.length !== SIZE || !/^[0-9a-f]{64}$/.test(k)) return false;
      at.set(k, [pending.batch, pending.length]);
      pending.push(bytes.slice());
      pendingLabels.push(k);
      stats.writes++;
      if (pending.length >= BATCH) { writeBatch(); pending.batch = ++batches; }
      return true;
    },
    forget(label) { if (at.delete(key(label))) stats.refused++; },
    /** Everything kept so far, written: settles once IndexedDB has it. */
    async flush() {
      if (pending.length) { writeBatch(); pending.batch = ++batches; }
      await Promise.all([...writing].map((w) => w.done));
    },
    close() { db.close(); },
    get count() { return at.size; },
    get bytes() { return at.size * SIZE; },
    stats,
  };
}
