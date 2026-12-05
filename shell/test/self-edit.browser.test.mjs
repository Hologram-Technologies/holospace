// Editing Hologram from inside Hologram (docs/SELF-EDIT-STRESS.md), in Chromium, Firefox and WebKit, through the
// agents window (agents.html), which is where most people and agents edit and build. Hologram's own repository is
// opened as a project: its root kernel, its kernel projects (app/, work/, runtime/, agent/, voice/, net/) and its
// interface model (ui/), as git has them. A model whose turns are scripted stands behind the provider's address, so
// every number here is Hologram's own time (tools, branch, LexLean, Lean's kernel), never a model's.
//
// What is held: Q changes the interface model only on its own branch, by surface.patch; the frozen core (a kernel
// project, a template's bound file) and everything that is not a LexLean module is refused; a false theorem is
// refused by Lean's kernel and its fix is proved; nothing reaches the person's project before Keep all, and Undo puts
// it back. What is measured is printed (`# self-edit {...}`) and held to SELF_EDIT_BUDGET_MS, set from what was
// measured with room for a slower machine.
//
// Defects this found are tests here marked todo, each with its cause: they run, and say when they start to pass.
//
// Run `npm run precache` first, as for test/agents.browser.test.mjs.
import assert from "node:assert/strict";
import { execFileSync, execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { extname, join, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";
import { TOOLCHAIN, labelOf, memoryBacking, openHolospace } from "../holospace.mjs";
import { inProcessHost } from "../toolchain.mjs";
import { MIRROR, fillMirror, mirrored } from "./toolchain-mirror.mjs";
import { noting } from "./page-errors.mjs";

/** The most each step's median may take, by engine (ms). Reported against TARGET_MS, which is the goal. */
export const SELF_EDIT_BUDGET_MS = {
  chromium: { open: 6000, patch: 1500, check: 8000, keep: 3000 },
  firefox: { open: 12000, patch: 3000, check: 16000, keep: 6000 },
  webkit: { open: 12000, patch: 3000, check: 20000, keep: 6000 },
};
/** Cursor-like goals: a tool that writes answers within a frame or two, a check within 300 ms, a kept change shown within 1 s. */
export const TARGET_MS = { open: 1000, patch: 50, check: 300, keep: 1000 };
const ROUNDS = Number(process.env.SELF_EDIT_ROUNDS ?? 10);

const moduleAt = process.env.PLAYWRIGHT_MODULE ?? join(execSync("npm root -g", { encoding: "utf8" }).trim(), "playwright", "index.mjs");
const playwright = await import(pathToFileURL(moduleAt).href);
const root = fileURLToPath(new URL("../", import.meta.url));
const repo = fileURLToPath(new URL("../../", import.meta.url));
const types = { ".html": "text/html", ".mjs": "text/javascript", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".wasm": "application/wasm", ".svg": "image/svg+xml" };

// GitHub, as github.mjs asks it, answered from this checkout's own git: the commit, its tree with each file's git id
// and size, and each file's bytes as git holds them. The page holds every file to the id the tree names, so what is
// tested is the real import; only the two addresses are this machine's.
const HEAD = execSync("git rev-parse HEAD", { cwd: repo, encoding: "utf8" }).trim();
const TREE = execSync("git ls-tree -r -l -z HEAD", { cwd: repo, encoding: "utf8", maxBuffer: 1 << 26 }).split("\0").filter(Boolean).map((line) => {
  const [meta, path] = line.split("\t");
  const [mode, type, sha, size] = meta.split(/\s+/);
  return { path, mode, type, sha, size: Number(size) };
});
const BLOB = new Map(TREE.map((entry) => [entry.path, entry.sha]));
const github = { files: 0 };
// The site's own index of Hologram's model (self.mjs), made from this commit as the build makes it.
execFileSync(process.execPath, ["self.mjs"], { cwd: root });
const PUBLISHED = (() => { const index = JSON.parse(readFileSync(join(root, "self/index.json"), "utf8")); return { files: Object.keys(index.files).length, distinct: new Set(Object.values(index.files).map(([label]) => label)).size, first: Object.values(index.files)[0][0].slice("blake3:".length) }; })();

const scratch = await mkdtemp(join(tmpdir(), "self-edit-"));
test.after(() => rm(scratch, { recursive: true, force: true }));
const h = await openHolospace({ base: new URL("../", import.meta.url), fetchBytes: async (url) => new Uint8Array(await readFile(fileURLToPath(url))), backing: memoryBacking(), locks: null });
await fillMirror(await h.toolchain({ fetchBytes: mirrored, kernelFetch: async (url) => new Response(await readFile(fileURLToPath(url))), host: inProcessHost({ dir: scratch }) }).opened());

const server = createServer(async (request, response) => {
  try {
    const pathname = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
    const repository = "Hologram-Technologies/holospace";
    if (pathname === `/__gh/api/repos/${repository}/commits/main`) { response.setHeader("content-type", "text/plain"); return response.end(HEAD); }
    if (pathname === `/__gh/api/repos/${repository}/git/trees/${HEAD}`) { response.setHeader("content-type", "application/json"); return response.end(JSON.stringify({ sha: HEAD, truncated: false, tree: TREE })); }
    if (pathname.startsWith(`/__gh/raw/${repository}/${HEAD}/`)) {
      const sha = BLOB.get(pathname.slice(`/__gh/raw/${repository}/${HEAD}/`.length));
      assert.ok(sha);
      github.files += 1;
      response.setHeader("content-type", "application/octet-stream");
      return response.end(execFileSync("git", ["cat-file", "blob", sha], { cwd: repo, maxBuffer: 1 << 28 }));
    }
    const path = resolve(root, "." + (pathname === "/" ? "/index.html" : pathname));
    assert.ok(path.startsWith(root.endsWith(sep) ? root : root + sep));
    response.setHeader("content-type", types[extname(path)] ?? "application/octet-stream");
    response.end(await readFile(path));
  } catch { response.writeHead(404).end(); }
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const url = `http://127.0.0.1:${server.address().port}/`;
test.after(() => server.close());
const SOURCE = `${TOOLCHAIN.source}${TOOLCHAIN.store}`;

// The model's turns, in the provider's own event stream.
const sse = (events) => events.map((d) => `event: ${d.type}\ndata: ${JSON.stringify(d)}\n\n`).join("");
const start = { type: "message_start", message: { usage: { input_tokens: 10, output_tokens: 0 } } };
const reply = (calls, text = "") => sse([start,
  ...(text ? [{ type: "content_block_start", index: 0, content_block: { type: "text", text: "" } }, { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } }, { type: "content_block_stop", index: 0 }] : []),
  ...calls.flatMap(([id, name, input], i) => [{ type: "content_block_start", index: i + 1, content_block: { type: "tool_use", id, name: name.replace(/\./g, "__") } }, { type: "content_block_delta", index: i + 1, delta: { type: "input_json_delta", partial_json: JSON.stringify(input) } }, { type: "content_block_stop", index: i + 1 }]),
  { type: "message_delta", delta: { stop_reason: calls.length ? "tool_use" : "end_turn" }, usage: { output_tokens: 5 } }]);

const SURFACE = "ui/app/src/AiSettingsSurface.lex.tex";
const UI_MODEL = "ui/app/src/App.lex.tex";
// The project Hologram itself is opened as (agents.mjs SELF_ID).
const ID = labelOf(new TextEncoder().encode("holospace/self/1")).slice("blake3:".length);
const median = (values) => { const sorted = [...values].sort((a, b) => a - b); return sorted[Math.floor(sorted.length / 2)]; };
const worst = (values) => Math.max(...values);
const THEOREM = (name, right) => ["theorem{", `  name: ${name},`, "  parameters: [request : Bytes],", `  statement: ((dispatch (dispatch request)) = ${right}),`, "  proof: simplify{", "    definitions: [dispatch]", "  },", "  axioms: []", "}", "", ""].join("\n");
const BEFORE = "definition{\n  name: application,";

/** The tool results of a provider request's last message: [{ id, text }]. */
const resultsOf = (body) => (body.messages?.at(-1)?.content ?? []).filter?.((c) => c.type === "tool_result").map((c) => ({ id: c.tool_use_id, text: typeof c.content === "string" ? c.content : JSON.stringify(c.content) })) ?? [];

/** A browser on agents.html with Hologram's own repository open as a project, a scripted model behind the provider. */
async function opened(name, t) {
  const browser = await playwright[name].launch();
  const context = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", noting(errors));
  await context.route(`${SOURCE}*`, async (route) => {
    const hex = /([0-9a-f]{64})$/.exec(route.request().url())?.[1];
    try { await route.fulfill({ status: 200, headers: { "access-control-allow-origin": "*", "content-type": "application/octet-stream" }, body: await readFile(new URL(`kappa/${hex}`, MIRROR)) }); }
    catch { await route.fulfill({ status: 404, body: "" }); }
  });
  // The model: `model.script(turn, body)` answers each request of the goal under way; the times of each request and
  // answer are kept, so the time between an answer and the next request is Hologram's own (its tools).
  const model = { script: null, turn: 0, asked: [], answered: [], bodies: [], wall: [] };
  await context.route("https://api.anthropic.com/**", async (route) => {
    const request = route.request();
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "POST" } });
    const body = JSON.parse(request.postData() ?? "{}");
    model.turn += 1;
    model.asked.push(performance.now());
    model.wall.push(Date.now());
    model.bodies.push(body);
    const text = model.script(model.turn, body);
    model.answered.push(performance.now());
    await route.fulfill({ status: 200, headers: { "access-control-allow-origin": "*", "content-type": "text/event-stream" }, body: text });
  });
  const began = performance.now();
  await page.goto(`${url}agents.html`);
  await page.waitForFunction(() => globalThis.holospaceHome?.h && globalThis.holospaceHome?.ready, null, { timeout: 120_000 });
  const ready = Math.round(performance.now() - began);
  // The person's grants (a test key, to the secret worker alone), and where GitHub's two addresses are answered from.
  await page.evaluate(async () => {
    const { writeSettings, SETTINGS_SCHEMA } = await import("./agent-grants.mjs");
    const home = globalThis.holospaceHome;
    await home.vault.secrets.grant({ name: "anthropic", host: "api.anthropic.com", route: "/v1/", header: "x-api-key", value: "sk-test-not-real" });
    const settings = { schema: SETTINGS_SCHEMA, privacy: "open", allowed: "write", runMode: "auto", budget: { perDay: 1_000_000 }, mcp: [], secrets: ["anthropic"], models: [{ model: "m", provider: "anthropic", secret: "anthropic", providerClass: "standard" }] };
    await writeSettings(home.h.store, home.HOME, settings);
    home.selfFrom = { api: `${location.origin}/__gh/api`, raw: `${location.origin}/__gh/raw` };
  });
  t.diagnostic(`${name}: agents.html ready in ${ready} ms`);
  // Hologram itself is opened where a person opens it: the start picker. Its model is read from its repository, each
  // file held to its git id, written as a project, and copied for Q's branch.
  const chat = page.frameLocator("#chat");
  const choose = async () => {
    const from = performance.now();
    await page.click("#start-pick");
    await page.click("#pick .opt >> text=Hologram itself");
    await page.waitForFunction((id) => globalThis.holospaceHome.open?.id === id, ID, { timeout: 300_000, polling: 20 });
    return { ms: Math.round(performance.now() - from), ...(await page.evaluate(() => globalThis.holospaceHome.self)) };
  };
  /** The project left and opened again from the list, as on a later visit: ms. */
  const reopen = async () => {
    await page.click("#new-chat");
    await page.waitForFunction(() => !globalThis.holospaceHome.open, null, { timeout: 30_000, polling: 20 });
    const from = performance.now();
    await page.click("#start-pick");
    await page.click("#pick .opt >> text=hologram");
    await page.waitForFunction((id) => globalThis.holospaceHome.open?.id === id, ID, { timeout: 300_000, polling: 20 });
    return Math.round(performance.now() - from);
  };
  /** A goal sent as a person sends one, under `script`; gives the times once `done` is in the thread. */
  const ask = async (goal, script, done) => {
    model.script = script; model.turn = 0; model.asked = []; model.answered = []; model.bodies = []; model.wall = [];
    const from = performance.now();
    await chat.locator("textarea").fill(goal);
    await chat.locator("textarea").press("Enter");
    await chat.locator(".thread").getByText(done).last().waitFor({ timeout: 300_000 });
    return { total: Math.round(performance.now() - from), first: Math.round(model.asked[0] - from), tools: model.asked.slice(1).map((at, i) => Math.round(at - model.answered[i])), bodies: model.bodies, wall: model.wall };
  };
  const read = (path) => page.evaluate(async (at) => new TextDecoder().decode(await globalThis.holospaceHome.open.space.workspace.readFile(at)), path);
  /** How long until the person's file at `path` holds `text` (or, with `not`, no longer holds it): polled in the page, ms; null when it never does. */
  const until = (path, text, { not = false, most = 60_000 } = {}) => page.evaluate(async ([at, wanted, inverse, limit]) => {
    const from = performance.now();
    while (performance.now() - from < limit) {
      const has = new TextDecoder().decode(await globalThis.holospaceHome.open.space.workspace.readFile(at)).includes(wanted);
      if (has !== inverse) return Math.round(performance.now() - from);
      await new Promise((done) => setTimeout(done, 5));
    }
    return null;
  }, [path, text, not, most]);
  const review = () => page.evaluate(async () => (await globalThis.holospaceHome.open.ai.review.files()).map((f) => f.path));
  return { browser, context, page, chat, errors, model, choose, reopen, ask, read, review, until, ready };
}

for (const name of (process.env.BROWSERS ?? "chromium,firefox,webkit").split(",")) {
  test(`${name}: Q changes Hologram's own interface model on its branch, the frozen core is refused, and the person keeps or undoes it`, { timeout: 1_200_000 }, async (t) => {
    const s = await opened(name, t);
    try {
      const { page, chat } = s;
      github.files = 0;
      const first = await s.choose();
      // From the site itself, by content: the index names each file's label, and each distinct label was fetched once
      // from this origin and held to itself. No other host was asked.
      assert.equal(first.from, "site");
      assert.equal(first.commit, HEAD);
      assert.equal(first.files, PUBLISHED.files);
      assert.equal(first.fetched, PUBLISHED.distinct, "each distinct file was fetched once");
      assert.equal(github.files, 0, "the repository was not asked");
      t.diagnostic(`${name}: Hologram itself opened from the site the first time: ${first.files} files at ${first.commit.slice(0, 7)} in ${first.ms} ms (read by label ${first.fetchMs} ms; ${first.fetched} distinct)`);
      // Where a site publishes no index, the model is read from its repository, each file held to its git id and kept
      // under it: read a second time, nothing is fetched.
      const fromRepository = () => page.evaluate(async () => { const home = globalThis.holospaceHome; const { readRepository } = await import("./github.mjs"); const read = await readRepository("Hologram-Technologies/holospace", { ref: "main", store: home.h.store, keep: (path) => path.startsWith("ui/"), api: home.selfFrom.api, raw: home.selfFrom.raw }); return { files: read.files.length, fetched: read.fetched, fromStore: read.fromStore, commit: read.commit }; });
      const once = await fromRepository(), again = await fromRepository();
      assert.ok(once.commit === HEAD && once.files > 0 && once.fetched > 0 && once.fetched + once.fromStore === once.files, `from the repository: ${JSON.stringify(once)}`);
      assert.ok(again.fetched === 0 && again.fromStore === again.files, `read again: ${JSON.stringify(again)}`);
      // Opened again from the list, as on a later visit: its files copied for Q's branch.
      const openMs = await s.reopen();
      t.diagnostic(`${name}: Hologram's project opened again for Q (its files copied for the branch): ${openMs} ms`);
      // What one read costs, by the route it takes: the gated workspace (one request for its tag, one for the bytes,
      // each asked of the capability gate), the store by label, and the store's tag alone. Reported, not held.
      const cost = await page.evaluate(async () => {
        const home = globalThis.holospaceHome, ws = home.open.space.workspace;
        const files = (await ws.tree("")).filter((e) => !e.dir && e.label).slice(0, 100);
        const timed = async (work) => { const from = performance.now(); for (const f of files) await work(f); return Math.round((performance.now() - from) / files.length * 10) / 10; };
        const together = async () => { const from = performance.now(); await Promise.all(files.map((f) => ws.readFile(f.path))); return Math.round((performance.now() - from) / files.length * 10) / 10; };
        return { n: files.length, workspaceRead: await timed((f) => ws.readFile(f.path)), storeBlob: await timed((f) => home.h.store.getBlob(f.label)), storeTag: await timed(() => home.h.store.getTag("self-edit", "none")), workspaceReadTogether: await together(), storeBlobTogether: await (async () => { const from = performance.now(); await Promise.all(files.map((f) => home.h.store.getBlob(f.label))); return Math.round((performance.now() - from) / files.length * 10) / 10; })(), stat: await timed((f) => ws.stat(f.path)) };
      });
      t.diagnostic(`${name}: one read, ms each over ${cost.n} files: through the workspace ${cost.workspaceRead}; the store by label ${cost.storeBlob}; the store's tag ${cost.storeTag}; a stat ${cost.stat}; workspace reads asked together ${cost.workspaceReadTogether}; store reads by label asked together ${cost.storeBlobTogether}`);

      // 1. One small change to the interface, ROUNDS times: read the surface, patch one word, check the project.
      const steps = { first: [], read: [], patch: [], drawn: [], check: [], total: [], keep: [] };
      // When the Preview's stage is drawn is noted in the page, by the wall clock this test reads too.
      await page.evaluate(() => {
        globalThis.__drawn = [];
        new MutationObserver(() => { const stage = document.querySelector(".aside-surface"); if (stage && stage.dataset.drawn !== globalThis.__last) { globalThis.__last = stage.dataset.drawn; globalThis.__drawn.push({ at: Date.now(), heading: stage.querySelector('[data-surface-id="agents"]')?.textContent ?? null, source: stage.dataset.source }); } })
          .observe(document.getElementById("aside"), { subtree: true, childList: true, attributes: true, attributeFilter: ["data-drawn"] });
      });
      for (let round = 0; round < ROUNDS; round += 1) {
        const word = `Agents ${round}`;
        const done = `The heading now reads ${word}.`;
        // Each tool is asked in a turn of its own, so the time to the next request is that tool's alone.
        const ran = await s.ask(`Rename the Agents heading of the settings screen to "${word}".`, (turn) => (
          turn === 1 ? reply([["r", "surface.read", { path: SURFACE }]], "I will read the screen.")
          : turn === 2 ? reply([["p", "surface.patch", { path: SURFACE, patches: [{ set: "agents", field: "text", value: word }] }]])
          : turn === 3 ? reply([["c", "prism.check", { dir: "ui" }]])
          : reply([], done)), done);
        const [readMs, patchMs, checkMs] = ran.tools;
        // The Preview drew the branch's surface when the patch landed: before its check, and before it is kept.
        const drawn = (await page.evaluate(() => globalThis.__drawn)).filter((d) => d.heading === word);
        assert.ok(drawn.length >= 1, `the Preview drew "${word}" from Q's branch`);
        assert.equal(drawn[0].source, "branch");
        assert.ok(drawn[0].at <= ran.wall[3] + 5, "and drew it before the check was answered");
        steps.drawn.push(Math.max(0, drawn[0].at - ran.wall[1]));
        const checked = resultsOf(ran.bodies[3])[0]?.text ?? "";
        assert.match(resultsOf(ran.bodies[2])[0]?.text ?? "", /written/, "the patch was written on the branch");
        assert.match(checked, /theoremsVerified/, `the check answered with Lean's verdict: ${checked.slice(0, 300)}`);
        assert.deepEqual(await s.review(), [SURFACE], "the branch holds one changed file, a LexLean module");
        assert.ok(!(await s.read(SURFACE)).includes(`text := "${word}"`), "nothing reaches the person's project before they keep it");
        if (steps.keep.length === 0) {
          // The Session tab names the project, Q's change on its branch, and the interface it drew.
          await page.click('#aside [aria-label="New tab"]');
          await page.click('.aside-card[data-card="session"]');
          await page.waitForSelector(`.aside-session [data-path="${SURFACE}"]`);
          assert.match(await page.textContent('.aside-session [data-surface-id="session-env"]'), /hologram/);
          assert.match(await page.textContent('.aside-session [data-surface-id="session-outputs"]'), /AiSettingsSurface/);
          await page.click(".aside-tab.active .x");
          await page.waitForSelector(".aside-surface");
        }
        const from = performance.now();
        await chat.locator(".changes .btn.primary").click();
        assert.notEqual(await s.until(SURFACE, `text := "${word}"`), null, "Keep all wrote the change to the person's project");
        steps.keep.push(Math.round(performance.now() - from));
        steps.first.push(ran.first); steps.read.push(readMs); steps.patch.push(patchMs); steps.check.push(checkMs); steps.total.push(ran.total);
      }
      // Pointing Q at a part of the preview names that element to the chat: its module as a pill, its id in a line.
      await page.click('#aside [aria-label="Point Q at a part of the screen"]');
      assert.equal(await page.getAttribute('#aside [aria-label="Point Q at a part of the screen"]', "aria-pressed"), "true");
      await page.click('.aside-surface [data-surface-id="agents"]');
      for (let i = 0; i < 50 && !(await chat.locator("textarea").inputValue()); i += 1) await page.waitForTimeout(100);
      assert.match(await chat.locator("textarea").inputValue(), new RegExp(`In ${SURFACE.replace(/[.]/g, "\\.")}, the \\S+ \`agents\``));
      const pill = chat.locator('[aria-label="Remove AiSettingsSurface.lex.tex"]');
      assert.equal(await pill.count(), 1, "the module is a pill of the next message");
      assert.equal(await page.evaluate(() => document.body.classList.contains("aside-picking")), false, "one pick, then the preview answers as before");
      await pill.click();
      await chat.locator("textarea").fill("");
      if (process.env.SCREENSHOTS) await page.screenshot({ path: join(process.env.SCREENSHOTS, `self-edit-${name}-preview.png`) });
      const said = { first: "send to the model's first request", read: "surface.read", patch: "surface.patch", drawn: "the model's patch to the Preview drawn from Q's branch", check: "prism.check after the patch", total: "the whole turn (the model answers at once)", keep: "Keep all to the person's project" };
      const out = {};
      for (const [step, times] of Object.entries(steps)) {
        out[step] = { median: median(times), worst: worst(times) };
        t.diagnostic(`${name}: ${said[step]}: median ${median(times)} ms, worst ${worst(times)} ms, of ${times.join(", ")}`);
      }
      console.log(`# self-edit ${name} ${JSON.stringify({ ready: s.ready, first, open: openMs, ...out })}`);

      // Undo after Keep all puts the person's file back as it was before that keep.
      const last = `text := "Agents ${ROUNDS - 1}"`;
      assert.ok((await s.read(SURFACE)).includes(last));
      await chat.locator(".changes.kept .btn").click();
      const undone = await s.until(SURFACE, last, { not: true, most: 15_000 });
      t.diagnostic(`${name}: Undo after Keep all put the file back in ${undone} ms`);
      assert.notEqual(undone, null, "Undo after Keep all put the person's file back");
      if (ROUNDS > 1) assert.ok((await s.read(SURFACE)).includes(`text := "Agents ${ROUNDS - 2}"`), "as it was before that keep");

      // 2. The frozen core and everything that is not a LexLean module: refused on the branch, each with its reason.
      // (After Undo the change that was kept is the branch's again, to keep or drop: what is there before the refusals.)
      const before = await s.review();
      const refusedDone = "None of those may be changed by me.";
      const refused = await s.ask("Change the door word so that an agent may write the core.", (turn) => (turn === 1 ? reply([
        ["k", "write_file", { path: "agent/app/src/HolospaceDoor.lex.tex", content: "changed" }],
        ["r", "write_file", { path: "app/src/HolospaceCapabilityGate.lex.tex", content: "changed" }],
        ["l", "write_file", { path: "ui/template.lock", content: "changed" }],
        ["c", "write_file", { path: "template-contract.json", content: "{}" }],
        ["d", "delete_file", { path: "agent/app/src/HolospaceDoorProofs.lex.tex" }],
        ["m", "write_file", { path: "ui/README.md", content: "changed" }],
        ["t", "write_file", { path: "ui/prism.toml", content: "changed" }],
        ["v", "write_file", { path: "ui/app/view/app.js", content: "changed" }],
        ["p", "surface.patch", { path: "agent/app/src/NewSurface.lex.tex", module: "NewSurface", patches: [{ add: { id: "home", parent: "", slot: "page" } }] }],
      ]) : reply([], refusedDone)), refusedDone);
      const answers = Object.fromEntries(resultsOf(refused.bodies[1]).map((r) => [r.id, r.text]));
      // A LexLean module of a kernel project is the door word's to refuse; a file that is not a LexLean module is
      // refused before that by the source word, the template's bound files among them.
      for (const id of ["k", "r", "d", "p"]) assert.match(answers[id] ?? "", /"error":"agent.door".*frozen core.*pull request/, `${id} is the frozen core's: ${answers[id]}`);
      for (const id of ["l", "c", "m", "t", "v"]) assert.match(answers[id] ?? "", /"error":"agent.(source|door)"/, `${id} is not an agent's to write: ${answers[id]}`);
      assert.deepEqual(await s.review(), before, "nothing refused is on the branch");

      // 3. A theorem that fails, then holds: Lean's kernel refuses the first on the branch and proves the second.
      const model = await s.read(UI_MODEL);
      const provedDone = "Proved: answering twice gives the request back.";
      const proof = await s.ask("Prove that the interface model answers twice with the request.", (turn) => (
        turn === 1 ? reply([["w", "write_file", { path: UI_MODEL, content: model.replace(BEFORE, THEOREM("answers_twice", "0x00") + BEFORE) }]])
        : turn === 2 ? reply([["c", "prism.check", { dir: "ui" }]])
        : turn === 3 ? reply([["w", "write_file", { path: UI_MODEL, content: model.replace(BEFORE, THEOREM("answers_twice", "request") + BEFORE) }]])
        : turn === 4 ? reply([["c", "prism.check", { dir: "ui" }]])
        : reply([], provedDone)), provedDone);
      const failed = resultsOf(proof.bodies[2])[0]?.text ?? "";
      const held = resultsOf(proof.bodies[4])[0]?.text ?? "";
      assert.doesNotMatch(failed, /"ok":\s*true/, `a false theorem is not proved: ${failed.slice(0, 400)}`);
      assert.match(failed, /answers_twice/, "the refusal names the theorem");
      const heldSummary = JSON.parse(held).report?.summary ?? {};
      assert.ok(JSON.parse(held).report?.ok === true && heldSummary.theoremsVerified === heldSummary.theoremsDeclared && heldSummary.theoremsDeclared >= 2, `the fixed theorem is proved: ${held.slice(0, 400)}`);
      t.diagnostic(`${name}: a false theorem refused in ${proof.tools[1]} ms; its fix proved in ${proof.tools[3]} ms`);
      // Where the refusal points. prism-code's report names the theorem with no file and no line
      // (toolchain-job.mjs: proof.rejected; its members are prism-code's own), so the tool's answer carries the place
      // beside the report (agent-tools.mjs `places`): the module and the line that names the theorem.
      const wanted = model.slice(0, model.indexOf(BEFORE)).split("\n").length + 1;
      assert.deepEqual(JSON.parse(failed).places, [{ theorem: "answers_twice", file: UI_MODEL, line: wanted, column: 3 }], "Q is told where the refused theorem is stated");
      await chat.getByText("Undo all", { exact: false }).last().click().catch(() => {});

      // The budget: each step's median, for this engine.
      const budget = SELF_EDIT_BUDGET_MS[name];
      const over = [["open", openMs], ["patch", out.patch.median], ["check", out.check.median], ["keep", out.keep.median]].filter(([step, ms]) => ms > budget[step]).map(([step, ms]) => `${step}: ${ms} ms, over ${budget[step]} ms`);
      for (const [step, ms] of [["open", openMs], ["patch", out.patch.median], ["check", out.check.median], ["keep", out.keep.median]]) t.diagnostic(`${name}: ${step} ${ms} ms; target ${TARGET_MS[step]} ms ${ms <= TARGET_MS[step] ? "met" : "not met"}`);
      assert.deepEqual(over, [], "every step's median is within its budget");
      assert.deepEqual(s.errors, []);

      // ---- What is still wrong, each held as a test that says when it starts to pass ---------------------------------
      // Keep the heading once more, so the person's project holds a word the shipped screen does not.
      const word = "Agents kept";
      await s.ask(`Rename the Agents heading to "${word}".`, (turn) => (turn === 1 ? reply([["p", "surface.patch", { path: SURFACE, patches: [{ set: "agents", field: "text", value: word }] }]]) : reply([], "Renamed.")), "Renamed.");
      await chat.locator(".changes .btn.primary").click();
      // (This keep comes after an Undo of a keep: before agent-review.mjs's rebase it kept nothing and said nothing.)
      assert.notEqual(await s.until(SURFACE, `text := "${word}"`, { most: 20_000 }), null, "Keep all after an Undo keeps the change");

      // (Before agent-host.mjs's refresh the copy Q works on was read once, when the project opened: Q worked on the old
      // file, and Keep all wrote the old file with Q's change over the person's.)
      await t.test("a change the person made by hand after the project opened is seen by Q and survives a Keep all", async () => {
        const hand = "Approvals, by hand";
        await page.evaluate(async ([path, text]) => { const ws = globalThis.holospaceHome.open.space.workspace; const now = new TextDecoder().decode(await ws.readFile(path)); await ws.writeFile(path, new TextEncoder().encode(now.replace("Approvals and execution", text))); }, [SURFACE, hand]);
        assert.ok((await s.read(SURFACE)).includes(hand));
        const next = "Agents after hand";
        const ran = await s.ask(`Rename the Agents heading to "${next}".`, (turn) => (turn === 1 ? reply([["r", "surface.read", { path: SURFACE }]]) : turn === 2 ? reply([["p", "surface.patch", { path: SURFACE, patches: [{ set: "agents", field: "text", value: next }] }]]) : reply([], "Renamed again.")), "Renamed again.");
        const sawHand = (resultsOf(ran.bodies[1])[0]?.text ?? "").includes(hand);
        await chat.locator(".changes .btn.primary").click();
        assert.notEqual(await s.until(SURFACE, `text := "${next}"`, { most: 20_000 }), null);
        const kept = await s.read(SURFACE);
        assert.ok(sawHand && kept.includes(hand), `Q ${sawHand ? "saw" : "did not see"} the person's change; after Keep all the file ${kept.includes(hand) ? "still holds" : "no longer holds"} it`);
      });

      // (Before agents.mjs followSelf the screen was drawn only from the projection built into the shell: a kept change
      // showed after ui-sync, a new bundle and a release.)
      await t.test("Hologram's own settings screen follows its model: what the person kept is drawn, with no build", async () => {
        const headingOf = (text) => /id := "agents"[^}]*?text := "([^"]*)"/.exec(text)?.[1];
        /** How long until the running screen's heading reads `text`: polled in the page, ms; null when it never does. */
        const screenReads = (text, most = 60_000) => page.evaluate(async ([wanted, limit]) => {
          const from = performance.now();
          while (performance.now() - from < limit) {
            if (document.querySelector('#settings-root [data-surface-id="agents"]')?.textContent === wanted) return Math.round(performance.now() - from);
            await new Promise((done) => setTimeout(done, 5));
          }
          return null;
        }, [text, most]);
        // Opened: the screen is drawn as the person's own Hologram has it now, not as the shell was built.
        const kept = headingOf(await s.read(SURFACE));
        assert.notEqual(kept, "Agents");
        await page.click("#customize");
        const opened = await screenReads(kept);
        assert.notEqual(opened, null, `the screen reads ${kept}, as the person kept it`);
        // The live controls are still there and still answer: the health window's probe held.
        assert.equal(await page.locator("#settings-root #agent-limits").count(), 1);
        assert.deepEqual(await page.evaluate(() => globalThis.holospaceHome.selfScreens.map((x) => x.drawn)), [true]);
        await page.click("#settings-close");
        // Q changes it again and the person keeps it: the running screen follows, with the settings closed or open.
        const next = "Agents, drawn live";
        await s.ask(`Rename the Agents heading to "${next}".`, (turn) => (turn === 1 ? reply([["p", "surface.patch", { path: SURFACE, patches: [{ set: "agents", field: "text", value: next }] }]]) : reply([], "Drawn.")), "Drawn.");
        assert.equal(await page.textContent('#settings-root [data-surface-id="agents"]'), kept, "nothing is drawn on the running screen before the person keeps it");
        await chat.locator(".changes .btn.primary").click();
        const followed = await screenReads(next);
        assert.notEqual(followed, null, "the running screen follows the kept model");
        t.diagnostic(`${name}: the settings screen drawn from the kept model on opening: ${opened} ms; Keep all to the running screen redrawn: ${followed} ms`);
        // Undo puts the screen back with the file.
        await chat.locator(".changes.kept .btn").click();
        assert.notEqual(await screenReads(kept), null, "Undo puts the running screen back");
        await chat.getByText("Undo all", { exact: false }).last().click().catch(() => {});
      });
      if (!(await page.isHidden("#settings"))) await page.click("#settings-close");

      await t.test("the start picker offers any other repository there already is, to open as a project", { todo: "agents.mjs offers Start from scratch, Hologram itself and the projects begun on this page; a person's own repository is not yet opened from here (github.mjs reads any public one the same way)" }, async () => {
        await page.click("#start-pick");
        const offered = await page.$$eval("#pick .opt .name", (all) => all.map((x) => x.textContent));
        await page.keyboard.press("Escape");
        assert.ok(offered.some((option) => /repositor|github|folder/i.test(option)), `offered: ${offered.join(", ")}`);
      });

      await t.test("the IDE link opens this project with the files the person kept", async () => {
        const kept = await s.read(SURFACE);
        const href = await page.getAttribute("#ide", "href");
        assert.equal(href, `./space.html#new=${ID}`);
        const ide = await s.context.newPage();
        try {
          await ide.goto(new URL(href, `${url}agents.html`).href);
          await ide.waitForFunction(() => window.holospace?.terminal !== undefined, null, { timeout: 120_000 });
          const seen = await ide.evaluate(async ([path]) => { const ws = window.holospace.terminal.workspace; const root = (await ws.readDirectory("")).map((e) => e.name); let text = null; try { text = new TextDecoder().decode(await ws.readFile(path)); } catch { text = null; } return { root, text, state: document.getElementById("run-state")?.textContent ?? "" }; }, [SURFACE]);
          assert.ok(seen.root.includes("ui"), `the editor's workspace holds ${JSON.stringify(seen.root)}; the page said: ${seen.state}`);
          assert.equal(seen.text, kept, "and the surface as it was kept");
        } finally { await ide.close(); }
      });

      // The planted defect for the screen: a model LexLean refuses, in the person's own project.
      await t.test("a model LexLean refuses is not drawn on Hologram's running screen", async () => {
        const before = await page.textContent('#settings-root [data-surface-id="agents"]');
        await page.evaluate(async ([path]) => { const ws = globalThis.holospaceHome.open.space.workspace; const now = new TextDecoder().decode(await ws.readFile(path)); await ws.writeFile(path, new TextEncoder().encode(now.replace(/text := "[^"]*", variant := "", action := ""\}\) \(cons \(record SurfaceElement \{id := "approvals"/, 'text := "Refused heading", variant := "", action := ""}) (cons (record NoSuchElement {id := "approvals"'))); }, [SURFACE]);
        assert.ok((await s.read(SURFACE)).includes("NoSuchElement"));
        await page.click("#customize");
        await page.waitForFunction(() => /stays as it is/.test(document.getElementById("status")?.textContent ?? ""), null, { timeout: 120_000, polling: 50 });
        assert.equal(await page.textContent('#settings-root [data-surface-id="agents"]'), before, "the screen is as it was");
        assert.deepEqual(await page.evaluate(() => globalThis.holospaceHome.selfScreens.map((x) => x.drawn)), [false]);
        await page.click("#settings-close");
      });
    } finally { await s.browser.close(); }
  });
}

for (const name of (process.env.BROWSERS ?? "chromium,firefox,webkit").split(",")) {
  // (Before, space.mjs named the store's lock for the app alone, and every project runs the same starter app: a second
  // tab, of this project or of any other, ran from memory, opened an empty workspace and kept nothing.)
  test(`${name}: a second tab on a project follows its files read only and writes once the first closes; another project's tab keeps its own`, { timeout: 300_000 }, async () => {
    const browser = await playwright[name].launch();
    try {
      const context = await browser.newContext({ viewport: { width: 1280, height: 860 } });
      const id = "7ab0".repeat(16), other = "7ab1".repeat(16);
      const errors = [];
      const open = async (project) => { const page = await context.newPage(); page.on("pageerror", noting(errors)); await page.goto(`${url}space.html#new=${project}`); await page.waitForFunction(() => window.holospace?.terminal !== undefined, null, { timeout: 120_000 }); return page; };
      const write = (page, path, text) => page.evaluate(async ([at, body]) => { try { await window.holospace.terminal.workspace.writeFile(at, new TextEncoder().encode(body)); return "written"; } catch (error) { return error?.code ?? String(error?.message ?? error); } }, [path, text]);
      // (A tab is given the store's lock a moment after it opens, later in WebKit: the tab that is to write is waited for.)
      const writeSoon = async (page, path, text) => { let said = "store.locked"; for (let i = 0; i < 400 && said === "store.locked"; i += 1) { said = await write(page, path, text); if (said === "store.locked") await page.waitForTimeout(100); } return said; };
      const listed = (page) => page.evaluate(async () => (await window.holospace.terminal.workspace.readDirectory("")).map((e) => e.name).sort());
      const first = await open(id);
      assert.equal(await writeSoon(first, "note.lex.tex", "kept"), "written");
      const second = await open(id);
      assert.deepEqual(await listed(second), ["note.lex.tex"], "the second tab shows the project's files");
      assert.match(await second.textContent("#run-state"), /open in another tab.*read only/, "and says it reads only");
      // It follows what the first tab writes, and its own write is refused by name, not lost.
      assert.equal(await write(first, "more.lex.tex", "later"), "written");
      assert.deepEqual(await listed(second), ["more.lex.tex", "note.lex.tex"]);
      assert.equal(await write(second, "mine.lex.tex", "second"), "store.locked");
      // Another project, opened while these are: its own files, kept.
      const third = await open(other);
      assert.deepEqual(await listed(third), []);
      assert.equal(await writeSoon(third, "theirs.lex.tex", "other"), "written");
      await third.close();
      const again = await open(other);
      assert.deepEqual(await listed(again), ["theirs.lex.tex"], "another project's tab kept what was written in it");
      await again.close();
      // The first closes: the writing passes to the second.
      await first.close();
      assert.equal(await writeSoon(second, "mine.lex.tex", "second"), "written", "once the first tab closed, the second writes");
      assert.deepEqual(await listed(second), ["mine.lex.tex", "more.lex.tex", "note.lex.tex"]);
      assert.deepEqual(errors, []);
    } finally { await browser.close(); }
  });

  test(`${name}: a first message with no model granted says how to grant one`, { timeout: 300_000 }, async () => {
    const browser = await playwright[name].launch();
    try {
      const context = await browser.newContext({ viewport: { width: 1280, height: 860 } });
      await context.route(`${SOURCE}*`, async (route) => {
        const hex = /([0-9a-f]{64})$/.exec(route.request().url())?.[1];
        try { await route.fulfill({ status: 200, headers: { "access-control-allow-origin": "*", "content-type": "application/octet-stream" }, body: await readFile(new URL(`kappa/${hex}`, MIRROR)) }); }
        catch { await route.fulfill({ status: 404, body: "" }); }
      });
      const page = await context.newPage();
      await page.goto(`${url}agents.html`);
      await page.waitForFunction(() => globalThis.holospaceHome?.h && globalThis.holospaceHome?.ready, null, { timeout: 120_000 });
      const chat = page.frameLocator("#chat");
      await chat.locator("textarea").fill("Rename the Agents heading.");
      await chat.locator("textarea").press("Enter");
      await chat.locator(".thread").getByText(/model/i).first().waitFor({ timeout: 120_000 });
      const said = await chat.locator(".thread").innerText();
      assert.match(said, /Customize|grant a model|add a key/i, `the thread says: ${said.replace(/\s+/g, " ").slice(0, 200)}`);
      assert.match(said, /runs in this tab \(no key/, "and the model in the tab is named");
      // The project that message began has no settings of its own. A model granted now, in Customize, is the one its
      // session may call, at once (agents.mjs settingsFor; agent-session.mjs Auto). Found in the built-in browser:
      // before, such a project never saw the grant.
      await page.click("#customize");
      await page.waitForSelector("#settings-root #agent-model-provider");
      await page.selectOption("#settings-root #agent-model-provider", "local");
      await page.click("#settings-root #agent-model-form button[type=submit]");
      await page.waitForFunction(() => /runs in this tab: its 986 MB/.test(document.getElementById("settings-root").textContent));
      await page.click("#settings-close");
      assert.deepEqual(await page.evaluate(async () => (await globalThis.holospaceHome.open.ai.models()).map((m) => m.model)), ["qwen2.5-coder-1.5b-instruct"]);
    } finally { await browser.close(); }
  });

  // The planted defect for the site's own index: one file's bytes are not the label the index names.
  test(`${name}: a file of Hologram's model whose bytes are not its label is refused, and no project is made`, { timeout: 300_000 }, async () => {
    const browser = await playwright[name].launch();
    try {
      const context = await browser.newContext({ viewport: { width: 1280, height: 860 } });
      await context.route(`**/self/kappa/${PUBLISHED.first}`, (route) => route.fulfill({ status: 200, headers: { "content-type": "application/octet-stream" }, body: "these are not the bytes the label names" }));
      const page = await context.newPage();
      await page.goto(`${url}agents.html`);
      await page.waitForFunction(() => globalThis.holospaceHome?.h && globalThis.holospaceHome?.ready, null, { timeout: 120_000 });
      await page.click("#start-pick");
      await page.click("#pick .opt >> text=Hologram itself");
      await page.waitForFunction(() => /not opened/.test(document.getElementById("status")?.textContent ?? ""), null, { timeout: 120_000, polling: 50 });
      assert.match(await page.textContent("#status"), /Hologram's own model was not opened: .*(not that label|is not a file of the model)/);
      assert.equal(await page.evaluate(() => globalThis.holospaceHome.open ?? null), null, "no project is open");
      assert.equal(await page.evaluate(() => localStorage.getItem("holospace-home-projects") ?? "[]"), "[]", "and none is remembered");
    } finally { await browser.close(); }
  });
}
