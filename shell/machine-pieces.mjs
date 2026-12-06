// The pieces of a machine resumed by name (holospace/machine/2), for the machine's worker.
//
// The emulator resumes from a manifest and reads nothing of RAM or the disk until the guest reaches it:
// it asks for each 4 KiB RAM page and each 4 KiB disk block by its BLAKE3 name, synchronously, and
// takes it only if it is what the name names. This module answers those asks. A page of the guest's page
// cache and the disk block it was read from are one name, so one piece.
//
// The pieces are published in packs, each named by BLAKE3: the hot pack, the pieces the machine reached
// idling at its prompt when it was built, in the order it reached them, with a list of their digests; the
// warm pack, likewise, the further pieces its first commands reached; and the cold packs, every other piece in the order the emulator lists names (RAM pages by index, then
// disk blocks), a fixed number to a pack. That order is derived here from the emulator's own list, so which
// pack holds a piece, and where, needs no index of its own.
//
// Every piece this browser already holds is taken from its store (machine-store.mjs: one copy per label, whatever
// machine or pack it came from), and every piece fetched is put there. So a second visit, a second machine sharing
// pieces with the first, or a machine waking from its own sleep fetches only what it has never had.
//
// The hot pack is fetched before the machine runs, unless the store holds all of it. The warm pack is fetched as soon
// as it does, and then the cold packs that hold RAM, in order, in the background and their pages pushed into the
// machine ahead of need: of each pack only the runs of pieces the store lacks, or the whole pack when it lacks most.
// A piece the machine asks for before its pack has arrived is fetched on the spot: a Range request for its bytes
// alone, or its whole pack where the server ignores ranges. Disk blocks are fetched only when the guest reads them.
// With no store (a browser without a worker's synchronous OPFS), every pack is kept in the Cache API under its
// address instead, as before.

const SIZE = 4096;
// How many pieces a piece asked for early brings with it: the warm pack's, then a cold pack's.
const AHEAD_WARM = 128;
// 64 pieces (256 KiB) a time from a cold pack: a public gateway limits requests, not bytes.
const AHEAD_COLD = 64;
// What of a pack is fetched is the agent kernel's word (HK-99 `pack`, <lacking> <store>): the page asks it every
// request when the machine starts and hands its answers here (`plan.pack`). A page with no kernel uses this table,
// which test/machine-plan.test.mjs holds to the built kernel's answers, request by request.
export const PACK_WORD = Object.freeze({ "none kept": "held", "some kept": "ranges", "most kept": "whole", "none none": "held", "some none": "whole", "most none": "whole" });
export const PACK_REQUESTS = Object.freeze(Object.keys(PACK_WORD));
const hex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
const CACHE = "holospace-machine-pieces";

/**
 * `named`: the record's `named` part. `from`: the folder serving each object under the 64 hex of its label, or
 * several such folders (IPFS gateways, a site's own copy), tried in turn when one refuses or lacks an object.
 * `fetched`: packs the page fetched already (label → ArrayBuffer), checked against their labels.
 * `store`: the browser's pieces by label (machine-store.mjs openPieceStore), or null.
 * `unpack(bytes)`: gunzip, for a hot pack the store does not hold, published gzipped (`named.hot.gz`).
 * Gives { piece(label), learn(names), hot(), stream(provide), stats }.
 */
export function machinePieces(named, from, fetched = {}, { store = null, unpack = null, plan = null } = {}) {
  const packWord = plan?.pack ?? PACK_WORD;
  const have = new Map(); // label → bytes, for pieces asked before or while streaming
  const pages = new Map(); // label → [page index]
  const where = new Map(); // label → { pack, offset, size }
  const inPack = new Map(); // pack label → its pieces' labels, in order
  const packs = new Map(Object.entries(fetched).map(([l, b]) => [l, new Uint8Array(b)])); // pack label → bytes, a pack held whole
  const stats = { hotBytes: 0, streamedBytes: 0, demanded: 0, demandedBytes: 0, demandedMs: 0, cacheHits: 0, stored: 0, fromStore: 0, packsSkipped: 0, rangeBytes: 0 };
  let order = [];
  let hotList = [];
  let warmList = [];
  const places = [].concat(from);
  const url = (label, at = 0) => new URL(label.slice(7), places[at % places.length]).href;
  // An answer worth waiting out or taking elsewhere: refused for load (429, 5xx), absent there (404), or no
  // answer the page may read (status 0: a refusal without a CORS header, or the network).
  const retry = (status) => status === 0 || status === 404 || status === 429 || status >= 500;
  const opened = performance.now();
  /** A piece as it arrives: kept by its label, once. */
  const keep = (label, bytes) => { if (store && store.put(label, bytes)) stats.stored++; };
  /** A piece already in this browser. */
  const local = (label) => {
    const bytes = store?.get(label);
    if (bytes) stats.fromStore++;
    return bytes;
  };

  /** One object by its label, asked of each place in turn; `range` "a-b" asks for those bytes alone. */
  async function fetchFrom(label, range = null) {
    // A refusal (see `retry`) sends the request to the next place at once; once every place has refused,
    // it waits as long as the last asked (Retry-After), else twice as long each round from 1 s, for six rounds.
    let response = null;
    let failed = null;
    for (let attempt = 0; attempt < 6 * places.length; attempt++) {
      failed = null;
      response = await fetch(url(label, attempt), range ? { headers: { Range: `bytes=${range}` } } : {}).catch((error) => { failed = error; return null; });
      if (response?.ok || (response && !retry(response.status))) break;
      if ((attempt + 1) % places.length !== 0) continue;
      const after = Number(response?.headers.get("retry-after"));
      const round = (attempt + 1) / places.length;
      await new Promise((done) => setTimeout(done, after > 0 ? Math.min(after * 1000, 60_000) : 1000 * 2 ** (round - 1)));
    }
    if (!response) throw failed;
    if (!response.ok) throw new Error(`${response.url} answered ${response.status}`);
    return { status: response.status, bytes: new Uint8Array(await response.arrayBuffer()) };
  }

  async function fetchPack(label) {
    if (packs.has(label)) return packs.get(label);
    // With a store, the pieces are kept there, one copy each: a pack is not kept a second time beside them.
    const cache = !store && typeof caches !== "undefined" ? await caches.open(CACHE).catch(() => null) : null;
    const hit = cache ? await cache.match(url(label)) : null;
    let bytes;
    if (hit) {
      stats.cacheHits++;
      bytes = new Uint8Array(await hit.arrayBuffer());
    } else {
      bytes = (await fetchFrom(label)).bytes;
      if (cache) await cache.put(url(label), new Response(bytes)).catch(() => {});
    }
    packs.set(label, bytes);
    return bytes;
  }

  /** The emulator's list of names: 37 bytes each, kind, index (u32), BLAKE3 digest. */
  // Every label the running machine names (the first list learned), for a store read ahead whole (`preload`).
  let running = null;
  function learn(names) {
    const seen = new Set();
    running ??= seen;
    for (let o = 0; o < names.length; o += 37) {
      const kind = names[o];
      const index = names[o + 1] | (names[o + 2] << 8) | (names[o + 3] << 16) | (names[o + 4] * 2 ** 24);
      const label = `blake3:${hex(names.subarray(o + 5, o + 37))}`;
      if (kind === 0) {
        if (!pages.has(label)) pages.set(label, []);
        pages.get(label).push(index);
      }
      if (!seen.has(label)) {
        seen.add(label);
        order.push(label);
      }
    }
  }
  /**
   * Where the published machine keeps each piece, from its own list of names (`published`, its manifest's), when the
   * machine that runs is another one (a machine woken from its own sleep): its pieces are mostly the published ones,
   * and are found in the published packs. The RAM pages to push are still the running machine's (`learn`).
   */
  function placeBy(published) {
    const runningPages = new Map(pages);
    pages.clear();
    order = [];
    learn(published);
    pages.clear();
    for (const [label, indices] of runningPages) pages.set(label, indices);
  }

  /**
   * The hot pack's list, the warm pack's, and the hot pack itself when the store lacks any of it: begun as soon as the
   * worker has the record, so their fetch overlaps the emulator's load.
   */
  let begun = null;
  function begin() {
    begun ??= (async () => {
      const [index, warmIndex] = await Promise.all([fetchPack(named.hot.index), named.warm ? fetchPack(named.warm.index) : new Uint8Array(0)]);
      packs.delete(named.hot.index);
      packs.delete(named.warm?.index);
      const listed = [];
      for (let o = 0; o < index.length; o += 32) listed.push(`blake3:${hex(index.subarray(o, o + 32))}`);
      let pack = packs.get(named.hot.pack) ?? null;
      // Held already: read ahead from the store (IndexedDB answers only asynchronously), not fetched.
      const held = !pack && store && listed.every((l) => store.has(l)) ? await store.getMany(listed) : null;
      if (held) stats.fromStore += held.size;
      if (!pack && !(held && held.size === listed.length)) {
        const packed = named.hot.gz ? await fetchPack(named.hot.gz) : await fetchPack(named.hot.pack);
        packs.delete(named.hot.gz);
        pack = named.hot.gz ? await unpack(packed) : packed;
      }
      return { index, warmIndex, pack, held };
    })();
    return begun;
  }

  /** The hot pack and its list, before the machine runs; then where every warm and cold piece is. */
  async function hot() {
    const { index, warmIndex, pack, held } = await begin();
    warmList = [];
    for (let o = 0; o < warmIndex.length; o += 32) warmList.push(`blake3:${hex(warmIndex.subarray(o, o + 32))}`);
    warmList.forEach((label, i) => where.set(label, { pack: named.warm.pack, offset: i * SIZE, size: SIZE }));
    if (named.warm) inPack.set(named.warm.pack, warmList);
    hotList = [];
    for (let o = 0; o < index.length; o += 32) hotList.push(`blake3:${hex(index.subarray(o, o + 32))}`);
    let at = 0;
    for (const label of hotList) {
      if (pack) { const bytes = pack.subarray(at, at + SIZE); have.set(label, bytes); keep(label, bytes); }
      else have.set(label, held.get(label));
      at += SIZE;
    }
    stats.hotBytes = pack ? pack.length : 0;
    stats.warmBytes = warmList.length * SIZE;
    packs.delete(named.hot.pack);
    const hotSet = new Set([...hotList, ...warmList]);
    const cold = order.filter((l) => !hotSet.has(l));
    for (let p = 0; p * named.perPack < cold.length; p++) {
      let offset = 0;
      const members = cold.slice(p * named.perPack, (p + 1) * named.perPack);
      inPack.set(named.cold[p], members);
      for (const label of members) {
        where.set(label, { pack: named.cold[p], offset, size: SIZE });
        offset += SIZE;
      }
    }
    return hotList.filter((l) => pages.has(l));
  }

  /** A piece the machine asks for now. */
  function piece(label) {
    const held = have.get(label);
    if (held) return held;
    const mine = local(label);
    if (mine) return mine;
    const w = where.get(label);
    if (!w) return undefined;
    const whole = packs.get(w.pack);
    if (whole) return whole.subarray(w.offset, w.offset + w.size);
    stats.demanded++;
    const asked = performance.now();
    const members = inPack.get(w.pack) ?? [label];
    const first = w.offset / SIZE;
    // What comes with it: the pieces after it in its pack, up to the first the store already holds.
    let ahead = members.slice(first, first + (w.pack === named.warm?.pack ? AHEAD_WARM : AHEAD_COLD));
    if (store) { const stop = ahead.findIndex((l, i) => i > 0 && store.has(l)); if (stop > 0) ahead = ahead.slice(0, stop); }
    // Fetched at once: the machine waits for it. A refusal (see `retry`; a busy gateway's may carry no CORS
    // header, which the browser reports as status 0) sends it to the next place at once; once every place has
    // refused, it pauses, 250 ms doubling, for seven rounds (about 16 s each place). The pause spins: this
    // thread cannot sleep, and the machine it runs is stalled on this page anyway.
    let x;
    for (let attempt = 0; attempt < 7 * places.length; attempt++) {
      x = new XMLHttpRequest();
      x.open("GET", url(w.pack, attempt), false);
      x.responseType = "arraybuffer";
      x.setRequestHeader("Range", `bytes=${w.offset}-${w.offset + ahead.length * SIZE - 1}`);
      try { x.send(); } catch { /* a network error: status 0, tried again */ }
      if (!retry(x.status)) break;
      stats.retries = (stats.retries ?? 0) + 1;
      if ((attempt + 1) % places.length !== 0) continue;
      const until = performance.now() + 250 * 2 ** ((attempt + 1) / places.length - 1);
      while (performance.now() < until) { /* waiting out the gateways */ }
    }
    // The machine stood still meanwhile: time its run is charged that its instructions are not.
    stats.demandedMs += Math.round(performance.now() - asked);
    if (x.status === 206) {
      const bytes = new Uint8Array(x.response);
      stats.demandedBytes += bytes.length;
      ahead.forEach((l, i) => { if (!have.has(l) && (i + 1) * SIZE <= bytes.length) { const b = bytes.subarray(i * SIZE, (i + 1) * SIZE); have.set(l, b); keep(l, b); } });
      return have.get(label);
    }
    if (x.status === 200) {
      const all = new Uint8Array(x.response);
      stats.demandedBytes += all.length;
      packs.set(w.pack, all);
      return all.subarray(w.offset, w.offset + w.size);
    }
    return undefined;
  }

  /**
   * Of one pack, the pieces this machine still needs, as bytes by label: none fetched when the store holds them all,
   * only the runs it lacks when it lacks few, else the whole pack. `wanted(label)`: whether a piece is needed here.
   */
  async function piecesOf(label, wanted) {
    const members = inPack.get(label) ?? [];
    const out = new Map();
    const missing = [];
    // What the store holds of it, read ahead in one go (a batch at a time where the store is IndexedDB).
    const held = store ? await store.getMany(members.filter((l) => wanted(l) && store.has(l))) : new Map();
    members.forEach((l, i) => {
      if (!wanted(l)) return;
      const mine = held.get(l);
      if (mine) { out.set(l, mine); stats.fromStore++; } else missing.push(i);
    });
    // The word's facts: how much of the pack is lacking (none, at most half, more than half) and whether pieces are kept.
    const lacking = missing.length === 0 ? "none" : missing.length * 2 > members.length ? "most" : "some";
    const answer = packWord[`${lacking} ${store ? "kept" : "none"}`];
    if (answer === "held" || answer === undefined) { if (missing.length === 0) stats.packsSkipped++; else stats.packsRefused = (stats.packsRefused ?? 0) + 1; return out; }
    const take = (bytes, i0) => { for (let i = 0; i * SIZE < bytes.length; i++) { const l = members[i0 + i]; if (l === undefined) break; const b = bytes.subarray(i * SIZE, (i + 1) * SIZE); keep(l, b); if (wanted(l)) out.set(l, b); } };
    if (answer === "whole") {
      const bytes = await fetchPack(label);
      stats.streamedBytes += bytes.length;
      take(bytes, 0);
      packs.delete(label);
      return out;
    }
    // Runs of consecutive pieces the store lacks, each one Range request.
    for (let k = 0; k < missing.length;) {
      let end = k;
      while (end + 1 < missing.length && missing[end + 1] === missing[end] + 1 && end - k < 255) end++;
      const from = missing[k] * SIZE;
      const { status, bytes } = await fetchFrom(label, `${from}-${(missing[end] + 1) * SIZE - 1}`);
      stats.rangeBytes += bytes.length;
      stats.streamedBytes += bytes.length;
      // A server that ignores the range sends the whole pack: then the rest of this pack is in hand.
      if (status === 200) { take(bytes, 0); break; }
      take(bytes, missing[k]);
      k = end + 1;
    }
    return out;
  }

  /**
   * Fetch the warm pack, then the cold packs that hold RAM, in order, and push their pages:
   * `provide(index, bytes)`. The warm pack's disk blocks are kept for when the guest reads them.
   * `between()` is awaited after each pack, so the machine keeps running meanwhile.
   */
  async function stream(provide, between = async () => {}) {
    const ramPacks = [...new Set([...where.entries()].filter(([l]) => pages.has(l)).map(([, w]) => w.pack))];
    const first = named.warm ? [named.warm.pack, ...ramPacks.filter((p) => p !== named.warm.pack)] : ramPacks;
    for (const label of first) {
      const warm = label === named.warm?.pack;
      const got = await piecesOf(label, (l) => pages.has(l) || warm);
      if (warm) stats.warmAt = Math.round(performance.now() - opened);
      for (const [l, piece] of got) {
        if (pages.has(l)) for (const index of pages.get(l)) provide(index, piece);
        else if (warm) have.set(l, piece);
      }
      await between();
    }
    await store?.flush();
  }

  /**
   * Before a sleep: every disk block the store lacks, fetched pack by pack, `parallel` at a time, into the store. The
   * emulator's named suspend reads each block it does not hold to name it (hologram-compute's sink cannot ask whether
   * the page holds a piece), and one at a time, synchronously, that was 309 MB in 1,184 requests and 514 s for Debian.
   * Fetched ahead, the suspend reads them from the store. Once in this browser, never again.
   */
  async function prefetchDisk({ parallel = 4 } = {}) {
    if (!store) return { packs: 0 };
    const wanted = (l) => !pages.has(l) && !have.has(l);
    const lacking = [...new Set([...where.entries()].filter(([l]) => wanted(l) && !store.has(l)).map(([, w]) => w.pack))];
    let next = 0;
    const one = async () => { while (next < lacking.length) { const label = lacking[next++]; await piecesOf(label, wanted); } };
    await Promise.all(Array.from({ length: Math.min(parallel, lacking.length) }, one));
    // What the guest read before (held in memory as it came) is kept too.
    for (const [l, b] of have) if (b?.length === SIZE) keep(l, b);
    await store.flush();
    // A store that answers only asynchronously (IndexedDB) cannot answer the suspend's synchronous asks: the disk blocks
    // are read into memory first, for the suspend alone (about 300 MB for Debian), else each would be fetched again.
    if (store.backing === "indexeddb") {
      // Every held label, RAM pages too: a page of the guest's page cache and the block it was read from are one piece,
      // and the suspend asks for it as a block (skipping them left 9,422 asks to the network, 1,850 s in WebKit).
      const disk = [...where.keys()].filter((l) => !have.has(l) && store.has(l));
      for (let i = 0; i < disk.length; i += 4096) for (const [l, b] of await store.getMany(disk.slice(i, i + 4096))) have.set(l, b);
    }
    return { packs: lacking.length };
  }

  /**
   * Where the store answers only asynchronously (IndexedDB), every piece of the running machine it holds is read into
   * memory before the machine runs: the emulator's asks are synchronous, and each one the store cannot answer then would
   * go to the network. IndexedDB reads are quick (75,000 pieces in 5.5 s in WebKit); the cost is memory, about the
   * machine's size. With the private file system nothing is read ahead.
   */
  async function preload() {
    if (store?.backing !== "indexeddb" || !running) return { pieces: 0 };
    const t0 = performance.now();
    const wanted = [...running].filter((l) => !have.has(l) && store.has(l));
    for (let i = 0; i < wanted.length; i += 4096) for (const [l, b] of await store.getMany(wanted.slice(i, i + 4096))) have.set(l, b);
    stats.preloaded = wanted.length;
    stats.preloadMs = Math.round(performance.now() - t0);
    return { pieces: wanted.length };
  }

  return { piece, learn, placeBy, begin, hot, stream, prefetchDisk, preload, stats, keep, pagesOf: (label) => pages.get(label) ?? [], haveOf: (label) => have.get(label) };
}
