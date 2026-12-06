// The installer (install.mjs) against a registry made here, so every case is exact and needs no network: versions
// chosen as npm chooses them, the layout npm makes (hoisting, a conflict nested as high as it can go, a package placed
// where its peers fit), every platform kept in the lockfile and only this one written, commands linked, the store as
// a cache, a lockfile installed as it stands, and what must be refused refused. test/install.witness.test.mjs holds
// the same installer to npm itself, over the real registry.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { install as installer, integrityOf, resolveTree as resolver, sourceOf, untar } from "../install.mjs";
import { semverResolver } from "../semver.mjs";
import { memoryBacking, openStore } from "../store.mjs";
import { createVfs } from "../vfs.mjs";
import { kernels } from "./helpers.mjs";

const enc = new TextEncoder();
const semver = semverResolver((line) => kernels.semver.decide(line));
// The runtime kernel's words, as the API passes them: HK-22 for each package, HK-21 for each path, HK-40 for what each is installed as.
const words = { decide: (line) => kernels.install.decide(line), tree: (line) => kernels.tree.decide(line), substitute: (line) => kernels.substitute.decide(line) };
const install = (options) => installer({ ...words, ...options });
const resolveTree = (manifest, options) => resolver(manifest, { ...words, ...options });

// ---- A registry: packuments and gzip'd tarballs, served by a fetch of its own ----
function tar(entries) {
  const blocks = [];
  for (const [name, body, { type = "0", mode = 0o644 } = {}] of entries) {
    const header = new Uint8Array(512);
    const put = (text, at, length) => header.set(enc.encode(text).subarray(0, length), at);
    put(name, 0, 100);
    put(`${mode.toString(8).padStart(7, "0")}\0`, 100, 8);
    put(`${body.length.toString(8).padStart(11, "0")}\0`, 124, 12);
    put("00000000000\0", 136, 12);
    put("        ", 148, 8);
    put(type, 156, 1);
    put("ustar\0", 257, 6); put("00", 263, 2);
    let sum = 0; for (const b of header) sum += b;
    put(`${sum.toString(8).padStart(6, "0")}\0 `, 148, 8);
    blocks.push(header, body, new Uint8Array((512 - (body.length % 512)) % 512));
  }
  blocks.push(new Uint8Array(1024));
  const out = new Uint8Array(blocks.reduce((n, b) => n + b.length, 0));
  let at = 0; for (const b of blocks) { out.set(b, at); at += b.length; }
  return out;
}
const gzip = async (bytes) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer());
const sri = (bytes) => `sha512-${createHash("sha512").update(bytes).digest("base64")}`;

async function registry(spec) {
  const tarballs = new Map();
  const packuments = {};
  for (const [name, { latest, versions }] of Object.entries(spec)) {
    packuments[name] = { name, "dist-tags": { latest: latest ?? Object.keys(versions).at(-1) }, versions: {} };
    for (const [version, meta] of Object.entries(versions)) {
      const manifest = { name, version, ...meta };
      delete manifest.files; delete manifest.tarball;
      const files = meta.files ?? { "index.js": `module.exports = ${JSON.stringify(`${name}@${version}`)};\n` };
      const bytes = meta.tarball ?? await gzip(tar([["package/package.json", enc.encode(JSON.stringify(manifest))], ...Object.entries(files).map(([path, body]) => [`package/${path}`, typeof body === "string" ? enc.encode(body) : body])]));
      const url = `https://registry.test/${name}/-/${name.replace(/^@[^/]+\//, "")}-${version}.tgz`;
      tarballs.set(url, bytes);
      packuments[name].versions[version] = { ...manifest, dist: { tarball: url, integrity: meta.integrity ?? sri(bytes) } };
    }
  }
  const asked = [];
  const fetch = async (url) => {
    asked.push(url);
    const path = decodeURIComponent(new URL(url).pathname.slice(1));
    if (tarballs.has(url)) return new Response(tarballs.get(url));
    if (packuments[path]) return Response.json(packuments[path]);
    return new Response("not found", { status: 404 });
  };
  return { fetch, asked, registry: "https://registry.test/" };
}
const project = (manifest, lock) => {
  const vfs = createVfs();
  vfs.fs.mkdir("/p", { recursive: true });
  vfs.fs.writeFile("/p/package.json", JSON.stringify({ name: "p", version: "1.0.0", ...manifest }));
  if (lock) vfs.fs.writeFile("/p/package-lock.json", JSON.stringify(lock));
  return vfs;
};
const read = (vfs, path) => vfs.fs.readFile(`/p/${path}`, "utf8");

test("versions are chosen as npm chooses them: latest if it satisfies, else the greatest that does", async () => {
  const reg = await registry({
    a: { latest: "1.2.0", versions: { "1.0.0": {}, "1.2.0": {}, "1.3.0": {}, "2.0.0": {} } },
    b: { latest: "2.0.0", versions: { "1.0.0": {}, "1.5.0": {}, "2.0.0": {} } },
  });
  const { packages } = await resolveTree({ name: "p", dependencies: { a: "^1.0.0", b: "^1.0.0" } }, { semver, ...reg });
  assert.equal(packages["node_modules/a"].version, "1.2.0", "latest satisfies, so latest, though 1.3.0 is greater");
  assert.equal(packages["node_modules/b"].version, "1.5.0", "latest does not satisfy, so the greatest that does");
});

test("the layout is npm's: hoisted, a conflict nested as high as it can go, a package placed where its peers fit", async () => {
  const reg = await registry({
    ms: { versions: { "2.0.0": {}, "2.1.3": {} } },
    debug: { versions: { "2.6.9": { dependencies: { ms: "2.0.0" } }, "4.3.7": { dependencies: { ms: "^2.1.3" } } } },
    express: { versions: { "4.0.0": { dependencies: { debug: "2.6.9" } } } },
    ajv: { versions: { "6.12.6": {}, "8.17.1": {} } },
    "ajv-keywords": { versions: { "5.1.0": { peerDependencies: { ajv: "^8.8.2" } } } },
    "schema-utils": { versions: { "4.2.0": { dependencies: { ajv: "^8.9.0", "ajv-keywords": "^5.1.0" } } } },
  });
  const { packages } = await resolveTree({ name: "p", dependencies: { debug: "^4.0.0", express: "^4.0.0", ms: "^2.0.0", ajv: "^6.0.0", "schema-utils": "^4.0.0" } }, { semver, ...reg });
  const at = (location) => packages[location]?.version;
  assert.equal(at("node_modules/debug"), "4.3.7");
  assert.equal(at("node_modules/ms"), "2.1.3");
  assert.equal(at("node_modules/express/node_modules/debug"), "2.6.9", "debug@2 conflicts with the top's debug@4: nested under express");
  assert.equal(at("node_modules/express/node_modules/ms"), "2.0.0", "debug@2's ms@2.0.0 goes as high as it can: beside it, under express, not inside it");
  assert.equal(at("node_modules/express/node_modules/debug/node_modules/ms"), undefined);
  assert.equal(at("node_modules/schema-utils/node_modules/ajv"), "8.17.1");
  assert.equal(at("node_modules/schema-utils/node_modules/ajv-keywords"), "5.1.0", "at the top its peer would find ajv@6; it goes where ajv@8 is");
  assert.equal(at("node_modules/ajv-keywords"), undefined);
});

test("every platform is kept in the lockfile and only this one's written; commands are linked; scripts are not run", async () => {
  const reg = await registry({
    tool: { versions: { "1.0.0": { bin: { tool: "bin/tool.js" }, hasInstallScript: true, optionalDependencies: { "tool-linux": "1.0.0", "tool-darwin": "1.0.0" }, files: { "bin/tool.js": "#!/usr/bin/env node\n" } } } },
    "tool-linux": { versions: { "1.0.0": { os: ["linux"], cpu: ["x64"] } } },
    "tool-darwin": { versions: { "1.0.0": { os: ["darwin"] } } },
  });
  const vfs = project({ dependencies: { tool: "^1.0.0" } });
  const report = await install({ fs: vfs.fs, cwd: "/p", semver, ...reg, platform: { os: "linux", cpu: "x64" } });
  const lock = JSON.parse(read(vfs, "package-lock.json"));
  assert.equal(lock.lockfileVersion, 3);
  assert.deepEqual(Object.keys(lock.packages).sort(), ["", "node_modules/tool", "node_modules/tool-darwin", "node_modules/tool-linux"]);
  assert.equal(lock.packages["node_modules/tool-darwin"].optional, true);
  assert.ok(vfs.fs.exists("/p/node_modules/tool-linux/index.js"));
  assert.equal(vfs.fs.exists("/p/node_modules/tool-darwin"), false, "another platform's package is not written");
  assert.deepEqual(report.skipped.map((s) => s.name), ["tool-darwin"]);
  assert.equal(vfs.fs.readlink("/p/node_modules/.bin/tool"), "../tool/bin/tool.js");
  assert.equal(read(vfs, "node_modules/.bin/tool"), "#!/usr/bin/env node\n");
  assert.equal(vfs.fs.stat("/p/node_modules/tool/bin/tool.js").mode & 0o111, 0o111);
  assert.deepEqual(report.scripts, ["tool@1.0.0"], "its install script is reported, not run");
});

test("the store is the cache: a second install fetches nothing, and a lockfile is installed as it stands", async () => {
  const reg = await registry({ a: { versions: { "1.0.0": { dependencies: { b: "^1.0.0" } } } }, b: { versions: { "1.0.0": {}, "1.1.0": {} } } });
  const store = openStore(memoryBacking(), kernels);
  const first = project({ dependencies: { a: "^1.0.0" } });
  const one = await install({ fs: first.fs, cwd: "/p", semver, store, ...reg });
  assert.deepEqual([one.packages, one.fetched, one.fromStore, one.fromLockfile], [2, 2, 0, false]);
  const lock = JSON.parse(read(first, "package-lock.json"));
  reg.asked.length = 0;
  const second = project({ dependencies: { a: "^1.0.0" } }, lock);
  const two = await install({ fs: second.fs, cwd: "/p", store, ...reg });
  assert.deepEqual([two.packages, two.fetched, two.fromStore, two.fromLockfile], [2, 0, 2, true]);
  assert.deepEqual(reg.asked, [], "nothing asked of the registry: no packument, no tarball");
  assert.equal(read(second, "node_modules/b/index.js"), read(first, "node_modules/b/index.js"));
  // A lockfile that no longer matches package.json is resolved again.
  const changed = project({ dependencies: { a: "^1.0.0", b: "1.0.0" } }, lock);
  const three = await install({ fs: changed.fs, cwd: "/p", semver, store, ...reg });
  assert.equal(three.fromLockfile, false);
  assert.equal(JSON.parse(read(changed, "node_modules/b/package.json")).version, "1.0.0");
});

test("what must not be installed is refused, and a refusal leaves node_modules as it was", async () => {
  const good = await gzip(tar([["package/package.json", enc.encode('{"name":"x","version":"1.0.0"}')]]));
  const escaping = await gzip(tar([["package/../../evil.js", enc.encode("x")]]));
  const reg = await registry({
    tampered: { versions: { "1.0.0": { tarball: good, integrity: sri(enc.encode("other bytes")) } } },
    escape: { versions: { "1.0.0": { tarball: escaping } } },
    ok: { versions: { "1.0.0": {} } },
  });
  const vfs = project({ dependencies: { ok: "1.0.0", tampered: "1.0.0" } });
  vfs.fs.mkdir("/p/node_modules/kept", { recursive: true });
  await assert.rejects(install({ fs: vfs.fs, cwd: "/p", semver, ...reg }), { code: "install.integrity" });
  assert.ok(vfs.fs.exists("/p/node_modules/kept"), "nothing was written");
  await assert.rejects(install({ fs: project({ dependencies: { escape: "1.0.0" } }).fs, cwd: "/p", semver, ...reg }), (error) => error.code === "tree.refused" && error.answer === "badname");
  for (const spec of ["github:user/repo", "git+https://x/y.git", "file:../x", "npm:", "https://x/y.tgz", "user/repo"]) {
    await assert.rejects(install({ fs: project({ dependencies: { ok: spec } }).fs, cwd: "/p", semver, ...reg }), { code: "install.spec" }, spec);
  }
  await assert.rejects(install({ fs: project({ dependencies: { ok: "^2.0.0" } }).fs, cwd: "/p", semver, ...reg }), { code: "install.version" });
  await assert.rejects(install({ fs: project({ dependencies: { missing: "1.0.0" } }).fs, cwd: "/p", semver, ...reg }), { code: "install.registry" });
  assert.equal((await integrityOf(good, "", null)).integrity, "none");
  assert.equal((await integrityOf(good, sri(good))).integrity, "sha512");
  assert.equal((await integrityOf(good, sri(enc.encode("x")))).integrity, "differs");
  assert.deepEqual([sourceOf("https://registry.test/a.tgz", "https://registry.test/"), sourceOf("https://cdn.test/a.tgz", "https://registry.test/"), sourceOf("http://registry.test/a.tgz", "https://registry.test/")], ["registry", "elsewhere", "insecure"]);
  // An optional dependency that cannot be had is left out, not a failure.
  const optional = project({ dependencies: { ok: "1.0.0" }, optionalDependencies: { missing: "1.0.0" } });
  const report = await install({ fs: optional.fs, cwd: "/p", semver, ...reg });
  assert.deepEqual(report.skipped.map((s) => s.name), ["missing"]);
});

test("an alias (npm:<name>@<range>) is that package under another name; a package no tab can run is its WebAssembly build under its own", async () => {
  const reg = await registry({
    real: { versions: { "1.0.0": {}, "1.2.0": {} } },
    esbuild: { versions: { "0.28.2": { files: { "index.js": "module.exports = 'native';" } } } },
    "esbuild-wasm": { versions: { "0.28.2": { bin: { esbuild: "bin/esbuild" }, files: { "index.js": "module.exports = 'wasm';", "bin/esbuild": "#!/usr/bin/env node\n" } } } },
    tool: { versions: { "1.0.0": { dependencies: { esbuild: "^0.28.0" } } } },
  });
  const vfs = project({ dependencies: { named: "npm:real@^1.0.0", tool: "1.0.0" } });
  await install({ fs: vfs.fs, cwd: "/p", semver, ...reg });
  assert.match(read(vfs, "node_modules/named/index.js"), /real@1\.2\.0/);
  const lock = JSON.parse(read(vfs, "package-lock.json"));
  assert.deepEqual([lock.packages["node_modules/named"].name, lock.packages["node_modules/named"].version], ["real", "1.2.0"]);
  assert.equal(read(vfs, "node_modules/esbuild/index.js"), "module.exports = 'wasm';", "tool's esbuild is esbuild-wasm, under the name esbuild");
  assert.equal(lock.packages["node_modules/esbuild"].name, "esbuild-wasm");
  assert.equal(vfs.fs.readlink("/p/node_modules/.bin/esbuild"), "../esbuild/bin/esbuild", "its command links into the folder it is in");
  assert.ok(!reg.asked.some((url) => url.endsWith("/esbuild/-/esbuild-0.28.2.tgz")), "the native one is never fetched");
  // Asked not to substitute, the package itself.
  const plain = project({ dependencies: { tool: "1.0.0" } });
  await install({ fs: plain.fs, cwd: "/p", semver, ...reg, substitutes: {} });
  assert.equal(read(plain, "node_modules/esbuild/index.js"), "module.exports = 'native';");
  // Without the kernel's word, nothing is replaced.
  const bare = project({ dependencies: { tool: "1.0.0" } });
  await installer({ ...words, substitute: null, fs: bare.fs, cwd: "/p", semver, ...reg });
  assert.equal(read(bare, "node_modules/esbuild/index.js"), "module.exports = 'native';");
});

test("next has its compiler's WebAssembly build beside it, at its own version; its native compiler packages are never fetched", async () => {
  const reg = await registry({
    next: { versions: { "15.5.7": { optionalDependencies: { "@next/swc-linux-x64-gnu": "15.5.7", "@next/swc-win32-x64-msvc": "15.5.7" } } } },
    "@next/swc-wasm-nodejs": { versions: { "15.5.7": {}, "16.0.0": {} } },
    "@next/swc-linux-x64-gnu": { versions: { "15.5.7": { os: ["linux"], cpu: ["x64"] } } },
    "@next/swc-win32-x64-msvc": { versions: { "15.5.7": { os: ["win32"], cpu: ["x64"] } } },
  });
  const vfs = project({ dependencies: { next: "^15.0.0" } });
  const report = await install({ fs: vfs.fs, cwd: "/p", semver, ...reg });
  const lock = JSON.parse(read(vfs, "package-lock.json"));
  assert.equal(lock.packages["node_modules/@next/swc-wasm-nodejs"]?.version, "15.5.7", "the companion is next's own version, not the newest");
  assert.equal(vfs.fs.readlink("/p/node_modules/next/wasm/@next/swc-wasm-nodejs"), "../../../@next/swc-wasm-nodejs", "linked where next loads it");
  assert.equal(lock.packages["node_modules/@next/swc-linux-x64-gnu"]?.optional, true, "the native compiler is locked, as npm locks another platform's");
  assert.ok(!read(vfs, "node_modules/next/package.json").includes("swc-wasm"), "next itself is as published");
  assert.ok(!vfs.fs.exists("/p/node_modules/@next/swc-linux-x64-gnu"), "and left out of the tree");
  assert.ok(report.skipped.some((s) => s.name === "@next/swc-linux-x64-gnu" && /HK-40/.test(s.reason)));
  assert.ok(!reg.asked.some((url) => /swc-linux-x64-gnu-15\.5\.7\.tgz$/.test(url)), "the native one is never fetched");
  // Named by the project itself (an alias), next is installed as named, with nothing added.
  const named = project({ dependencies: { next: "npm:next@15.5.7" } });
  await install({ fs: named.fs, cwd: "/p", semver, ...reg });
  assert.ok(!JSON.parse(read(named, "package-lock.json")).packages["node_modules/@next/swc-wasm-nodejs"]);
});

test("HK-40: the kernel replaces only esbuild and rollup, gives only next a companion, leaves out only Next's native compiler, each only when asked for by a range", async () => {
  const answers = {};
  for (const pkg of ["esbuild", "rollup", "other", "next", "nextswc"]) for (const spec of ["range", "other"]) answers[`${pkg} ${spec}`] = String(await kernels.substitute.decide(`${pkg} ${spec}`)).trim();
  assert.deepEqual(answers, { "esbuild range": "wasm", "esbuild other": "keep", "rollup range": "wasm", "rollup other": "keep", "other range": "keep", "other other": "keep", "next range": "companion", "next other": "keep", "nextswc range": "skip", "nextswc other": "keep" });
  assert.notEqual(String(await kernels.substitute.decide("left-pad range")).trim(), "wasm", "a name the word does not know is never replaced");
});

test("a tarball is read as npm reads it: ustar prefixes, pax and GNU long names; links and folders are not files", () => {
  const long = `package/${"d".repeat(60)}/${"f".repeat(60)}.js`;
  const pax = enc.encode(`${String(long.length + 9 + 3).padStart(3, "0")} path=${long}\n`.replace(/^\d+/, (n) => String(Number(n)).padStart(3, "0")));
  const files = untar(tar([
    ["package/a.js", enc.encode("a")],
    ["package/sub", new Uint8Array(0), { type: "5" }],
    ["package/link", new Uint8Array(0), { type: "2" }],
    ["././@LongLink", enc.encode(`package/${"g".repeat(120)}.js\0`), { type: "L" }],
    ["ignored-short-name", enc.encode("gnu")],
    ["PaxHeader", pax, { type: "x" }],
    ["ignored-too", enc.encode("pax")],
    ["package/bin/run", enc.encode("run"), { mode: 0o755 }],
  ]));
  assert.deepEqual(files.map(([path]) => path), ["a.js", `${"g".repeat(120)}.js`, long.slice(8), "bin/run"]);
  assert.equal(files.at(-1)[2], 0o755);
});

test("what the registry says is not taken on its word: a tarball elsewhere or without HTTPS, and a required package for another platform, are refused before any fetch (HK-22)", async () => {
  const reg = await registry({ a: { versions: { "1.0.0": {} } }, linuxonly: { versions: { "1.0.0": { os: ["linux"] } } } });
  // A registry whose metadata points the tarball at another host, then at plain HTTP.
  for (const [to, code] of [["https://cdn.elsewhere.test/a-1.0.0.tgz", "install.source"], ["http://registry.test/a/-/a-1.0.0.tgz", "install.source"]]) {
    const moved = { ...reg, fetch: async (url) => { const answer = await reg.fetch(url); if (new URL(url).pathname === "/a") { const body = await answer.json(); body.versions["1.0.0"].dist.tarball = to; return Response.json(body); } return answer; } };
    reg.asked.length = 0;
    await assert.rejects(install({ fs: project({ dependencies: { a: "1.0.0" } }).fs, cwd: "/p", semver, ...moved }), (error) => error.code === code && error.answer === "refuse", to);
    assert.ok(!reg.asked.some((url) => url.endsWith(".tgz")), "nothing was fetched from it");
  }
  await assert.rejects(install({ fs: project({ dependencies: { linuxonly: "1.0.0" } }).fs, cwd: "/p", semver, ...reg, platform: { os: "darwin", cpu: "arm64" } }), (error) => error.code === "install.platform");
  // An optional dependency that is not a registry range is skipped, not refused.
  const vfs = project({ dependencies: { a: "1.0.0" }, optionalDependencies: { gitdep: "github:user/repo" } });
  const report = await install({ fs: vfs.fs, cwd: "/p", semver, ...reg });
  assert.deepEqual(report.skipped.map((s) => s.name), ["gitdep"]);
  await assert.rejects(installer({ fs: project({ dependencies: { a: "1.0.0" } }).fs, cwd: "/p", semver, ...reg }), { code: "install.decide" }, "no install without the kernel's word");
});
