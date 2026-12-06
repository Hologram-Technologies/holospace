// ES modules in the in-tab Node runtime (node/esm.mjs) held to Node itself, as test/node.test.mjs holds CommonJS:
// each program runs in real Node in a folder on disk and in the runtime over a live tree with the same files, and
// stdout and the exit code must be Node's. And the vendored lexer is held to the label VENDOR.md records.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { blake3Hex } from "../hash.mjs";
import { spawnNode } from "../node-host.mjs";
import { decisionTable } from "../resolve.mjs";
import { createVfs } from "../vfs.mjs";
import { kernels } from "./helpers.mjs";

const table = await decisionTable((line) => kernels.resolve.decide(line));

async function ours(files, argv) {
  const vfs = createVfs();
  vfs.fs.mkdir("/w", { recursive: true });
  for (const [path, body] of Object.entries(files)) { vfs.fs.mkdir(`/w/${dirname(path)}`.replace(/\/\.$/, ""), { recursive: true }); vfs.fs.writeFile(`/w/${path}`, body); }
  let out = "", err = "";
  const p = await spawnNode({ vfs, argv, cwd: "/w", root: "/w", table, onOutput: (fd, t) => { if (fd === 1) out += t; else err += t; } });
  const code = await p.exit;
  return { out, err, code };
}
function theirs(files, argv) {
  const dir = mkdtempSync(join(tmpdir(), "esm-witness-"));
  try {
    for (const [path, body] of Object.entries(files)) { mkdirSync(join(dir, dirname(path)), { recursive: true }); writeFileSync(join(dir, path), body); }
    try { return { out: execFileSync(process.execPath, argv, { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }), code: 0 }; }
    catch (error) { return { out: error.stdout ?? "", code: error.status ?? 1 }; }
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

test("the vendored lexer is the file VENDOR.md names, by its BLAKE3 label", () => {
  const bytes = new Uint8Array(readFileSync(new URL("../vendor/es-module-lexer/lexer.minimal.js", import.meta.url)));
  assert.equal(`blake3:${blake3Hex(bytes)}`, "blake3:7b8a28d11bc52ef91444225b89b7b2714e0ebcbac62cabf13590126ffee74b8b");
  assert.equal(bytes.length, 17677);
});

const PROGRAMS = {
  "imports, exports, re-exports, top-level await": {
    "main.mjs": `
import greet, { name, twice } from "./lib.mjs";
import * as all from "./all.mjs";
import { join } from "node:path";
import { readFileSync } from "fs";
import cjs, { count } from "./counter.cjs";
const lazy = await import("./lazy.mjs");
console.log(greet(name), twice(21), Object.keys(all).sort(), join("a", "b").includes("b"));
console.log(cjs.count, count, typeof readFileSync, lazy.default, await lazy.later());
console.log(import.meta.url.endsWith("/main.mjs"), typeof import.meta.dirname, import.meta.filename.endsWith("main.mjs"));
`,
    "lib.mjs": `export const name = "esm"; export const twice = (x) => x * 2; export default (who) => "hello " + who;`,
    "all.mjs": `export * from "./lib.mjs"; export const extra = 1;`,
    "counter.cjs": `exports.count = 3; exports.other = "x";`,
    "lazy.mjs": `export default "lazy"; export async function later() { await null; return "later"; }`,
  },
  "a type:module package with an exports map, JSON through createRequire": {
    "main.js": `
import { createRequire } from "node:module";
import pkg, { version } from "dual";
const require = createRequire(import.meta.url);
const data = require("./data.json");
console.log(pkg.kind, version, data.n, typeof require("dual"));
`,
    "package.json": `{ "type": "module" }`,
    "data.json": `{ "n": 42 }`,
    "node_modules/dual/package.json": `{ "name": "dual", "version": "2.0.0", "exports": { ".": { "import": "./esm.mjs", "require": "./cjs.cjs" } } }`,
    "node_modules/dual/esm.mjs": `export default { kind: "esm" }; export const version = "2.0.0";`,
    "node_modules/dual/cjs.cjs": `module.exports = { kind: "cjs" };`,
  },
  "CommonJS that imports an ES module dynamically": {
    "main.js": `import("./mod.mjs").then((m) => console.log("from cjs", m.value, m.default));`,
    "mod.mjs": `export const value = 7; export default "d";`,
  },
  // A package that keeps a native import() from its builds with new Function (@preact/preset-vite does, for
  // zimmerframe): the import() resolves from the module that made the function, also when its path holds "@", a
  // scoped package. It once did not, and Vite's Preact starter failed to load its plugin.
  "a scoped package's import() made with new Function, from its ES module and its CommonJS build": {
    "main.mjs": `import esm from "@scope/maker"; import { createRequire } from "node:module";\nconst cjs = createRequire(import.meta.url)("@scope/maker");\nconsole.log(await esm(), await cjs());`,
    "node_modules/@scope/maker/package.json": `{ "name": "@scope/maker", "exports": { ".": { "import": "./esm.mjs", "require": "./cjs.cjs" } } }`,
    "node_modules/@scope/maker/esm.mjs": `const importEsm = new Function("specifier", "return import(specifier)");\nexport default async () => (await importEsm("walker")).walk;`,
    "node_modules/@scope/maker/cjs.cjs": `const importEsm = new Function("specifier", "return import(specifier)");\nmodule.exports = async () => (await importEsm("walker")).walk + " from cjs";`,
    "node_modules/walker/package.json": `{ "name": "walker", "type": "module", "exports": "./index.js" }`,
    "node_modules/walker/index.js": `export const walk = "walked";`,
  },
  "an error thrown by a module ends the process with 1": {
    "main.mjs": `console.log("before"); await null; throw new Error("in a module");`,
  },
};

for (const [name, files] of Object.entries(PROGRAMS)) {
  test(`${name}: what real Node prints, and its exit code`, async () => {
    const entry = Object.keys(files)[0];
    const mine = await ours(files, [entry]);
    const node = theirs(files, [entry]);
    assert.equal(mine.out, node.out, mine.err);
    assert.equal(mine.code, node.code);
  });
}

test("an import that leaves the workspace, or of a module not provided, is refused by the runtime kernel", async () => {
  const outside = await ours({ "main.mjs": `try { await import("/etc/x.mjs"); } catch (error) { console.log(error.code); }` }, ["main.mjs"]);
  assert.match(outside.out, /^(ERR_MODULE_NOT_FOUND|resolve\.refused)\n$/);
  const dgram = await ours({ "main.mjs": `try { await import("node:dgram"); } catch (error) { console.log(error.code, error.answer); }` }, ["main.mjs"]);
  assert.equal(dgram.out, "resolve.refused refuse\n");
});

test("an import cycle among ES modules runs as Node runs it: evaluation order, hoisted functions, bindings filled in", async () => {
  const cycle = await ours({
    "main.mjs": `import { even, odd, LIMIT, label } from "./even.mjs";\nconsole.log("main", even(10), odd(7), LIMIT, label());`,
    "even.mjs": `import { odd } from "./odd.mjs";\nconsole.log("even runs");\nexport function even(n) { return n === 0 ? true : odd(n - 1); }\nexport const LIMIT = 3;\nexport { odd };\nexport const label = () => "even:" + oddLabel();\nimport { oddLabel } from "./odd.mjs";`,
    "odd.mjs": `import { even, LIMIT } from "./even.mjs";\nconsole.log("odd runs");\nexport function odd(n) { return n === 0 ? false : even(n - 1); }\nexport const oddLabel = () => "odd" + LIMIT;`,
  }, ["main.mjs"]);
  assert.equal(cycle.code, 0, cycle.err);
  assert.equal(cycle.out, "odd runs\neven runs\nmain true true 3 even:odd3\n");
  // A cycle back to a module that re-exports with export * is still refused.
  const star = await ours({ "main.mjs": `import "./a.mjs";`, "a.mjs": `import "./b.mjs";\nexport * from "./c.mjs";`, "b.mjs": `import "./a.mjs";`, "c.mjs": `export const c = 1;` }, ["main.mjs"]);
  assert.equal(star.code, 1);
  assert.match(star.err, /ERR_ESM_CYCLE|export \*/);
});
