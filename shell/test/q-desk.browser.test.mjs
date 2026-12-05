// Q's desk (docs/Q-BOT-PHASE1.md), as a person meets it, in Chromium, Firefox and WebKit: agents.html itself, under its
// own policy, with the pinned toolchain (served by label from the mirror) and a model whose turns are recorded behind
// the provider's address. One journey: make an agent by naming it; give it a task that edits a LexLean module and
// builds it; the File and Terminal tabs follow; take the terminal over mid-run and the agent's next line is refused;
// hand it back and the run finishes; keep the change; reload and find the agent, its conversation and its files; then
// every tab of the panel at 375 px wide; then rename, pin and delete. What is measured is printed as one line per
// engine (MEASURED …) and recorded in docs/Q-BOT-PHASE1.md.
import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { extname, join, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";
import { TOOLCHAIN, memoryBacking, openHolospace } from "../holospace.mjs";
import { inProcessHost } from "../toolchain.mjs";
import { MIRROR, fillMirror, mirrored } from "./toolchain-mirror.mjs";
import { DESK } from "../ui-surfaces.mjs";

const moduleAt = process.env.PLAYWRIGHT_MODULE ?? join(execSync("npm root -g", { encoding: "utf8" }).trim(), "playwright", "index.mjs");
const playwright = await import(pathToFileURL(moduleAt).href);
const root = fileURLToPath(new URL("../", import.meta.url));
const types = { ".html": "text/html", ".mjs": "text/javascript", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".wasm": "application/wasm", ".svg": "image/svg+xml" };

const scratch = await mkdtemp(join(tmpdir(), "q-desk-"));
test.after(() => rm(scratch, { recursive: true, force: true }));
const h = await openHolospace({ base: new URL("../", import.meta.url), fetchBytes: async (url) => new Uint8Array(await readFile(fileURLToPath(url))), backing: memoryBacking(), locks: null });
await fillMirror(await h.toolchain({ fetchBytes: mirrored, kernelFetch: async (url) => new Response(await readFile(fileURLToPath(url))), host: inProcessHost({ dir: scratch }) }).opened());

const server = createServer(async (request, response) => {
  try {
    const pathname = new URL(request.url, "http://localhost").pathname;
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

const sse = (events) => events.map((d) => `event: ${d.type}\ndata: ${JSON.stringify(d)}\n\n`).join("");
const start = { type: "message_start", message: { usage: { input_tokens: 10, output_tokens: 0 } } };
const reply = (calls, text = "") => sse([start,
  ...(text ? [{ type: "content_block_start", index: 0, content_block: { type: "text", text: "" } }, { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } }, { type: "content_block_stop", index: 0 }] : []),
  ...calls.flatMap(([id, name, input], i) => [{ type: "content_block_start", index: i + 1, content_block: { type: "tool_use", id, name: name.replace(/\./g, "__") } }, { type: "content_block_delta", index: i + 1, delta: { type: "input_json_delta", partial_json: JSON.stringify(input) } }, { type: "content_block_stop", index: i + 1 }]),
  { type: "message_delta", delta: { stop_reason: calls.length ? "tool_use" : "end_turn" }, usage: { output_tokens: 5 } }]);
const THEOREM = ["theorem{", "  name: answers_twice,", "  parameters: [request : Bytes],", "  statement: ((dispatch (dispatch request)) = request),", "  proof: simplify{", "    definitions: [dispatch]", "  },", "  axioms: []", "}", "", ""].join("\n");
const BEFORE = "definition{\n  name: application,";
const MODEL = "app/src/App.lex.tex";
const TASK = "Prove that answering a request twice gives the request back, and build the app.";
const DONE = "Added, proved and built: answering twice gives the request back.";
const HELD = "held: the person holds the input; wait for the hand back";
const defer = () => { let go; const wait = new Promise((r) => { go = r; }); return { wait, go }; };

for (const name of (process.env.BROWSERS ?? "chromium,firefox,webkit").split(",")) {
  test(`${name}: an agent is made by name, edits a model and builds it while the panel follows, is taken over and handed back, and is there after a reload`, { timeout: 900_000 }, async () => {
    const browser = await playwright[name].launch();
    try {
      const context = await browser.newContext({ viewport: { width: 1200, height: 860 } });
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", (error) => errors.push(String(error)));
      await page.addInitScript(() => { window.violations = []; document.addEventListener("securitypolicyviolation", (event) => window.violations.push(`${event.violatedDirective} ${event.blockedURI}`)); });
      await context.route(`${SOURCE}*`, async (route) => {
        const hex = /([0-9a-f]{64})$/.exec(route.request().url())?.[1];
        try { await route.fulfill({ status: 200, headers: { "access-control-allow-origin": "*", "content-type": "application/octet-stream" }, body: await readFile(new URL(`kappa/${hex}`, MIRROR)) }); }
        catch { await route.fulfill({ status: 404, body: "" }); }
      });
      // The model's turns. Two of them wait for the person: the third until they have taken the terminal over, the
      // fourth until they have handed it back, so "mid-run" is a place in the run and not a race.
      const prompts = [];
      const gate = { taken: defer(), back: defer(), stop: defer() };
      let model = null;
      await context.route("https://api.anthropic.com/**", async (route) => {
        const request = route.request();
        if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "POST" } });
        const body = JSON.parse(request.postData() ?? "{}");
        prompts.push(body);
        for (const m of body.messages ?? []) for (const c of Array.isArray(m.content) ? m.content : []) {
          if (c.type === "tool_result" && typeof c.content === "string" && c.content.includes("\\\\begin{lexlean}")) { try { model = JSON.parse(c.content); } catch { /* not the file */ } }
        }
        const turn = prompts.length;
        if (turn === 3) await gate.taken.wait;
        if (turn === 4) await gate.back.wait;
        if (turn === 6) await gate.stop.wait;
        const text = turn === 1 ? reply([["r1", "read_file", { path: MODEL }]], "I will read the model.")
          : turn === 2 ? reply([["w1", "write_file", { path: MODEL, content: String(model).replace(BEFORE, THEOREM + BEFORE) }], ["b1", "prism.build", { dir: "." }]], "I will state the guarantee and build.")
          : turn === 3 ? reply([["c1", "prism.check", { dir: "." }]], "I will check it once more.")
          : turn === 4 ? reply([["c2", "prism.check", { dir: "." }]], "You hold the terminal. I will check when it is handed back.")
          : turn === 6 ? reply([["r9", "read_file", { path: MODEL }]], "Reading it again.")
          : reply([], DONE);
        await route.fulfill({ status: 200, headers: { "access-control-allow-origin": "*", "content-type": "text/event-stream" }, body: text });
      });
      const measured = { engine: name };
      const home = (f, arg) => page.evaluate(f, arg);
      const ready = () => page.waitForFunction(() => globalThis.holospaceHome?.h && globalThis.holospaceHome?.ready, null, { timeout: 120_000 });
      const until = async (what, f, ms = 120_000) => { const t0 = Date.now(); for (;;) { const v = await f(); if (v) return v; if (Date.now() - t0 > ms) assert.fail(`waited ${ms} ms for ${what}`); await page.waitForTimeout(100); } };

      // The desktop first, as a visit begins; then the home as its own page.
      await page.goto(url);
      await page.waitForFunction(() => document.body.classList.contains("up"), null, { timeout: 30_000 });
      await page.click("#cta-guest");
      await page.waitForFunction(() => document.body.classList.contains("in-session") && !document.querySelector(".win"), null, { timeout: 30_000 });
      await page.goto(`${url}agents.html`);
      await ready();
      // Home ready after load: the page's own clock at the moment the panel said it was ready, since navigation began.
      measured.homeReadyMs = Math.round(await home(() => globalThis.holospaceHome.timings.ready));
      await home(async () => {
        const { writeSettings, SETTINGS_SCHEMA } = await import("./agent-grants.mjs");
        const home = globalThis.holospaceHome;
        await home.vault.secrets.grant({ name: "anthropic", host: "api.anthropic.com", route: "/v1/", header: "x-api-key", value: "sk-test-not-real" });
        await writeSettings(home.h.store, home.HOME, { schema: SETTINGS_SCHEMA, privacy: "open", allowed: "write", runMode: "auto", budget: { perDay: 1_000_000 }, mcp: [], secrets: ["anthropic"], models: [{ model: "m", provider: "anthropic", secret: "anthropic", providerClass: "standard" }] });
      });

      // ---- the agents: Q is primary, and an agent is made by naming it ------------------------------------------------
      assert.equal(await page.textContent("#agents-title"), DESK["agents.title"]);
      assert.deepEqual(await page.$$eval("#agents .row .name", (all) => all.map((x) => x.textContent)), ["Q"]);
      assert.equal(await page.textContent('#agents [data-agent="Q"] .age'), DESK["agents.primary"]);
      assert.equal(await page.getAttribute('#agents [data-agent="Q"]', "aria-current"), "true");
      await page.click("#new-agent");
      await page.waitForSelector("#agent-card:not([hidden])");
      assert.deepEqual([await page.textContent("#agent-card-title"), await page.textContent("#agent-yes"), await page.textContent("#agent-note")], [DESK["agents.new"], DESK["agents.create"], DESK["agents.hint"]]);
      // A name that is not a name, and Q's own, are refused by the roster word, in words a person reads; nothing is made.
      await page.fill("#agent-name", "9 lives");
      await page.click("#agent-yes");
      await until("the refusal of a malformed name", async () => (await page.textContent("#agent-note")) === DESK["roster.malformed"]);
      await page.fill("#agent-name", "q");
      await page.press("#agent-name", "Enter");
      await until("the refusal of Q's name", async () => (await page.textContent("#agent-note")) === DESK["roster.taken"]);
      assert.deepEqual(await page.$$eval("#agents .row .name", (all) => all.map((x) => x.textContent)), ["Q"]);
      await page.fill("#agent-name", "Scout");
      await page.click("#agent-yes");
      // Made: a project of its own by init, its module written and accepted by LexLean (or it would not be kept), opened.
      await until("the agent to be open", () => home(() => globalThis.holospaceHome.open?.agent?.name === "Scout"), 300_000);
      assert.equal(await page.isHidden("#agent-card"), true);
      assert.deepEqual(await page.$$eval("#agents .row .name", (all) => all.map((x) => x.textContent)), ["Q", "Scout"]);
      assert.equal(await page.textContent("#title"), "Scout");
      assert.equal(await page.getAttribute('#agents [data-agent="Q"]', "aria-current"), "false");
      assert.equal(await page.textContent("#projects"), "", "an agent is listed with the agents, not with the projects");
      const agent = await home(async () => {
        const { readAgent, pathOf } = await import("./agent-roster.mjs");
        const open = globalThis.holospaceHome.open;
        const text = new TextDecoder().decode(await open.space.workspace.readFile(pathOf("Scout")));
        const said = await open.ai.check({ path: pathOf("Scout") });
        return { id: open.id, record: readAgent(text), checked: said.checked, ok: said.ok, path: pathOf("Scout") };
      });
      assert.deepEqual(agent.record, { name: "Scout", role: "", effect: "write", hosts: [], memory: "own", model: "" });
      assert.deepEqual([agent.checked, agent.ok, agent.path], [true, true, "app/src/ScoutAgent.lex.tex"], "the module is a LexLean module LexLean accepts");
      // A second agent of that name is refused; the card closes with Escape.
      await page.click("#new-agent");
      await page.fill("#agent-name", "scout");
      await page.click("#agent-yes");
      await until("the refusal of a taken name", async () => (await page.textContent("#agent-note")) === DESK["roster.taken"]);
      await page.press("#agent-name", "Escape");
      assert.equal(await page.isHidden("#agent-card"), true);

      // ---- a task that edits a LexLean module and builds it; the panel follows ---------------------------------------
      const chat = page.frameLocator("#chat");
      await chat.locator("textarea").fill(TASK);
      const sent = Date.now();
      await chat.locator("textarea").press("Enter");
      // Send to the first word Q shows (the first plain line of a step, or text): the model is recorded, so this is
      // Hologram's own share of it. The "Working" placeholder before it is not a word of the answer.
      await chat.locator(".says .say, .msg.assistant p").first().waitFor({ timeout: 300_000 });
      measured.sendToFirstWordMs = Date.now() - sent;
      await until("the first prompt", async () => prompts.length >= 1);
      assert.match(prompts[0].system.map((s) => s.text).join("\n"), /You are Scout, an agent the person named in Hologram; you work under Q/);
      // The run is now waiting for its third turn. The panel opened itself and followed: the terminal ran the build,
      // and the file the agent wrote is in front, read from its branch and said to be not kept yet.
      await page.waitForSelector("#aside:not([hidden])", { timeout: 300_000 });
      // (The third turn is asked for only once the second turn's write and build have ended.)
      await until("the write and the build to end", async () => prompts.length >= 3, 600_000);
      await until("the file tab in front", async () => (await page.$$eval(".aside-tab [role=tab]", (all) => all.map((x) => [x.textContent, x.getAttribute("aria-selected")]).join("|"))) === "Terminal,false|App.lex.tex,true");
      await page.waitForSelector(".aside-code li");
      assert.equal(await page.getAttribute(".aside-path", "data-from"), "branch");
      assert.match(await page.textContent(".aside-path"), new RegExp(`^${MODEL.replace(/[.]/g, "\\.")} · ${DESK["library.branch"]}$`));
      assert.ok((await page.textContent(".aside-code")).includes("answers_twice"), "the file as the agent wrote it");
      assert.ok(!(await home(async (path) => new TextDecoder().decode(await globalThis.holospaceHome.open.space.workspace.readFile(path)), MODEL)).includes("answers_twice"), "and nothing of it is the person's until they keep it");
      // The Library, under the File tab: what the agent produced, not kept yet.
      assert.equal(await page.textContent(".aside-library h4"), DESK["library.title"]);
      assert.deepEqual(await page.$$eval(".aside-library [data-made]", (all) => all.map((x) => [x.dataset.made, x.dataset.state])), [[MODEL, "branch"]]);
      // One plain line per step in the conversation, in front of the tool cards.
      const lines = () => chat.locator(".says .say").allTextContents();
      assert.deepEqual(await lines(), [`Reading ${MODEL}`, `Editing ${MODEL}`, DESK["step.prism.build"]]);
      assert.ok(await chat.locator(".msg.assistant .says + .tool, .msg.assistant .says ~ .tool").count() >= 1, "the tool cards are still there, after the lines");

      // ---- take over mid-run: the agent's next line is refused ---------------------------------------------------------
      await page.locator(".aside-tab [role=tab]", { hasText: "Terminal" }).click();
      await page.waitForSelector('.aside-hold[data-hold="terminal"]');
      assert.match(await page.textContent(".aside-screen"), /^Q\$ prism-code build \.\n/);
      assert.deepEqual([await page.getAttribute(".aside-hold", "data-holder"), await page.textContent(".aside-hold .says"), await page.textContent(".aside-hold-act")], ["agent", DESK["hold.agent.terminal"], DESK["hold.take"]]);
      // Take-over to Q stopped: from the press to the hold word having given the terminal to the person.
      measured.takeOverMs = await home(async () => {
        const hold = globalThis.holospaceHome.open.desk.hold;
        const t0 = performance.now();
        document.querySelector('.aside-hold-act[data-act="take"]').click();
        while (hold.holder("terminal") !== "person") await new Promise((r) => setTimeout(r, 0));
        return Math.round((performance.now() - t0) * 10) / 10;
      });
      measured.takeOverKernelMs = Math.round((await home(() => globalThis.holospaceHome.timings.takeover)) * 10) / 10;
      await until("the strip to say the person holds it", async () => (await page.getAttribute(".aside-hold", "data-holder")) === "person");
      assert.deepEqual([await page.textContent(".aside-hold .says"), await page.textContent(".aside-hold-act")], [DESK["hold.person.terminal"], DESK["hold.back"]]);
      // The run goes on: its next step is a line in the terminal, and the hold word refuses it. It is not run.
      gate.taken.go();
      await until("the refused line on the screen", async () => (await page.textContent(".aside-screen")).includes(`Q$ prism-code check .\n(not run: ${HELD})\n`), 120_000);
      await until("the model to be told", async () => prompts.length >= 4);
      assert.ok(JSON.stringify(prompts[3].messages.at(-1)).includes(`refused by the holospace's kernel: ${HELD}`), "the agent is told, in the word's own text");
      assert.equal((await lines()).at(-1), "Waiting: you hold the terminal");
      const screenHeld = await page.textContent(".aside-screen");
      assert.equal(screenHeld.split("Q$ prism-code check .").length - 1, 1, "one line was asked for, and it did not run");
      // While they hold it the terminal is the person's: their own line runs.
      await page.fill(".aside-line", "lexlean --version");
      await page.press(".aside-line", "Enter");
      await page.waitForFunction(() => /\$ lexlean --version\nlexlean \d+\.\d+\.\d+/.test(document.querySelector(".aside-screen")?.textContent ?? ""), null, { timeout: 120_000, polling: 200 });
      // What the tab's own LexLean says it is, recorded with the measurements (docs/Q-BOT-PHASE1.md, section 6).
      measured.lexlean = (await page.textContent(".aside-screen")).match(/\$ lexlean --version\n([^\n]*)/)?.[1] ?? null;

      // ---- hand back: the run carries on and finishes -------------------------------------------------------------------
      await page.click('.aside-hold-act[data-act="handback"]');
      await until("the strip to say the agent may type", async () => (await page.getAttribute(".aside-hold", "data-holder")) === "agent");
      gate.back.go();
      await chat.locator(".thread").getByText(DONE).waitFor({ timeout: 600_000 });
      const screenDone = await page.textContent(".aside-screen");
      assert.equal(screenDone.split("Q$ prism-code check .").length - 1, 2, "after the hand back the agent's line ran");
      assert.match(screenDone, /Q\$ prism-code check \.\n(?!\(not run)[\s\S]*passed/);
      // Lean's kernel proved three theorems, and the model was told: the template's own, the guarantee the agent
      // added, and the agent module's (this_agent_holds_no_more_than_the_workspace).
      assert.match(JSON.stringify(prompts[4]), /\\"theoremsVerified\\":\s*3/, "Lean's kernel proved the guarantee, and the model was told");
      assert.deepEqual(await lines(), [`Reading ${MODEL}`, `Editing ${MODEL}`, DESK["step.prism.build"], "Waiting: you hold the terminal", DESK["step.prism.check"]]);

      // ---- the app the agent built, in the App tab; taking it over ------------------------------------------------------
      await page.click('#aside [aria-label="New tab"]');
      assert.deepEqual(await page.$$eval(".aside-card span", (all) => all.map((x) => x.textContent)), ["File", "Terminal", "Preview", "App"]);
      await page.click('.aside-card[data-card="app"]');
      await until("the built app to be shown", async () => (await page.getAttribute(".aside-app-tab", "data-shown").catch(() => null)) === "true", 300_000);
      assert.equal(await page.isVisible(".aside-app"), true);
      assert.deepEqual([await page.getAttribute('.aside-hold[data-hold="view"]', "data-holder"), await page.textContent('.aside-hold[data-hold="view"] .says')], ["agent", DESK["hold.agent.view"]]);
      // A click inside the app is the person's input: it takes the app, with no press of Take over.
      await page.frameLocator(".aside-app").locator("body").click();
      await until("the app to be the person's", async () => (await page.getAttribute('.aside-hold[data-hold="view"]', "data-holder")) === "person");
      // The agent's press on the app is refused while they hold it, and the terminal is still the agent's.
      const pressed = await home(async () => {
        const tools = globalThis.holospaceHome.open.ai.tools;
        const caller = { granted: true, live: true, signed: true, bound: true, scope: "all", allowed: "write", consent: new Set() };
        const [press] = await tools.call([{ id: "v1", name: "view_press", input: { n: 0 } }], caller);
        return { press: press.answer, terminal: globalThis.holospaceHome.open.desk.hold.holder("terminal") };
      });
      assert.deepEqual(pressed, { press: HELD, terminal: "agent" });
      await page.click('.aside-hold[data-hold="view"] .aside-hold-act');
      await until("the app handed back", async () => (await page.getAttribute('.aside-hold[data-hold="view"]', "data-holder")) === "agent");
      const read = await home(async () => {
        const tools = globalThis.holospaceHome.open.ai.tools;
        const caller = { granted: true, live: true, signed: true, bound: true, scope: "all", allowed: "write", consent: new Set() };
        const [r] = await tools.call([{ id: "v2", name: "view_read", input: {} }], caller);
        return { answer: r.answer, shown: r.result?.shown ?? null, text: typeof r.result?.text === "string" };
      });
      assert.deepEqual(read, { answer: "ok", shown: true, text: true }, "handed back, the agent reads the app's own View");

      // ---- keep the change: the file is the person's, and the Library lists it as kept ----------------------------------
      await chat.locator(".changes .btn.primary").click();
      const stored = () => home(async (path) => new TextDecoder().decode(await globalThis.holospaceHome.open.space.workspace.readFile(path)), MODEL);
      await until("Keep all to write the theorem", async () => (await stored()).includes("answers_twice"));
      await page.locator(".aside-tab [role=tab]", { hasText: "App.lex.tex" }).click();
      await until("the Library to say kept", async () => (await page.$$eval(".aside-library [data-made]", (all) => all.map((x) => `${x.dataset.made}:${x.dataset.state}`).join())) === `${MODEL}:kept`);
      assert.equal(await page.getAttribute(".aside-path", "data-from"), "project");

      // ---- reload: the agent, its conversation and its files are there ---------------------------------------------------
      await page.reload();
      await ready();
      await until("the agent to be open again", () => home(() => globalThis.holospaceHome.open?.agent?.name === "Scout" && Number.isFinite(globalThis.holospaceHome.timings.restore)), 300_000);
      const after = page.frameLocator("#chat");
      await after.locator(".thread").getByText(DONE).waitFor({ timeout: 60_000 });
      assert.equal(await page.textContent("#title"), "Scout");
      assert.deepEqual(await after.locator(".msg.user .text").allTextContents(), [TASK]);
      assert.equal(await after.locator(".notice.restored").textContent(), DESK["restore.note"]);
      assert.ok((await after.locator(".msg.assistant .tool .name").allTextContents()).length >= 4, "the steps it took are there as cards");
      // Conversation restored: from reading the chain to the panel having drawn it; and since the reload began.
      const timings = await home(() => globalThis.holospaceHome.timings);
      measured.restoreMs = Math.round(timings.restore);
      measured.restoredSinceReloadMs = Math.round(timings.restoredSinceLoad);
      measured.homeReadyAfterReloadMs = Math.round(timings.ready);
      assert.ok((await stored()).includes("answers_twice"), "the kept file is there");
      assert.equal(prompts.length, 5, "restoring asked nothing of the model");
      await page.click("#aside-toggle");
      await page.click('.aside-card[data-card="file"]');
      await until("the Library after the reload", async () => (await page.$$eval(".aside-library [data-made]", (all) => all.map((x) => `${x.dataset.made}:${x.dataset.state}`).join())) === `${MODEL}:kept`);
      await page.click(".aside-tab.active .x");

      // ---- a run the person stops is there after a reload, as stopped ----------------------------------------------------
      await after.locator("textarea").fill("Read the model again.");
      await after.locator("textarea").press("Enter");
      await until("the sixth turn to be asked", async () => prompts.length >= 6);
      await after.locator(".send.stop").click();
      gate.stop.go();
      await until("the stop to be kept", () => home(async () => { const { conversationsOf } = await import("./agent-session.mjs"); const h = globalThis.holospaceHome.h; const id = globalThis.holospaceHome.open.id; return (await conversationsOf(h.store, `home-${id.slice(0, 40)}`)).some((c) => c.turns.some((x) => x.stopped === "person")); }), 120_000);
      await page.reload();
      await ready();
      await until("the agent open again after the stop", () => home(() => globalThis.holospaceHome.open?.agent?.name === "Scout" && Number.isFinite(globalThis.holospaceHome.timings.restore)), 300_000);
      const stoppedView = page.frameLocator("#chat");
      await stoppedView.locator(".error", { hasText: DESK["restore.stopped"] }).waitFor({ timeout: 60_000 });
      assert.deepEqual(await stoppedView.locator(".msg.user .text").allTextContents(), [TASK, "Read the model again."]);
      assert.equal(prompts.length, 6, "the stopped run asked no more of the model");

      // ---- 375 px wide: the agents, and every tab of the panel -----------------------------------------------------------
      await page.setViewportSize({ width: 375, height: 740 });
      const fits = (selector) => page.$eval(selector, (node) => { const b = node.getBoundingClientRect(); return b.width > 0 && b.height > 0 && b.left >= -0.5 && b.right <= innerWidth + 0.5; });
      const noSideways = () => home(() => document.documentElement.scrollWidth <= innerWidth);
      assert.equal(await page.isHidden("#side"), true, "a narrow window has no sidebar");
      // The agents are reached from the start picker, and one is made from there too.
      await page.click("#start-pick");
      await page.waitForSelector("#pick:not([hidden])");
      assert.deepEqual(await page.$$eval("#pick h4, #pick .opt .name", (all) => all.map((x) => x.textContent)), ["Recents", "Start from scratch", "Hologram itself", "Agents", "Scout", "New agent"]);
      assert.ok(await fits("#pick"));
      await page.locator("#pick .opt", { hasText: DESK["agents.new"] }).click();
      await page.waitForSelector("#agent-card:not([hidden])");
      assert.ok((await fits("#agent-card")) && (await fits("#agent-name")) && (await fits("#agent-yes")) && (await fits("#agent-no")));
      await page.click("#agent-no");
      // The panel, alone on a narrow window: cards, then each tab, each with what it needs within the width.
      await page.click("#aside-toggle");
      await page.waitForSelector("#aside:not([hidden])");
      assert.equal(await page.isHidden("#main"), true);
      for (const kind of ["file", "terminal", "preview", "app"]) assert.ok(await fits(`.aside-card[data-card="${kind}"]`), `the ${kind} card fits`);
      assert.ok(await noSideways());
      await page.click('.aside-card[data-card="file"]');
      await page.waitForSelector(".aside-code li");
      assert.ok((await fits(".aside-filter")) && (await fits(".aside-library")) && (await fits(".aside-files")) && (await fits(".aside-view")) && (await fits(".aside-path")), "the File tab: filter, Library, files and the file itself");
      const stacked = await home(() => { const p = document.querySelector(".aside-pick").getBoundingClientRect(), v = document.querySelector(".aside-view").getBoundingClientRect(); return v.top >= p.bottom - 1 && v.width >= 300 && v.height >= 200; });
      assert.ok(stacked, "the file is under the list, with room to read it");
      await page.locator(".aside-library [data-made]").first().click();
      await until("the kept file shown", async () => (await page.textContent(".aside-code")).includes("answers_twice"));
      await page.click('#aside [aria-label="New tab"]');
      await page.click('.aside-card[data-card="terminal"]');
      assert.ok((await fits(".aside-line")) && (await fits(".aside-screen")) && (await fits('.aside-hold[data-hold="terminal"] .aside-hold-act')) && (await fits('.aside-hold[data-hold="terminal"] .says')), "the Terminal tab: screen, line and who holds it");
      await page.fill(".aside-line", "lexlean --version");
      await page.press(".aside-line", "Enter");
      await page.waitForFunction(() => /lexlean \d+\.\d+\.\d+/.test(document.querySelector(".aside-screen")?.textContent ?? ""), null, { timeout: 120_000, polling: 200 });
      assert.equal(await page.getAttribute('.aside-hold[data-hold="terminal"]', "data-holder"), "person", "typing took the terminal");
      await page.click('.aside-hold[data-hold="terminal"] .aside-hold-act');
      await until("the terminal handed back", async () => (await page.getAttribute('.aside-hold[data-hold="terminal"]', "data-holder")) === "agent");
      await page.click('#aside [aria-label="New tab"]');
      await page.click('.aside-card[data-card="app"]');
      await until("the app tab to settle", async () => (await page.getAttribute(".aside-app-tab", "data-shown").catch(() => null)) !== null, 300_000);
      assert.ok((await fits('.aside-hold[data-hold="view"] .aside-hold-act')) && (await fits(".aside-app-link")), "the App tab: who holds it and the way to the editor");
      assert.ok(await noSideways());
      // The way back to the chat, and the chat as it was.
      assert.ok(await fits(".aside-back"));
      await page.click(".aside-back");
      await page.waitForSelector("#aside", { state: "hidden" });
      assert.equal(await page.isVisible("#chat"), true);
      await page.setViewportSize({ width: 1200, height: 860 });

      // ---- rename, pin, delete --------------------------------------------------------------------------------------------
      const more = () => page.click(`#agents [aria-label="${DESK["agents.more"].replace("{name}", "Scout")}"], #agents .agent-more`);
      await more();
      await page.waitForSelector("#pick:not([hidden])");
      assert.deepEqual(await page.$$eval("#pick .opt .name", (all) => all.map((x) => x.textContent)), [DESK["agents.details"], DESK["agents.rename"], DESK["agents.pin"], DESK["agents.delete"]]);
      await page.locator("#pick .opt", { hasText: DESK["agents.pin"] }).click();
      await until("the pin", () => home(() => JSON.parse(localStorage.getItem("holospace-home-projects")).some((p) => p.agent?.pinned === true)));
      await more();
      assert.deepEqual(await page.$$eval("#pick .opt .name", (all) => all.map((x) => x.textContent)), [DESK["agents.details"], DESK["agents.rename"], DESK["agents.unpin"], DESK["agents.delete"]]);
      // Details: what it may hold, and its model. The choices are what Q holds and the models the person granted.
      await page.locator("#pick .opt", { hasText: DESK["agents.details"] }).click();
      await page.waitForSelector("#agent-details:not([hidden])");
      assert.equal(await page.isHidden("#agent-name"), true);
      assert.deepEqual(await page.$$eval("#agent-holds option", (all) => all.map((x) => [x.value, x.textContent])), [["read", DESK["agents.holds.read"]], ["write", DESK["agents.holds.write"]]]);
      assert.deepEqual(await page.$$eval("#agent-model option", (all) => all.map((x) => [x.value, x.textContent])), [["", DESK["agents.model.q"]], ["m", "m"]]);
      assert.deepEqual([await page.inputValue("#agent-holds"), await page.inputValue("#agent-model")], ["write", ""]);
      await page.selectOption("#agent-holds", "read");
      await page.selectOption("#agent-model", "m");
      await page.click("#agent-yes");
      await page.waitForSelector("#agent-card", { state: "hidden" });
      const detailed = await home(async () => { const { readAgent, pathOf } = await import("./agent-roster.mjs"); const open = globalThis.holospaceHome.open; return { record: readAgent(new TextDecoder().decode(await open.space.workspace.readFile(pathOf("Scout")))), live: open.agent }; });
      assert.deepEqual([detailed.record.effect, detailed.record.model, detailed.live.effect, detailed.live.model], ["read", "m", "read", "m"], "the module says so, LexLean accepted it, and the open agent works under it");
      await more();
      await page.locator("#pick .opt", { hasText: DESK["agents.rename"] }).click();
      await page.waitForSelector("#agent-card:not([hidden])");
      assert.equal(await page.inputValue("#agent-name"), "Scout");
      await page.fill("#agent-name", "Field scout");
      await page.click("#agent-yes");
      await until("the new name", async () => (await page.$$eval("#agents .row .name", (all) => all.map((x) => x.textContent).join())) === "Q,Field scout", 120_000);
      assert.equal(await page.textContent("#title"), "Field scout");
      const renamed = await home(async () => {
        const { readAgent } = await import("./agent-roster.mjs");
        const ws = globalThis.holospaceHome.open.space.workspace;
        const text = new TextDecoder().decode(await ws.readFile("app/src/FieldScoutAgent.lex.tex"));
        const old = await ws.readFile("app/src/ScoutAgent.lex.tex").then(() => true, () => false);
        return { name: readAgent(text).name, old };
      });
      assert.deepEqual(renamed, { name: "Field scout", old: false }, "the module follows the name, and LexLean accepted it");
      // Delete asks first, on a card that says it cannot be undone; the person's press is the yes.
      await page.click("#agents .agent-more");
      await page.locator("#pick .opt", { hasText: DESK["agents.delete"] }).click();
      await page.waitForSelector("#agent-card:not([hidden])");
      assert.equal(await page.textContent("#agent-note"), DESK["agents.delete.ask"].replace("{name}", "Field scout"));
      assert.equal(await page.isHidden("#agent-name"), true);
      await page.click("#agent-yes");
      await until("the agent to be gone", async () => (await page.$$eval("#agents .row .name", (all) => all.map((x) => x.textContent).join())) === "Q", 120_000);
      assert.equal(await page.getAttribute('#agents [data-agent="Q"]', "aria-current"), "true", "Q is who is left");
      const gone = await home(async (id) => {
        const home = globalThis.holospaceHome;
        const space = await home.h.blank({ id });
        const { walk } = await import("./workspace.mjs");
        return { files: (await walk(space.workspace, { path: "", limit: 100 })).filter((e) => !e.dir).length, head: await home.h.store.getTag(`agent/home-${id.slice(0, 40)}`, "head"), last: localStorage.getItem("holospace-home-agent") };
      }, agent.id);
      assert.deepEqual(gone, { files: 0, head: null, last: null }, "its files and its conversation are removed from this browser");

      assert.deepEqual(await home(() => window.violations), [], "nothing the page's policy refuses was asked for");
      assert.deepEqual(errors, []);
      console.log(`MEASURED ${JSON.stringify(measured)}`);
    } finally { await browser.close(); }
  });
}
