// A machine's /workspace and the holospace's workspace, kept as one folder.
//
// The guest mounts the emulator's shared folder at /workspace (9p); it lives in the machine's memory, so on its own
// it is gone when the page is. Linked here, it is the holospace's own workspace (workspace.mjs: the folder the IDE,
// the Prism shell and the agent work in, kept in this browser): what Linux writes there is kept, and what the IDE
// saves is there for Linux, as a computer's shared folder is.
//
// linkWorkspace({ guest, host }) syncs the two every `every` ms, by three-way comparison with what both held after the
// last pass: a file changed on one side since then is copied to the other, one made on one side is made on the other,
// one deleted on one side (and unchanged on the other) is deleted on the other, and one changed on both is taken from
// the guest, whose writes are the newer kind. Only files are synced (a folder comes with its files); a file larger than
// `fileLimit`, or files past `totalLimit` in all, are left where they are, and the pass says so in its status.
//
//   guest: { list(path) → [{ name, dir, size }] | null, read(path) → bytes | undefined, write(path, bytes), remove(path) }
//   host:  the workspace provider (readDirectory, readFile, writeFiles, delete)
//
// Gives { pass(), stop(), status() }: pass() runs one now (and settles when it is done), stop() ends the timer.
//
// `admit(path)`: whether a file the guest made or changed may be copied into the holospace's workspace (true), or the
// word that refuses it. A Prism project's tree changes only through the agent's branch or the person's own hand, so a
// file the machine writes there stays in the machine (the source word, HK-71, principal machine; decision B16): the
// status lists it under `outside`, and nothing of it is copied by the timer.

import { TASKS } from "./machine-tasks.mjs";

const MiB = 1024 * 1024;

/** Every file under `root` on one side: path → size. Folders are walked; their own entries are not kept. */
async function filesOf(list, root = "") {
  const out = new Map();
  const walk = async (dir) => {
    const entries = (await list(dir)) ?? [];
    for (const { name, dir: isDir, size } of entries) {
      const path = dir ? `${dir}/${name}` : name;
      // The agent's task channel (machine-tasks.mjs) is the machine's own, never the person's files.
      if (path === TASKS) continue;
      if (isDir) await walk(path);
      else out.set(path, size ?? 0);
    }
  };
  await walk(root);
  return out;
}

/** A short, stable digest of bytes for comparing passes (FNV-1a over the bytes, and their length). */
export function digestOf(bytes) {
  let h = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i++) { h ^= bytes[i]; h = Math.imul(h, 0x01000193) >>> 0; }
  return `${bytes.length}:${h.toString(16)}`;
}

const equal = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);

export function linkWorkspace({ guest, host, every = 2000, fileLimit = 16 * MiB, totalLimit = 64 * MiB, onError = () => {}, admit = async () => true }) {
  // What both sides held after the last pass: path → digest.
  let last = new Map();
  // The guest's file sizes at the last pass, and how often a pass reads every guest file whatever its size (30 s).
  let sizes = new Map();
  const fullEvery = Math.max(1, Math.round(30_000 / every));
  let timer = null;
  let running = null;
  const state = { passes: 0, copiedIn: 0, copiedOut: 0, deleted: 0, skipped: [], outside: [], error: null };

  const hostList = async (path) => {
    try { return await host.readDirectory(path); } catch (error) { if (error?.code === "fs.absent") return null; throw error; }
  };

  async function once() {
    const [inGuest, inHost] = await Promise.all([filesOf((p) => guest.list(p)), filesOf(hostList)]);
    const full = state.passes % fullEvery === 0;
    const seen = new Map();
    const skipped = [];
    const outside = new Map();
    // A file of the guest's that would reach the workspace: copied only when admitted; else left in the machine.
    const out = async (path, bytes) => {
      const said = await admit(path);
      if (said === true) { toHost.set(path, bytes); state.copiedOut++; return true; }
      outside.set(path, String(said));
      return false;
    };
    let total = 0;
    let reads = 0;
    const paths = [...new Set([...inGuest.keys(), ...inHost.keys(), ...last.keys()])].sort();
    const now = new Map();
    const toHost = new Map();
    for (const path of paths) {
      const gSize = inGuest.get(path);
      const hSize = inHost.get(path);
      if ((gSize ?? 0) > fileLimit || (hSize ?? 0) > fileLimit || total > totalLimit) { skipped.push(path); if (last.has(path)) now.set(path, last.get(path)); continue; }
      const was = last.get(path);
      // Reading the guest's files is what costs: every read is a trip into the machine's worker (and, for a page
      // attached to another page's machine, over a channel). Between full passes a guest file is read only when it is
      // new or its size changed; one of the same size is taken as it was (a same-size edit is seen at the next full pass).
      const guestSame = !full && gSize !== undefined && was !== undefined && sizes.get(path) === gSize;
      const read = gSize === undefined || guestSame ? undefined : (reads++, await guest.read(path));
      const g = guestSame ? null : read;
      const h = hSize === undefined ? undefined : await host.readFile(path).catch((error) => (error?.code === "fs.absent" ? undefined : Promise.reject(error)));
      total += Math.max(g?.length ?? 0, h?.length ?? 0);
      const gd = guestSame ? was : g === undefined ? undefined : digestOf(g);
      const hd = h === undefined ? undefined : digestOf(h);
      if (gSize !== undefined) seen.set(path, gSize);
      if (g !== undefined && h !== undefined) {
        if (gd === hd && (g === null || equal(g, h))) { now.set(path, gd); continue; }
        // Changed on one side: that side's. Changed on both, or new on both: the guest's.
        if (gd === was) { await guest.write(path, h); state.copiedIn++; now.set(path, hd); }
        else if (await out(path, g)) now.set(path, gd);
        else if (was !== undefined) now.set(path, was);
      } else if (g !== undefined) {
        // Only in the guest: new there, or deleted from the workspace since the last pass (and unchanged in the guest).
        if (was !== undefined && gd === was) { await guest.remove(path); state.deleted++; }
        else if (await out(path, g)) now.set(path, gd);
      } else if (h !== undefined) {
        if (was !== undefined && hd === was) { await host.delete(path).catch(() => {}); state.deleted++; }
        else { await guest.write(path, h); state.copiedIn++; now.set(path, hd); }
      }
    }
    if (toHost.size) await host.writeFiles(toHost);
    last = now;
    sizes = seen;
    state.guestReads = (state.guestReads ?? 0) + reads;
    state.passes++;
    state.skipped = skipped.slice(0, 20);
    state.outside = [...outside].slice(0, 20).map(([path, said]) => ({ path, said }));
    state.error = null;
  }

  const pass = () => {
    running ??= once().catch((error) => { state.error = String(error?.message ?? error); onError(error); }).finally(() => { running = null; });
    return running;
  };
  const tick = async () => { await pass(); if (timer !== null) timer = setTimeout(tick, every); };
  timer = setTimeout(tick, 0);
  return {
    pass,
    stop: () => { if (timer !== null) clearTimeout(timer); timer = null; },
    status: () => ({ ...state, files: last.size }),
  };
}
