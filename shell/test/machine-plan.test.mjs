// The machine's plan (docs/LINUX-VM-SPEED.md step 6): the pack word (HK-99) and the store's admission word, as the
// shell runs them (the pinned kernels), and the tables the machine's worker falls back on where a page asked no
// kernel, held to the kernels' own answers on every request the worker can make. Also the kept compiled code
// (machine-compiled.mjs): kept by label, newest first, within its budget, and read back with whether it matches.
import assert from "node:assert/strict";
import test from "node:test";
import { json, kernels } from "./helpers.mjs";
import { FIELDS } from "../agent-kernel.mjs";
import { PACK_REQUESTS, PACK_WORD } from "../machine-pieces.mjs";
import { ADMISSION_REQUESTS, machinePlan } from "../machine-app.mjs";
import { openCompiled } from "../machine-compiled.mjs";
import { labelOf } from "../store.mjs";

const pack = await json("./specs/pack.json");

test("pack: the kernel answers every request as the worker's table does, and each example as stated", async () => {
  assert.deepEqual(FIELDS.pack, pack.fields.map((f) => f.name));
  const all = [];
  for (const lacking of ["none", "some", "most"]) for (const store of ["kept", "none"]) all.push(`${lacking} ${store}`);
  assert.deepEqual([...PACK_REQUESTS].sort(), all.sort(), "the worker asks every request there is");
  for (const line of all) assert.equal(await kernels.pack.decide(line), PACK_WORD[line], line);
  for (const e of pack.examples) assert.equal(await kernels.pack.decide(e.request), e.response, e.request);
  for (const bad of ["", "none", "none kept more", "half kept", "none Kept"]) assert.equal(await kernels.pack.decide(bad), "invalid", JSON.stringify(bad));
});

test("pack: nothing held is fetched again, and nothing is fetched in part where nothing keeps its parts", async () => {
  for (const store of ["kept", "none"]) assert.equal(await kernels.pack.decide(`none ${store}`), "held");
  for (const lacking of ["some", "most"]) assert.equal(await kernels.pack.decide(`${lacking} none`), "whole");
});

test("the plan the page hands the worker is the kernels' answers, and the admission word refuses bytes that are not their label", async () => {
  const plan = await machinePlan(kernels);
  assert.deepEqual(plan.pack, PACK_WORD);
  assert.deepEqual(Object.keys(plan.admission), [...ADMISSION_REQUESTS]);
  assert.equal(plan.admission["matches blake3 runtime none"], "accept");
  assert.notEqual(plan.admission["differs blake3 runtime none"], "accept");
  assert.equal(await machinePlan(null), null, "no kernels, no plan: the worker uses its tables");
});

/** A small IndexedDB for Node: enough of it for machine-compiled.mjs (one database, two stores, get/put/delete). */
function memoryIndexedDB() {
  const dbs = new Map();
  const request = (run) => { const r = {}; queueMicrotask(() => { try { r.result = run(); r.onsuccess?.(); } catch (error) { r.error = error; r.onerror?.(); } }); return r; };
  return {
    open(name) {
      const r = {};
      queueMicrotask(() => {
        const fresh = !dbs.has(name);
        if (fresh) dbs.set(name, new Map());
        const stores = dbs.get(name);
        const db = {
          createObjectStore: (s) => stores.set(s, new Map()),
          transaction(names) {
            const tx = { objectStore: (s) => ({ get: (k) => request(() => stores.get(s).get(k)), put: (v, k) => request(() => { stores.get(s).set(k, v); }), delete: (k) => request(() => { stores.get(s).delete(k); }) }) };
            setTimeout(() => tx.oncomplete?.(), 0);
            return tx;
          },
          blobCount: () => stores.get("blobs").size,
        };
        r.result = db;
        if (fresh) r.onupgradeneeded?.();
        r.onsuccess?.();
      });
      return r;
    },
  };
}

test("compiled code: kept by label under the emulator's label, newest first, within its budget, read back with whether it matches", async () => {
  const indexedDB = memoryIndexedDB();
  const store = await openCompiled({ indexedDB, keep: { modules: 2, bytes: 1 << 20 } });
  const made = (n) => [new Uint8Array(1000).fill(n), new Uint8Array(10).fill(n)];
  assert.equal((await store.keep("blake3:emu", ...made(1))).length, 1);
  assert.equal((await store.keep("blake3:emu", ...made(2))).length, 2);
  const kept = await store.keep("blake3:emu", ...made(3));
  assert.deepEqual(kept.map((e) => e.module), [labelOf(made(3)[0]), labelOf(made(2)[0])], "the newest two, the oldest dropped");
  const back = await store.load("blake3:emu");
  assert.deepEqual(back.map((e) => [e.module[0], e.matches]), [[3, true], [2, true]]);
  assert.deepEqual(await store.load("blake3:another-emulator"), [], "a new emulator starts with nothing");
  // A module over the budget alone is still kept (the newest always is); older ones go.
  const big = [new Uint8Array(2 << 20), new Uint8Array(4)];
  assert.deepEqual((await store.keep("blake3:emu", ...big)).map((e) => e.module), [labelOf(big[0])]);
});
