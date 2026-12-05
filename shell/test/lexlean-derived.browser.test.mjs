// What is derived from the model on the person's own path (docs/LEXLEAN-IDE-TEST.md), in Chromium, Firefox and WebKit:
// space.html as the editor's page, the pinned toolchain from the mirror. After a save of the model the build and the
// clients in JavaScript, Rust and Python are made again by the toolchain alone (window.holospace.prepare is what a
// save runs), and the time from the edit to the new client is printed. Two things the vision asks for and the page
// does not yet do are held as to-do tests, each with its reason: a hand edit of a derived file made in the Terminal
// is not refused, and a new project begun in the editor is not a Prism project.
import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { extname, join, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";
import { TOOLCHAIN, labelOf, memoryBacking, openHolospace } from "../holospace.mjs";
import { inProcessHost } from "../toolchain.mjs";
import { MIRROR, fillMirror, mirrored } from "./toolchain-mirror.mjs";

const moduleAt = process.env.PLAYWRIGHT_MODULE ?? join(execSync("npm root -g", { encoding: "utf8" }).trim(), "playwright", "index.mjs");
const playwright = await import(pathToFileURL(moduleAt).href);
const root = fileURLToPath(new URL("../", import.meta.url));
const types = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".wasm": "application/wasm", ".css": "text/css", ".svg": "image/svg+xml" };
const scratch = await mkdtemp(join(tmpdir(), "lexlean-derived-"));
test.after(() => rm(scratch, { recursive: true, force: true }));
const h = await openHolospace({ base: new URL("../", import.meta.url), fetchBytes: async (url) => new Uint8Array(await readFile(fileURLToPath(url))), backing: memoryBacking(), locks: null });
await fillMirror(await h.toolchain({ fetchBytes: mirrored, kernelFetch: async (url) => new Response(await readFile(fileURLToPath(url))), host: inProcessHost({ dir: scratch }) }).opened());
const app = labelOf(new Uint8Array(await readFile(join(root, "fixtures/template.proof.holo"))));
const server = createServer(async (request, response) => {
  try {
    const path = resolve(root, "." + new URL(request.url, "http://localhost").pathname);
    assert.ok(path.startsWith(root.endsWith(sep) ? root : root + sep));
    response.setHeader("content-type", types[extname(path)] ?? "application/octet-stream");
    response.end(await readFile(path));
  } catch { response.writeHead(404).end(); }
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const url = `http://127.0.0.1:${server.address().port}/`;
test.after(() => server.close());
const SOURCE = `${TOOLCHAIN.source}${TOOLCHAIN.store}`;
const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
const MODEL = "app/app/src/App.lex.tex";
const CLIENT = "app/app/.prism/generate/js/app.js";
const WORLD = "app/app/.prism/generate/js/world.js";

async function opened(browser, hash) {
  const page = await browser.newPage({ viewport: { width: 1100, height: 900 } });
  await page.route(`${SOURCE}*`, async (route) => {
    const hex = /([0-9a-f]{64})$/.exec(route.request().url())?.[1];
    try { await route.fulfill({ status: 200, headers: { "access-control-allow-origin": "*", "content-type": "application/octet-stream" }, body: await readFile(new URL(`kappa/${hex}`, MIRROR)) }); }
    catch { await route.fulfill({ status: 404, body: "" }); }
  });
  await page.goto(`${url}space.html${hash}`);
  await page.waitForFunction(() => window.holospace?.terminal !== undefined, null, { timeout: 120_000 });
  return page;
}
const lineOn = (page) => (line) => page.evaluate(async (text) => {
  window.holospace.terminal.type(`${text}\r`);
  await window.holospace.terminal.idle();
  return { status: window.holospace.terminal.shell.status, screen: window.holospace.terminal.screen().join("\n") };
}, line);
const textOf = (page, path) => page.evaluate(async (p) => new TextDecoder().decode(await window.holospace.terminal.workspace.readFile(p)), path);

for (const name of (process.env.BROWSERS ?? "chromium,firefox,webkit").split(",")) {
  test(`${name}: a save of the model derives the client in every language again, with no hand in it`, { timeout: 900_000 }, async (t) => {
    const browser = await playwright[name].launch();
    try {
      const page = await opened(browser, `#app=${app}&holo=${encodeURIComponent(`${url}fixtures/template.proof.holo`)}`);
      await page.evaluate(() => window.holospace.terminal.open());
      const run = lineOn(page);
      const init = await run("init app && cd app && build && cd /");
      assert.equal(init.status, 0, init.screen);
      const first = await page.evaluate(async () => { await window.holospace.prepare("app"); return window.holospace.prepared.at(-1); });
      assert.deepEqual([first.code, first.derived], [0, 15], "five files in each of three languages, written by the toolchain");
      // An edit of the model, saved: the clients that carry the model are written again, and say what was saved.
      const times = [];
      for (let i = 0; i < 5; i += 1) {
        const made = await page.evaluate(async ([path, n]) => {
          const ws = window.holospace.terminal.workspace;
          const text = new TextDecoder().decode(await ws.readFile(path));
          await ws.writeFile(path, new TextEncoder().encode(text.replace(/cargoDescription := "[^"]*"/, `cargoDescription := "Saved ${n}."`)));
          const t0 = performance.now();
          await window.holospace.prepare("app");
          return { ms: performance.now() - t0, last: window.holospace.prepared.at(-1) };
        }, [MODEL, i]);
        assert.deepEqual([made.last.code, made.last.derived], [0, 9], "the three files of each language that carry the model");
        assert.match(await textOf(page, CLIENT), new RegExp(`Saved ${i}\\.`));
        times.push(made.ms);
      }
      // A derived file changed by hand is put back as the model gives it, at the next derivation.
      await page.evaluate(async (p) => window.holospace.terminal.workspace.writeFile(p, new TextEncoder().encode("changed by hand\n")), WORLD);
      const again = await page.evaluate(async () => { await window.holospace.prepare("app"); return window.holospace.prepared.at(-1); });
      assert.equal(again.derived, 1, "only the file that differed is written");
      assert.match(await textOf(page, WORLD), /^\/\/ Generated by `prism-code generate`/);
      t.diagnostic(`${name}: from a saved edit of the model to its client in JavaScript, Rust and Python: median ${Math.round(median(times))} ms of ${times.map((x) => Math.round(x)).join(", ")}`);
      console.log(`# ${name} ${JSON.stringify({ derived: Math.round(median(times)) })}`);
    } finally { await browser.close(); }
  });

  test(`${name}: a hand edit of a derived file in the Terminal is refused`, { timeout: 600_000, todo: "INV-002 is asked on the IDE's bridge only (ide-bridge.mjs): the Prism shell's own write to .prism/ is not put to the source word, so the edit lands and is overwritten without a word at the next derivation" }, async () => {
    const browser = await playwright[name].launch();
    try {
      const page = await opened(browser, `#app=${app}&holo=${encodeURIComponent(`${url}fixtures/template.proof.holo`)}`);
      await page.evaluate(() => window.holospace.terminal.open());
      const run = lineOn(page);
      assert.equal((await run("init app && cd app && build && cd /")).status, 0);
      await page.evaluate(() => window.holospace.prepare("app"));
      const hand = await run(`echo changed by hand > ${WORLD}`);
      assert.notEqual(hand.status, 0, "the shell refuses the write");
      assert.match(await textOf(page, WORLD), /^\/\/ Generated by `prism-code generate`/);
    } finally { await browser.close(); }
  });

  test(`${name}: a new project begun in the editor is a Prism project`, { timeout: 600_000, todo: "space.html#new opens the starter app over an empty workspace (space.mjs beginFresh): there is no prism.toml and no LexLean module until init is run, so the model-first rule is not on and Q only reads there" }, async () => {
    const browser = await playwright[name].launch();
    try {
      const page = await opened(browser, "#new");
      const names = await page.evaluate(async () => (await window.holospace.terminal.workspace.readDirectory("")).map((entry) => entry.name));
      assert.ok(names.includes("prism.toml"), `the workspace holds ${JSON.stringify(names)}`);
    } finally { await browser.close(); }
  });
}
