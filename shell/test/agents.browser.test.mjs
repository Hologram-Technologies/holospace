// The agent-first home (docs/HOLO-BUILD-PLAN.md, step 1.18), in Chromium, Firefox and WebKit, as a person meets it:
// agents.html itself, under its own policy, with the pinned toolchain (served by label from the mirror, as the
// toolchain's own browser test serves it) and a model whose turns are recorded behind the provider's address.
// One sentence typed with "Start from scratch" begins a project of its own with prism-code's init, the agent adds a
// guarantee to its LexLean model and Lean's kernel proves it, the change is the person's to keep, and the IDE link
// names that project. The page asks nothing of any host but its own, the toolchain's κ folder and the provider.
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

const moduleAt = process.env.PLAYWRIGHT_MODULE ?? join(execSync("npm root -g", { encoding: "utf8" }).trim(), "playwright", "index.mjs");
const playwright = await import(pathToFileURL(moduleAt).href);
const root = fileURLToPath(new URL("../", import.meta.url));
const types = { ".html": "text/html", ".mjs": "text/javascript", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".wasm": "application/wasm", ".svg": "image/svg+xml" };

// Every file a job takes, in the mirror, from Node first (a page finds there only what was asked for here).
const scratch = await mkdtemp(join(tmpdir(), "agents-home-"));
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

// The model's turns, recorded, in the provider's own event stream.
const sse = (events) => events.map((d) => `event: ${d.type}\ndata: ${JSON.stringify(d)}\n\n`).join("");
const start = { type: "message_start", message: { usage: { input_tokens: 10, output_tokens: 0 } } };
const reply = (calls, text = "") => sse([start,
  ...(text ? [{ type: "content_block_start", index: 0, content_block: { type: "text", text: "" } }, { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } }, { type: "content_block_stop", index: 0 }] : []),
  ...calls.flatMap(([id, name, input], i) => [{ type: "content_block_start", index: i + 1, content_block: { type: "tool_use", id, name: name.replace(/\./g, "__") } }, { type: "content_block_delta", index: i + 1, delta: { type: "input_json_delta", partial_json: JSON.stringify(input) } }, { type: "content_block_stop", index: i + 1 }]),
  { type: "message_delta", delta: { stop_reason: calls.length ? "tool_use" : "end_turn" }, usage: { output_tokens: 5 } }]);
const THEOREM = ["theorem{", "  name: answers_twice,", "  parameters: [request : Bytes],", "  statement: ((dispatch (dispatch request)) = request),", "  proof: simplify{", "    definitions: [dispatch]", "  },", "  axioms: []", "}", "", ""].join("\n");
const BEFORE = "definition{\n  name: application,";
const MODEL = "app/src/App.lex.tex";
const DONE = "Added and proved: answering twice gives the request back.";

for (const name of (process.env.BROWSERS ?? "chromium,firefox,webkit").split(",")) {
  test(`${name}: one sentence from scratch begins a Prism app, the agent proves a guarantee, and the IDE link names the project`, { timeout: 600_000 }, async () => {
    const browser = await playwright[name].launch();
    try {
      const context = await browser.newContext({ viewport: { width: 1200, height: 860 } });
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", (error) => errors.push(String(error)));
      await page.addInitScript(() => { window.violations = []; document.addEventListener("securitypolicyviolation", (event) => window.violations.push(`${event.violatedDirective} ${event.blockedURI}`)); });
      // Every host the page asks: its own, the toolchain's κ folder (answered from the mirror) and the provider.
      const hosts = new Set();
      // (A blob: or data: address is of this page's own making and names no host.)
      context.on("request", (request) => { try { const at = new URL(request.url()); if (at.protocol === "http:" || at.protocol === "https:") hosts.add(at.host); } catch { /* not an address */ } });
      await context.route(`${SOURCE}*`, async (route) => {
        const hex = /([0-9a-f]{64})$/.exec(route.request().url())?.[1];
        try { await route.fulfill({ status: 200, headers: { "access-control-allow-origin": "*", "content-type": "application/octet-stream" }, body: await readFile(new URL(`kappa/${hex}`, MIRROR)) }); }
        catch { await route.fulfill({ status: 404, body: "" }); }
      });
      const prompts = [];
      let model = null;
      await context.route("https://api.anthropic.com/**", async (route) => {
        const request = route.request();
        if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "POST" } });
        const body = JSON.parse(request.postData() ?? "{}");
        prompts.push(body);
        // Each turn is written from what the agent has on its branch when it is asked.
        for (const m of body.messages ?? []) for (const c of Array.isArray(m.content) ? m.content : []) {
          if (c.type === "tool_result" && typeof c.content === "string" && c.content.includes("\\\\begin{lexlean}")) { try { model = JSON.parse(c.content); } catch { /* not the file */ } }
        }
        const turn = prompts.length;
        const text = turn === 1 ? reply([["c1", "lexlean_check", { project: "." }], ["r1", "read_file", { path: MODEL }]], "I will check the model and read it.")
          : turn === 2 ? reply([["w1", "write_file", { path: MODEL, content: String(model).replace(BEFORE, THEOREM + BEFORE) }], ["p1", "prism.check", { dir: "." }]], "I will state the guarantee as the file states its own.")
          : reply([], DONE);
        await route.fulfill({ status: 200, headers: { "access-control-allow-origin": "*", "content-type": "text/event-stream" }, body: text });
      });

      // The site's root boots into the desktop; Continue as guest lands on it, clear. The home (Q's window) is then
      // met as its own page, as its window shows it.
      await page.goto(url);
      await page.waitForFunction(() => document.body.classList.contains("up"), null, { timeout: 30_000 });
      await page.click("#cta-guest");
      await page.waitForFunction(() => document.body.classList.contains("in-session") && !document.querySelector(".win"), null, { timeout: 30_000 });
      // From here on, what the agent's own page reaches is counted: the desktop before it asks only for its wallpaper.
      hosts.clear();
      await page.goto(`${url}agents.html`);
      await page.waitForFunction(() => globalThis.holospaceHome?.h && globalThis.holospaceHome?.ready, null, { timeout: 120_000 });
      // The home as it is met: nothing begun, the IDE link to a new project, "Start from scratch" chosen.
      assert.equal(await page.textContent("#title"), "", "a new chat says nothing at the top");
      assert.equal(await page.frameLocator("#chat").locator(".head").isHidden(), true, "with one chat open and nothing said, no strip of chat tabs");
      assert.equal(await page.inputValue("#start"), "");
      assert.match(await page.getAttribute("#ide", "href"), /space\.html#new$/);

      // The person's own grants, given on this page (here through the page's own store and secret worker; in use,
      // through Customize). The key is a test value and goes to the secret worker alone.
      await page.evaluate(async () => {
        const { writeSettings, SETTINGS_SCHEMA } = await import("./agent-grants.mjs");
        const home = globalThis.holospaceHome;
        const HOME = home.HOME;
        await home.vault.secrets.grant({ name: "anthropic", host: "api.anthropic.com", route: "/v1/", header: "x-api-key", value: "sk-test-not-real" });
        await writeSettings(home.h.store, HOME, { schema: SETTINGS_SCHEMA, privacy: "open", allowed: "write", runMode: "auto", budget: { perDay: 1_000_000 }, mcp: [], secrets: ["anthropic"], models: [{ model: "m", provider: "anthropic", secret: "anthropic", providerClass: "standard" }] });
      });

      // One sentence, typed where a person types it. With nothing said yet, the composer is in the
      // middle of the window; once something is said, the composer is at the bottom, as in the editor.
      const chat = page.frameLocator("#chat");
      const placed = () => chat.locator(".composer").evaluate((c) => { const box = c.getBoundingClientRect(); return { middle: (box.top + box.bottom) / 2 / innerHeight, gap: innerHeight - box.bottom }; });
      const fresh = await placed();
      assert.ok(fresh.middle > 0.3 && fresh.middle < 0.65, `the composer of an empty chat is mid-window (${fresh.middle.toFixed(2)} of its height)`);
      // Nothing over an empty chat's composer but the two pickers, just above it at its left edge.
      assert.equal(await chat.locator(".app.fresh").evaluate((app) => getComputedStyle(app, "::before").content), "none");
      // (The chat's frame is sandboxed with an origin of its own: the composer's place is read in the frame.)
      await page.evaluate((box) => { window.__composer = box; }, await chat.locator(".composer").evaluate((c) => { const b = c.getBoundingClientRect(); return { top: b.top, left: b.left }; }));
      const over = await page.evaluate(() => { const w = document.getElementById("where").getBoundingClientRect(), f = document.getElementById("chat").getBoundingClientRect(); const c = window.__composer; return { gap: f.top + c.top - w.bottom, left: w.left - (f.left + c.left), floating: document.getElementById("where").classList.contains("floating") }; });
      assert.ok(over.floating && over.gap >= 0 && over.gap <= 12 && Math.abs(over.left) <= 2, JSON.stringify(over));
      // Under the composer, one chip for the most likely next mode; it sets the mode, shown as a chip with an x.
      assert.equal(await chat.locator(".suggest").isVisible(), true);
      await chat.locator(".suggest").click();
      assert.equal(await chat.locator(".composer").getAttribute("data-mode"), "plan");
      assert.equal(await chat.locator(".suggest").isHidden(), true);
      await chat.locator(".pick.mode .drop").click();
      assert.equal(await chat.locator(".composer").getAttribute("data-mode"), "agent");
      // The start picker: a panel under it with a search and what there is to start from; Escape closes it.
      await page.click("#start-pick");
      await page.waitForSelector("#pick:not([hidden])");
      assert.equal(await page.getAttribute("#pick-search", "placeholder"), "Search projects…");
      assert.deepEqual(await page.$$eval("#pick h4, #pick .opt .name", (all) => all.map((x) => x.textContent)), ["Recents", "Start from scratch", "Hologram itself", "Agents", "New agent"]);
      assert.equal(await page.getAttribute("#pick .opt", "aria-selected"), "true");
      await page.keyboard.press("Escape");
      await page.waitForSelector("#pick", { state: "hidden" });
      await page.click("#run-pick");
      assert.deepEqual(await page.$$eval("#pick h4, #pick .opt .name", (all) => all.map((x) => x.textContent)), ["Run on", "This tab"]);
      await page.keyboard.press("Escape");
      await chat.locator("textarea").fill("Prove that answering a request twice gives the request back.");
      await chat.locator("textarea").press("Enter");
      await chat.locator(".thread").getByText(DONE).waitFor({ timeout: 300_000 });

      assert.ok((await placed()).gap <= 14, "with a thread, the composer is docked to the bottom");

      // A project of its own, begun by init and named from the person's words; the IDE link names it.
      const made = await page.evaluate(() => ({ id: globalThis.holospaceHome.open.id, name: globalThis.holospaceHome.open.name }));
      assert.match(made.id, /^[0-9a-f]{64}$/);
      assert.equal(made.name, "prove-that-answering-a");
      assert.equal(await page.textContent("#title"), made.name);
      assert.equal(await page.getAttribute("#ide", "href"), `./space.html#new=${made.id}`);
      assert.equal(await page.inputValue("#start"), made.id, "the chat now belongs to that project");
      assert.match(await page.textContent("#projects"), /prove-that-answering-a/);
      assert.match(await page.textContent("#projects"), /Prove that answering a request twice/);

      // What the agent did, as the panel shows it, and what it was handed: the tools, and init's own files to work on.
      const tools = await chat.locator(".tool .name").allTextContents();
      // (A card names its file while the answer streams and may not once it is final: the verb is what is held.)
      assert.deepEqual(tools.map((t) => t.replace(" " + MODEL, "").replace(/ [.]$/, "").trim()), ["lexlean_check", "Read", "Edited", "Ran prism.check"], tools.join(" | "));
      assert.ok(prompts[0].tools.some((t) => t.name === "lexlean_check"));
      assert.ok(JSON.stringify(prompts[2]).includes("theoremsVerified"), "Lean's kernel's verdict reached the model");
      assert.match(JSON.stringify(prompts[2]), /\\"theoremsVerified\\":\s*2/);

      // The change is the person's to keep: before, their workspace has init's model; after Keep all, the theorem.
      const read = () => page.evaluate(async (path) => new TextDecoder().decode(await globalThis.holospaceHome.open.space.workspace.readFile(path)), MODEL);
      assert.ok(!(await read()).includes("answers_twice"), "nothing reaches the person's workspace before they keep it");
      await chat.locator(".changes .btn.primary").click();
      // (Polled from here: a page function that is async answers a promise, which a wait takes for a yes at once.)
      let kept = false;
      for (let i = 0; i < 120 && !kept; i += 1) { kept = (await read()).includes("answers_twice"); if (!kept) await page.waitForTimeout(500); }
      assert.ok(kept, "Keep all wrote the theorem to the person's stored project");
      assert.ok((await read()).includes(BEFORE), "and the rest of the model is as it was");

      // The right panel (agents-aside.mjs): closed until asked for; a tab of cards; the File tab opens the model first
      // and says what LexLean itself says of it; the Terminal tab runs LexLean in the project's own shell.
      // The panel followed the agent while it worked (docs/Q-BOT-PHASE1.md): the terminal for prism.check, then the file
      // it wrote, in front. Its tabs are closed here, and the panel is met again as a person opens it.
      await page.waitForSelector("#aside:not([hidden])");
      assert.deepEqual(await page.$$eval(".aside-tab [role=tab]", (all) => all.map((x) => [x.textContent, x.getAttribute("aria-selected")])), [["Terminal", "false"], [MODEL.split("/").pop(), "true"]]);
      await page.click(".aside-tab.active .x");
      await page.click(".aside-tab.active .x");
      await page.waitForSelector("#aside", { state: "hidden" });
      await page.click("#aside-toggle");
      await page.waitForSelector("#aside:not([hidden])");
      assert.deepEqual(await page.$$eval(".aside-card span", (all) => all.map((x) => x.textContent)), ["File", "Terminal", "Preview", "App"]);
      const beside = await page.evaluate(() => { const m = document.getElementById("main").getBoundingClientRect(), a = document.getElementById("aside").getBoundingClientRect(); return { chat: m.width, panel: a.width, right: innerWidth - a.right, top: a.top }; });
      assert.ok(beside.chat > 200 && beside.panel >= 300 && Math.abs(beside.right) < 1 && beside.top === 0, JSON.stringify(beside));
      await page.click('.aside-card[data-card="file"]');
      await page.waitForSelector(".aside-code li");
      assert.equal(await page.textContent(".aside-file[aria-selected=true] .name"), MODEL.split("/").pop(), "the model is the file shown first");
      assert.match(await page.textContent(".aside-path"), /read only/);
      assert.ok((await page.textContent(".aside-code")).includes("answers_twice"), "the file as the person kept it");
      await page.waitForFunction(() => /LexLean accepts the model/.test(document.querySelector(".aside-said")?.textContent ?? ""), null, { timeout: 120_000, polling: 200 });
      assert.equal(await page.locator(".aside-diag").count(), 0);
      assert.equal(await page.$eval(".aside-code", (code) => code.isContentEditable), false);
      // A second tab: the terminal, in the same project.
      await page.click('#aside [aria-label="New tab"]');
      await page.click('.aside-card[data-card="terminal"]');
      await page.fill(".aside-line", "lexlean --version");
      await page.press(".aside-line", "Enter");
      await page.waitForFunction(() => /lexlean \d+\.\d+\.\d+/.test(document.querySelector(".aside-screen")?.textContent ?? ""), null, { timeout: 120_000, polling: 200 });
      // The screen is the project's one: the line Q ran is on it, marked as Q's, and then the person's own.
      assert.match(await page.textContent(".aside-screen"), /^Q\$ prism-code check \.\n[\s\S]*\n\$ lexlean --version\n/);
      assert.deepEqual(await page.$$eval(".aside-tab [role=tab]", (all) => all.map((x) => [x.textContent, x.getAttribute("aria-selected")])), [[MODEL.split("/").pop(), "false"], ["Terminal", "true"]]);
      // Expanded, the panel has the window but for the sidebar; closing its tabs closes it.
      await page.click('#aside [aria-label="Expand the panel"]');
      assert.equal(await page.isHidden("#main"), true);
      await page.click('#aside [aria-label="Expand the panel"]');
      assert.equal(await page.isVisible("#main"), true);
      await page.click(".aside-tab.active .x");
      await page.click(".aside-tab.active .x");
      await page.waitForSelector("#aside", { state: "hidden" });
      assert.equal(await page.getAttribute("#aside-toggle", "aria-pressed"), "false");

      // Search finds a file of the open project and shows it in the panel; the chat it began is listed under its project.
      await page.click("#side-find");
      await page.waitForSelector("#find:not([hidden])");
      assert.ok((await page.locator(".find-list h4").allTextContents()).includes("Chats"));
      await page.keyboard.type("App.lex");
      await page.waitForFunction(() => [...document.querySelectorAll(".find-row .name")].some((x) => x.textContent === "App.lex.tex"), null, { timeout: 30_000, polling: 100 });
      await page.keyboard.press("Enter");
      await page.waitForSelector("#aside:not([hidden]) .aside-code li");
      assert.match(await page.textContent(".aside-path"), new RegExp(`^${MODEL.replace(/[.]/g, "\\.")} · read only`));
      await page.click(".aside-tab.active .x");
      // Back and forward walk the chats visited: to a new chat, back to the project, and forward again.
      assert.equal(await page.isDisabled("#side-back"), true, "the project was begun in the first chat: nowhere to go back to");
      await page.click("#new-chat");
      for (let i = 0; i < 50 && (await page.inputValue("#start")) !== ""; i += 1) await page.waitForTimeout(100);
      assert.deepEqual([await page.inputValue("#start"), await page.isDisabled("#side-back"), await page.isDisabled("#side-forward")], ["", false, true]);
      await page.click("#side-back");
      for (let i = 0; i < 100 && (await page.inputValue("#start")) !== made.id; i += 1) await page.waitForTimeout(100);
      assert.deepEqual([await page.inputValue("#start"), await page.isDisabled("#side-forward")], [made.id, false]);

      // 100% browser native: no host of ours. The page asked its own origin, the toolchain's κ folder and the provider.
      const own = new URL(url).host;
      assert.deepEqual([...hosts].filter((host) => host !== own).sort(), ["api.anthropic.com", new URL(SOURCE).host].sort());
      assert.deepEqual(await page.evaluate(() => window.violations), [], "nothing the page's policy refuses was asked for");
      assert.deepEqual(errors, []);
    } finally { await browser.close(); }
  });
}
