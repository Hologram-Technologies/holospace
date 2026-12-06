// A package installer for a holospace's live tree: package.json's dependencies resolved from an npm registry, every
// tarball held to the registry's integrity, laid out in node_modules as Node's own module lookup expects, and written
// as package-lock.json (lockfileVersion 3). It runs the same in a tab and in Node, needs no server of its own (the npm
// registry answers a page across origins), and runs no package's scripts.
//
// Versions are chosen as npm chooses them (npm-pick-manifest): the `latest` tag if it satisfies the range, else the
// greatest version that does. Whether a version satisfies a range, and which of two is greater, is the runtime kernel's
// `semver` word (HK-19, through semver.mjs); this module decides no order itself.
//
// Layout, as npm's: a dependency is found the way Node finds it, from the package that needs it upwards; one found
// that satisfies the range is used; none found is placed at the top (hoisted); one found that does not satisfy is
// placed under the package that needs it. Dependencies are taken a level at a time, names in order, so the layout is
// the same on every run. Peer dependencies are installed (npm 7 and later) unless marked optional. The lockfile keeps
// every platform's optional dependencies, as npm's does; only those for this platform (os, cpu) are written, and an
// optional dependency that cannot be resolved is left out.
//
// Content addressing: each tarball is kept in the store under its BLAKE3 label, with the tag `npm/tarball:<sha512 hex>`
// naming it by the registry's integrity. A package seen before is not fetched again: its tarball comes from the store,
// verified by its label on the way, and is unpacked here (one blob a package, not one a file: a browser's storage
// pays per operation, and unpacking costs less than reading each file back). With a
// package-lock.json whose top level matches package.json, nothing is resolved: every package is taken as the lockfile
// names it, so a repeat install of a lockfile already in the store is a mount.
//
// What it may take is the runtime kernel's, never this module's. Each package is put to HK-22 (`install`) twice:
// before its tarball is fetched (fetch, skip or refuse: is it a registry range, over HTTPS from the registry's own
// host, for this platform) and after its bytes are hashed (take, skip or refuse: do they match the registry's
// integrity). Every path in a tarball is put to HK-21 (`tree`) before anything is written. This module computes the
// facts and acts on the answers.
//
// Refusals carry a code naming the fact the kernel refused: install.spec (not a registry range: git, file, URL,
// alias), install.source (a tarball not over HTTPS, or on another host than the registry), install.platform (a
// required package for another platform), install.integrity (bytes that differ from, or have nothing to be held to);
// and install.version (no version satisfies), install.registry (the registry's own refusal), install.tarball (bytes
// that are not a tarball), tree.refused (a path the tree word refuses).
import { labelOf } from "./store.mjs";

const refuse = (code, message, more = {}) => { throw Object.assign(new Error(message), { code, ...more }); };
const enc = new TextEncoder();
const dec = new TextDecoder();
export const REGISTRY = "https://registry.npmjs.org/";
const ABBREVIATED = "application/vnd.npm.install-v1+json; q=1.0, application/json; q=0.8, */*";

// ---- Bytes: integrity, gzip, tar ----

const hex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
const fromBase64 = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
/**
 * How bytes stand against an SRI string, as HK-22's integrity field states it: sha512 (the registry's sha512 or sha256
 * matches), sha1 (only an old package's sha1, which matches), none (nothing to hold them to) or differs. Gives
 * { integrity, sha512 }, the second the bytes' own SHA-512 in hex, which names them in the store's tags.
 */
export async function integrityOf(bytes, integrity, shasum = null) {
  const digest = async (algorithm) => hex(new Uint8Array(await crypto.subtle.digest(algorithm, bytes)));
  const sha512 = await digest("SHA-512");
  const kinds = String(integrity ?? "").split(/\s+/).filter(Boolean).map((entry) => entry.split("-"));
  const strongest = kinds.find(([kind]) => kind === "sha512") ?? kinds.find(([kind]) => kind === "sha256") ?? kinds.find(([kind]) => kind === "sha1");
  let algorithm, expected;
  if (strongest) [algorithm, expected] = [{ sha512: "SHA-512", sha256: "SHA-256", sha1: "SHA-1" }[strongest[0]], hex(fromBase64(strongest[1].replace(/\?.*$/, "")))];
  else if (/^[0-9a-f]{40}$/.test(shasum ?? "")) [algorithm, expected] = ["SHA-1", shasum];
  else return { integrity: "none", sha512 };
  const got = algorithm === "SHA-512" ? sha512 : await digest(algorithm);
  if (got !== expected) return { integrity: "differs", sha512, detail: `the tarball's ${algorithm} is ${got}, not the ${expected} the registry states` };
  return { integrity: algorithm === "SHA-1" ? "sha1" : "sha512", sha512 };
}

export async function gunzip(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/**
 * The files of a package tarball: [[path, bytes, mode]], the first component of each path (npm's `package/`) taken
 * off. ustar, pax and GNU long names; folders, links and every other kind are not files and are left out, as npm
 * leaves them. Whether each path may be written is the runtime kernel's (HK-21; `tarballEntries`).
 */
export function untar(bytes) {
  const files = [];
  const text = (at, length) => { let end = at; while (end < at + length && bytes[end] !== 0) end += 1; return dec.decode(bytes.subarray(at, end)); };
  const octal = (at, length) => { const t = text(at, length).trim(); return t === "" ? 0 : parseInt(t, 8); };
  let longName = null, paxPath = null;
  for (let at = 0; at + 512 <= bytes.length;) {
    if (bytes.subarray(at, at + 512).every((b) => b === 0)) break;
    const size = octal(at + 124, 12);
    const type = String.fromCharCode(bytes[at + 156] || 48);
    if (!Number.isSafeInteger(size) || size < 0 || at + 512 + size > bytes.length) refuse("install.tarball", "a tar entry runs past the end of the tarball");
    const body = bytes.subarray(at + 512, at + 512 + size);
    const prefix = dec.decode(bytes.subarray(at + 257, at + 263)).startsWith("ustar") ? text(at + 345, 155) : "";
    let name = paxPath ?? longName ?? (prefix ? `${prefix}/${text(at, 100)}` : text(at, 100));
    const mode = octal(at + 100, 8);
    if (type === "x") {
      for (const record of dec.decode(body).split("\n")) { const m = /^\d+ path=(.*)$/.exec(record); if (m) paxPath = m[1]; }
    } else if (type === "L") {
      longName = text(at + 512, size);
    } else {
      paxPath = null; longName = null;
      if (type === "0" || type === "7") {
        const parts = name.replace(/\\/g, "/").split("/").filter((part) => part !== "" && part !== ".");
        parts.shift();
        // A name such as "..", which would lead out of the package, is kept as written: the runtime kernel refuses it
        // (HK-21) before anything of the package is written.
        if (parts.length > 0) files.push([parts.join("/"), body.slice(), mode & 0o777]);
      }
    }
    at += 512 + Math.ceil(size / 512) * 512;
  }
  return files;
}

// ---- Specs and the registry ----

/** A dependency spec's kind, as HK-22's spec field states it: range (from the registry), or other (npm: aliases, git, file, URLs). */
export function specKind(spec) {
  const value = String(spec ?? "").trim();
  // An alias (npm:<name>@<range>) is a registry range of another name, as npm reads it.
  if (aliasOf(value)) return "range";
  return /^(npm:|git[+:]|github:|gitlab:|bitbucket:|file:|link:|workspace:|https?:)/.test(value) || /^[^@\s]+\/[^@\s]+(#.*)?$/.test(value) || value.endsWith(".tgz") ? "other" : "range";
}
/** An alias's package and range ({ name, range }), or null for a spec that is not one. */
export function aliasOf(spec) {
  const m = /^npm:((?:@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*)(?:@(.*))?$/i.exec(String(spec ?? "").trim());
  return m ? { name: m[1], range: (m[2] ?? "").trim() } : null;
}
/** A registry range as semver.mjs reads it; null for a spec that is not one. */
function rangeOf(_name, spec) {
  if (specKind(spec) !== "range") return null;
  const value = aliasOf(spec)?.range ?? String(spec ?? "").trim();
  return value === "" || value === "latest" ? "*" : value;
}
/**
 * Packages whose native binaries no tab can run, each with its WebAssembly build of the same version and the same API.
 * Whether one is installed in its place, under its own name as an npm alias would be (`"esbuild":
 * "npm:esbuild-wasm@<range>"`), is the runtime kernel's substitute word (HK-40): Lean proves it replaces only these, only
 * by their own build, and only when asked for by a plain range. Without the word, every package is installed as itself.
 */
export const SUBSTITUTES = Object.freeze({ esbuild: "esbuild-wasm", rollup: "@rollup/wasm-node" });
/**
 * Packages whose own native part no tab can run but which load its WebAssembly build when it is installed beside them,
 * at their own version: Next.js and its compiler. Whether it is added is the same word (HK-40, "companion"), as is
 * leaving out that native part (Next.js's @next/swc-<platform> packages, "skip").
 */
export const COMPANIONS = Object.freeze({ next: "@next/swc-wasm-nodejs" });
/** Where, in its package's folder, a companion is loaded from: Next.js imports <next>/wasm/@next/swc-wasm-nodejs/wasm.js. */
const COMPANION_HOMES = Object.freeze({ next: "wasm" });
const NATIVE_SWC = /^@next\/swc-(darwin|linux|win32|android|freebsd)-/;
/** A package's name as HK-40's package field states it. */
const packageClass = (name, substitutes, companions) => (Object.hasOwn(substitutes, name) ? name : Object.hasOwn(companions, name) ? "next" : NATIVE_SWC.test(name) ? "nextswc" : "other");
/** Where a tarball is, as HK-22's source field states it, against the registry it was resolved from. */
export function sourceOf(url, registry) {
  let at, base;
  try { at = new URL(url); base = new URL(registry); } catch { return "insecure"; }
  if (at.protocol !== "https:" && !(at.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(at.hostname) && at.host === base.host)) return "insecure";
  return at.host === base.host ? "registry" : "elsewhere";
}
/** The entries of a package's files for HK-21, the package's folder as the tree's root. */
export function tarballEntries(files) {
  const out = [];
  const folders = new Set();
  for (const [path] of files) {
    const parts = path.split("/");
    for (let i = 0; i < parts.length - 1; i += 1) {
      const folder = parts.slice(0, i + 1).join("/");
      if (!folders.has(folder)) { folders.add(folder); out.push({ type: "dir", name: parts[i], depth: i, at: `/${folder}`, root: "/" }); }
    }
    out.push({ type: "file", name: parts.at(-1), depth: parts.length - 1, at: `/${path}`, root: "/" });
  }
  return out;
}

/**
 * `f` again when the network fails (no answer at all: a reset, a timeout), up to three tries with a growing pause, so a
 * slow or flaky connection does not fail an install of hundreds of packages; an answer, any status, is final.
 */
const RETRIES = 3;
async function patient(f, url, init) {
  for (let attempt = 1; ; attempt += 1) {
    try { return await f(url, init); }
    catch (error) {
      if (attempt >= RETRIES || error?.name === "AbortError") throw error;
      await new Promise((resolve) => setTimeout(resolve, 250 * 2 ** attempt));
    }
  }
}

function registryOf(base, fetchOnce) {
  const f = (url, init) => patient(fetchOnce, url, init);
  const packuments = new Map();
  return {
    packument(name) {
      if (!packuments.has(name)) {
        const url = new URL(name.replace("/", "%2f"), base).href;
        const asking = f(url, { headers: { accept: ABBREVIATED } }).then(async (response) => {
          if (response.status === 404) refuse("install.registry", `${name} is not in the registry`, { status: 404 });
          if (!response.ok) refuse("install.registry", `the registry answered ${response.status} for ${name}`, { status: response.status });
          return response.json();
        });
        asking.catch(() => packuments.delete(name));
        packuments.set(name, asking);
      }
      return packuments.get(name);
    },
    async tarball(url) {
      const response = await f(url);
      if (!response.ok) refuse("install.registry", `the registry answered ${response.status} for ${url}`, { status: response.status });
      return new Uint8Array(await response.arrayBuffer());
    },
  };
}

/** Runs `work` over `items`, at most `limit` at a time, keeping order in the results. */
async function pool(items, limit, work) {
  const out = new Array(items.length);
  let next = 0;
  const lane = async () => { for (let i = next++; i < items.length; i = next++) out[i] = await work(items[i], i); };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, lane));
  return out;
}

const parentOf = (location) => { const at = location.lastIndexOf("/node_modules/"); return at < 0 ? "" : location.slice(0, at); };
const childOf = (scope, name) => (scope === "" ? `node_modules/${name}` : `${scope}/node_modules/${name}`);
const platformMatches = (list, value) => {
  if (!Array.isArray(list) || list.length === 0) return true;
  const allowed = list.filter((entry) => !entry.startsWith("!"));
  if (list.includes(`!${value}`)) return false;
  return allowed.length === 0 || allowed.includes(value);
};

// ---- Resolution ----

/**
 * The tree package.json names: { location: { name, version, resolved, integrity, dependencies, bin, ... } }, as a
 * lockfile's `packages`, the root at "". Peers and optional dependencies as npm installs them.
 */
export async function resolveTree(manifest, { semver, decide, registry = REGISTRY, fetch: f = globalThis.fetch.bind(globalThis), platform = { os: "linux", cpu: "x64" }, dev = true, concurrency = 16, substitutes = SUBSTITUTES, companions = COMPANIONS, substitute = null } = {}) {
  if (typeof decide !== "function") refuse("install.decide", "resolving needs the runtime kernel's install word (HK-22)");
  const ask = async (line) => String(await decide(line)).trim();
  const reg = registryOf(registry, f);
  const root = { name: manifest.name, version: manifest.version };
  const tree = new Map([["", root]]);
  const skipped = [];
  // HK-40 has six questions; each is asked of the kernel once per resolve.
  const asked = new Map();
  const judge = (want) => {
    if (typeof substitute !== "function") return "keep";
    const line = `${packageClass(want.name, substitutes, companions)} ${specKind(want.spec) === "range" && !aliasOf(want.spec) ? "range" : "other"}`;
    if (!asked.has(line)) asked.set(line, Promise.resolve(substitute(line)).then((answer) => {
      const a = String(answer).trim();
      if (!["keep", "wasm", "companion", "skip"].includes(a)) refuse("install.substitute", `the runtime kernel answered ${a} to ${line}`, { answer: a });
      return a;
    }));
    return asked.get(line);
  };
  const wants = async (pkg, { top, companion = null }) => {
    const out = [];
    const optional = pkg.optionalDependencies ?? {};
    for (const [name, spec] of Object.entries(pkg.dependencies ?? {})) if (!(name in optional)) out.push({ name, spec, optional: false });
    if (top && dev) for (const [name, spec] of Object.entries(pkg.devDependencies ?? {})) out.push({ name, spec, optional: false, dev: true });
    for (const [name, spec] of Object.entries(optional)) out.push({ name, spec, optional: true });
    const meta = pkg.peerDependenciesMeta ?? {};
    for (const [name, spec] of Object.entries(pkg.peerDependencies ?? {})) if (!meta[name]?.optional && !out.some((d) => d.name === name)) out.push({ name, spec, optional: false, peer: true });
    // HK-40's word for each: a package no tab can run, asked for by a range, is its WebAssembly build of that range under
    // its name ("wasm"); a package that loads its native part's WebAssembly build has that build installed beside it at
    // its own version ("companion", added to its wants below). A native part no tab can run ("skip") is resolved and
    // locked as npm locks another platform's optional package, and left out when the tree is written (install, below).
    for (const want of out) {
      const answer = await judge(want);
      if (answer === "wasm") want.spec = `npm:${substitutes[want.name]}@${want.spec}`;
      else if (answer === "companion") want.companion = companions[want.name];
    }
    if (companion && !out.some((d) => d.name === companion)) out.push({ name: companion, spec: pkg.version, optional: false });
    return out.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  };
  // The kernel's word through semver.mjs. Where it cannot answer (two prereleases of one version), the version found is
  // taken as not satisfying, and another is placed: a second copy, never a wrong one.
  const satisfiesOrEqual = async (version, range) => semver.satisfies(version, range).catch((error) => { if (error.code === "semver.prerelease") return false; throw error; });
  // A version for a range, as npm picks it.
  const pick = async (name, range) => {
    const packument = await reg.packument(name);
    const versions = Object.keys(packument.versions ?? {});
    // An exact version, a prerelease among them, is that version: equality is no question of order. A range over
    // prereleases is the kernel's to order, and HK-19 orders releases only, so it is refused (semver.prerelease).
    const exact = /^=?v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)(?:\+[0-9A-Za-z.-]+)?$/.exec(range.trim());
    if (exact && /-/.test(exact[1])) {
      if (!packument.versions?.[exact[1]]) refuse("install.version", `${name} has no version ${exact[1]}`, { name, range });
      return packument.versions[exact[1]];
    }
    const latest = packument["dist-tags"]?.latest;
    if (latest && versions.includes(latest) && (await semver.satisfies(latest, range))) return packument.versions[latest];
    const best = await semver.maxSatisfying(versions, range);
    if (best === null) refuse("install.version", `no version of ${name} satisfies ${range}`, { name, range });
    return packument.versions[best];
  };
  // Where Node would find `name` from the package at `location`, or null.
  const found = (location, name) => {
    for (let scope = location; ; scope = parentOf(scope)) {
      const at = childOf(scope, name);
      if (tree.has(at)) return at;
      if (scope === "") return null;
    }
  };

  // Where a package goes, as npm places it: as high as it can, from the package that needs it up to the top, or, when a
  // conflicting version is found above, up to just below that one's folder; at a place still free, that hides from no
  // package already placed under it the version it now finds, and from which the package's own peers resolve to
  // versions that satisfy them (or to none yet, to be placed next to it).
  const placeOf = async (from, existing, name, chosen) => {
    const stop = existing === null ? null : parentOf(existing);
    const scopes = [];
    for (let scope = from; ; scope = parentOf(scope)) {
      if (stop !== null && scope === stop) break;
      if (tree.has(childOf(scope, name))) break;
      scopes.push(scope);
      if (scope === "") break;
    }
    for (const scope of scopes.reverse()) {
      if (!(await hidesNothing(scope, name, chosen.version))) continue;
      if (!(await peersFit(chosen, scope))) continue;
      return childOf(scope, name);
    }
    return childOf(from, name);
  };
  const peersFit = async (chosen, scope) => {
    const meta = chosen.peerDependenciesMeta ?? {};
    for (const [peer, range] of Object.entries(chosen.peerDependencies ?? {})) {
      if (meta[peer]?.optional || (chosen.dependencies ?? {})[peer] !== undefined) continue;
      const at = found(scope, peer);
      const wanted = rangeOf(peer, range);
      if (at !== null && wanted !== null && !(await satisfiesOrEqual(tree.get(at).version, wanted))) return false;
    }
    return true;
  };
  const hidesNothing = async (scope, name, version) => {
    const inside = (location) => scope === "" || location === scope || location.startsWith(`${scope}/`);
    for (const [location, entry] of tree) {
      if (!inside(location)) continue;
      const range = entry.dependencies?.[name] ?? entry.optionalDependencies?.[name] ?? entry.peerDependencies?.[name];
      if (range === undefined) continue;
      const now = found(location, name);
      // A package that finds `name` at or below this scope keeps finding it; one that finds it above, or not at all,
      // would find the new one instead, which must then satisfy it.
      if (now !== null && (scope === "" || parentOf(now) === scope || parentOf(now).startsWith(`${scope}/`))) continue;
      const wanted = rangeOf(name, range);
      if (wanted !== null && !(await satisfiesOrEqual(version, wanted))) return false;
    }
    return true;
  };

  let level = [{ location: "", wants: await wants(manifest, { top: true }) }];
  root.dependencies = manifest.dependencies; root.devDependencies = manifest.devDependencies; root.optionalDependencies = manifest.optionalDependencies; root.peerDependencies = manifest.peerDependencies;
  for (const key of Object.keys(root)) if (root[key] === undefined) delete root[key];
  while (level.length > 0) {
    // Every packument this level may need, asked at once.
    await pool([...new Set(level.flatMap((item) => item.wants.map((want) => want.name)))], concurrency, (name) => reg.packument(name).catch(() => null));
    const nextLevel = [];
    for (const { location, wants: list } of level) {
      for (const want of list) {
        // A spec that is not a registry range is HK-22's to skip or refuse before anything is resolved for it.
        if (specKind(want.spec) !== "range") {
          const answer = await ask(`other registry pending here ${want.optional ? "yes" : "no"}`);
          if (answer === "skip") { skipped.push({ name: want.name, spec: want.spec, reason: "not a registry range" }); continue; }
          refuse("install.spec", `${want.name}@${want.spec} is not a version range from the registry; the runtime kernel answered ${answer}`, { answer });
        }
        const range = rangeOf(want.name, want.spec);
        // A peer is met where its dependent is found from: the dependent's parent.
        const from = want.peer ? parentOf(location) : location;
        const existing = found(from, want.name);
        if (existing && (await satisfiesOrEqual(tree.get(existing).version, range))) continue;
        let chosen;
        try {
          chosen = await pick(aliasOf(want.spec)?.name ?? want.name, range);
        } catch (error) {
          if (want.optional) { skipped.push({ name: want.name, spec: want.spec, reason: error.message }); continue; }
          throw error;
        }
        const at = await placeOf(from, existing, want.name, chosen);
        if (tree.has(at)) refuse("install.version", `${want.name} is needed as ${range} and as ${tree.get(at).version} at ${at}`);
        const entry = { name: aliasOf(want.spec)?.name ?? want.name, version: chosen.version, resolved: chosen.dist?.tarball, integrity: chosen.dist?.integrity ?? (chosen.dist?.shasum ? `sha1-${btoa(String.fromCharCode(...chosen.dist.shasum.match(/../g).map((h) => parseInt(h, 16))))}` : undefined) };
        for (const key of ["dependencies", "optionalDependencies", "peerDependencies", "peerDependenciesMeta", "bin", "engines", "os", "cpu", "license", "hasInstallScript", "deprecated"]) if (chosen[key] !== undefined) entry[key] = chosen[key];
        if (want.optional) entry.optional = true;
        if (want.peer) entry.peer = true;
        tree.set(at, entry);
        nextLevel.push({ location: at, wants: await wants(chosen, { top: false, companion: want.companion ?? null }) });
      }
    }
    level = nextLevel;
  }
  return { packages: Object.fromEntries([...tree].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))), skipped };
}

/** The package-lock.json (lockfileVersion 3) of a resolved tree. */
export function lockfileOf(manifest, packages) {
  const out = {};
  for (const [location, entry] of Object.entries(packages)) {
    if (location === "") { out[""] = { name: manifest.name, version: manifest.version, ...pick(entry, ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"]) }; continue; }
    const { name, ...rest } = entry;
    out[location] = { ...(location.endsWith(`node_modules/${name}`) ? {} : { name }), ...pick(rest, ["version", "resolved", "integrity", "dev", "optional", "peer", "license", "dependencies", "optionalDependencies", "peerDependencies", "peerDependenciesMeta", "bin", "engines", "os", "cpu", "hasInstallScript", "deprecated"]) };
  }
  for (const key of Object.keys(out[""])) if (out[""][key] === undefined) delete out[""][key];
  return { name: manifest.name, version: manifest.version, lockfileVersion: 3, requires: true, packages: out };
}
function pick(object, keys) { const out = {}; for (const key of keys) if (object[key] !== undefined) out[key] = object[key]; return out; }

/** Whether a lockfile's top level still says what package.json says, so it can be installed as it stands. */
export function lockfileMatches(manifest, lock) {
  if (lock?.lockfileVersion < 2 || typeof lock?.packages !== "object" || !lock.packages[""]) return false;
  const top = lock.packages[""];
  for (const key of ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"]) {
    const a = manifest[key] ?? {}, b = top[key] ?? {};
    if (Object.keys(a).length !== Object.keys(b).length || Object.entries(a).some(([name, spec]) => b[name] !== spec)) return false;
  }
  return true;
}

// ---- Fetch, verify, keep, lay out ----

/**
 * A package's files, from the store when its integrity was seen before, else fetched and kept there; `after(integrity)`
 * is HK-22's answer once the bytes are hashed (take, skip or refuse). Gives { files, from } or { skipped }.
 */
async function filesOf(entry, { store, reg, after }) {
  const sri = String(entry.integrity ?? "").split(/\s+/).find((part) => part.startsWith("sha512-"));
  const tag = sri ? hex(fromBase64(sri.slice(7))) : null;
  let tarball = null;
  if (store && tag) { const label = await store.getTag("npm/tarball", tag); if (label) tarball = await store.getBlob(label); }
  const fetched = tarball === null;
  if (fetched) tarball = await reg.tarball(entry.resolved);
  // A tarball from the store was held to this sha512 when it was kept, and the store has just verified it by its label.
  const checked = fetched ? await integrityOf(tarball, entry.integrity, null) : { integrity: "sha512", sha512: tag };
  const answer = await after(checked.integrity, entry, checked.detail);
  if (answer !== "take") return { skipped: answer };
  const files = untar(await gunzip(tarball));
  if (store && fetched) {
    const { label } = await store.putBlob(tarball);
    await store.setTag("npm/tarball", checked.sha512, label);
  }
  return { files, from: fetched ? "registry" : "store" };
}

const binsOf = (entry) => (typeof entry.bin === "string" ? { [entry.name.replace(/^@[^/]+\//, "")]: entry.bin } : entry.bin && typeof entry.bin === "object" ? entry.bin : {});

/**
 * Installs into `fs` (vfs.mjs's, or one shaped like it) under `cwd`: node_modules replaced whole, package-lock.json
 * written. `semver` is a resolver over the kernel's word (semver.mjs's semverResolver), `decide` the runtime kernel's
 * install word (HK-22) and `tree` its tree word (HK-21), `store` the shell's store for the cache (optional). Gives { packages, fetched, fromStore, fromLockfile, skipped, scripts, ms }.
 */
export async function install({ fs, cwd = "/", semver, decide, tree, store = null, registry = REGISTRY, fetch: f = globalThis.fetch.bind(globalThis), platform, dev = true, concurrency = 16, substitutes = SUBSTITUTES, companions = COMPANIONS, substitute = null }) {
  const started = Date.now();
  const at = (path) => (cwd === "/" ? `/${path}` : `${cwd}/${path}`);
  const manifest = JSON.parse(fs.readFile(at("package.json"), "utf8"));
  let lock = null;
  try { lock = JSON.parse(fs.readFile(at("package-lock.json"), "utf8")); } catch { /* none */ }
  const fromLockfile = lockfileMatches(manifest, lock);
  let packages, skipped = [];
  if (fromLockfile) packages = Object.fromEntries(Object.entries(lock.packages).map(([location, entry]) => [location, { name: entry.name ?? location.slice(location.lastIndexOf("node_modules/") + 13), ...entry }]));
  else {
    if (!semver) refuse("install.semver", "resolving needs the kernel's semver word; give `semver` (semver.mjs's semverResolver)");
    ({ packages, skipped } = await resolveTree(manifest, { semver, decide, registry, fetch: f, platform, dev, concurrency, substitutes, companions, substitute }));
  }
  if (typeof decide !== "function") refuse("install.decide", "an install needs the runtime kernel's install word (HK-22)");
  if (typeof tree !== "function") refuse("install.decide", "an install needs the runtime kernel's tree word (HK-21)");
  const reg = registryOf(registry, f);
  const here = platform ?? { os: "linux", cpu: "x64" };
  // Each package's facts, as HK-22's fields state them; integrity is pending before the fetch.
  const facts = (entry, integrity) => [entry.resolved ? "range" : "other", entry.resolved ? sourceOf(entry.resolved, registry) : "insecure", integrity, platformMatches(entry.os, here.os) && platformMatches(entry.cpu, here.cpu) ? "here" : "other", entry.optional ? "yes" : "no"];
  const ask = async (entry, integrity) => { const line = facts(entry, integrity).join(" "); return { line, answer: String(await decide(line)).trim() }; };
  const why = ([spec, source, integrity, platform]) => (spec === "other" ? "install.spec" : integrity !== "pending" ? "install.integrity" : source !== "registry" ? "install.source" : platform !== "here" ? "install.platform" : "install.refused");
  const refused = (entry, { line, answer }, detail) => refuse(why(line.split(" ")), `${entry.name}@${entry.version}: the runtime kernel answered ${answer} to "install ${line}"${detail ? ` (${detail})` : ""}`, { answer, line });
  // Before anything is fetched: which packages are, which are left out, and whether the install is refused.
  // A native part no tab can run, which HK-40 leaves out: locked, never fetched.
  const leftOut = new Map();
  const isLeftOut = (entry) => {
    if (typeof substitute !== "function" || packageClass(entry.name, substitutes, companions) !== "nextswc") return false;
    const line = `nextswc ${entry.resolved ? "range" : "other"}`;
    if (!leftOut.has(line)) leftOut.set(line, Promise.resolve(substitute(line)).then((answer) => String(answer).trim() === "skip"));
    return leftOut.get(line);
  };
  const entries = [];
  for (const [location, entry] of Object.entries(packages)) {
    if (location === "" || entry.link || (entry.dev && !dev)) continue;
    if (await isLeftOut(entry)) { skipped.push({ name: entry.name, version: entry.version, reason: "a native binary no tab can run: the runtime kernel answered skip to \"substitute nextswc range\" (HK-40)" }); continue; }
    const before = await ask(entry, "pending");
    if (before.answer === "fetch") entries.push([location, entry]);
    else if (before.answer === "skip") skipped.push({ name: entry.name, version: entry.version, reason: `the runtime kernel answered skip to "install ${before.line}"` });
    else refused(entry, before);
  }
  const after = async (integrity, entry, detail) => {
    const answer = await ask(entry, integrity);
    if (answer.answer === "skip") skipped.push({ name: entry.name, version: entry.version, reason: `the runtime kernel answered skip to "install ${answer.line}"` });
    else if (answer.answer !== "take") refused(entry, answer, detail);
    return answer.answer;
  };
  const fetched = await pool(entries, Math.max(1, concurrency >> 1), ([, entry]) => filesOf(entry, { store, reg, after }));
  const kept = entries.map((entry, i) => [entry, fetched[i]]).filter(([, g]) => !g.skipped);
  // What every package holds is HK-21's to admit, each package's folder its root, before anything is written.
  const { admitEntries } = await import("./tree.mjs");
  for (const [[, entry], g] of kept) {
    try { await admitEntries(tarballEntries(g.files), tree); } catch (error) { error.message = `${entry.name}@${entry.version}: ${error.message}`; throw error; }
  }
  const got = kept.map(([, g]) => g);
  entries.length = 0;
  entries.push(...kept.map(([entry]) => entry));
  // The tree is written only once every package is in hand and verified: a refusal leaves node_modules as it was.
  if (fs.exists(at("node_modules"))) fs.rm(at("node_modules"), { recursive: true });
  const scripts = [];
  entries.forEach(([location, entry], i) => {
    const base = at(location);
    for (const [path, bytes, mode] of got[i].files) {
      const full = `${base}/${path}`;
      fs.mkdir(full.slice(0, full.lastIndexOf("/")), { recursive: true });
      fs.writeFile(full, bytes, { mode: (mode & 0o111) | 0o644 });
    }
    if (entry.hasInstallScript) scripts.push(`${entry.name}@${entry.version}`);
  });
  // Each package's commands, linked in node_modules/.bin beside it, as npm links them.
  for (const [location, entry] of entries) {
    for (const [name, target] of Object.entries(binsOf(entry))) {
      if (!/^[A-Za-z0-9._@+-][A-Za-z0-9._@+/-]*$/.test(name) || name.includes("..")) continue;
      const dir = at(`${location.slice(0, location.lastIndexOf("node_modules/") + 12)}/.bin`);
      fs.mkdir(dir, { recursive: true });
      const link = `${dir}/${name.replace(/^@[^/]+\//, "")}`;
      if (fs.exists(link) || (() => { try { fs.lstat(link); return true; } catch { return false; } })()) continue;
      fs.symlink(`../${location.slice(location.lastIndexOf("node_modules/") + 13)}/${String(target).replace(/^\.\//, "")}`, link);
      try { fs.chmod(at(`${location}/${String(target).replace(/^\.\//, "")}`), 0o755); } catch { /* a bin the package does not hold */ }
    }
  }
  // Each companion (HK-40), linked where its package loads it, as a command is linked in .bin: the one Node would find
  // from that package.
  const placed = new Set(entries.map(([location]) => location));
  for (const [location, entry] of entries) {
    const companion = companions[entry.name], home = COMPANION_HOMES[entry.name];
    if (!companion || !home) continue;
    let target = null;
    for (let scope = location; ; scope = parentOf(scope)) { if (placed.has(childOf(scope, companion))) { target = childOf(scope, companion); break; } if (scope === "") break; }
    if (target === null) continue;
    const link = `${location}/${home}/${companion}`;
    const from = link.split("/").slice(0, -1), to = target.split("/");
    let common = 0;
    while (common < from.length && common < to.length && from[common] === to[common]) common += 1;
    fs.mkdir(at(from.join("/")), { recursive: true });
    if (!fs.exists(at(link))) fs.symlink([...from.slice(common).map(() => ".."), ...to.slice(common)].join("/"), at(link));
  }
  if (!fromLockfile) fs.writeFile(at("package-lock.json"), `${JSON.stringify(lockfileOf(manifest, packages), null, 2)}\n`);
  return {
    packages: entries.length,
    fetched: got.filter((g) => g.from === "registry").length,
    fromStore: got.filter((g) => g.from === "store").length,
    fromLockfile, skipped, scripts, ms: Date.now() - started,
  };
}

export { labelOf };
