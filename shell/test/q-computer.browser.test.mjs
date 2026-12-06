// Q's computer (docs/Q-BOT-PHASE2.md), as a person meets it, in Chromium, Firefox and WebKit: agents.html itself, with
// the pinned toolchain and a model whose turns are recorded behind the provider's address. One journey: Q asks for the
// Linux machine before the person gave it and is refused by the tool word; the person gives it in the Computer tab; Q
// runs a command in Debian and gets its output and exit code, then a script; the person takes the computer over and
// Q's next command is refused by the hold word; the person hands it back and Q carries on; the machine is put to sleep;
// the page is reloaded; Q's next command wakes it as it was, and that wake fetches no piece the browser already holds.
//
// The machine is Debian 13 from the release's catalog (machine/sources.json), served from MACHINE_KAPPA when it is set
// (the owner's Storj folder by default, which this network reaches; the IPFS gateways of sources.json do not answer
// here). WebKit here has no private file system for a worker (navigator.storage.getDirectory is undefined), so it keeps
// no pieces and cannot sleep by name: there the test holds it to saying so, and to staying awake with its state.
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
import { blake3Hex } from "../vendor/prism-code/src/blake3.mjs";

const moduleAt = process.env.PLAYWRIGHT_MODULE ?? join(execSync("npm root -g", { encoding: "utf8" }).trim(), "playwright", "index.mjs");
const playwright = await import(pathToFileURL(moduleAt).href);
const root = fileURLToPath(new URL("../", import.meta.url));
const types = { ".html": "text/html", ".mjs": "text/javascript", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".wasm": "application/wasm", ".svg": "image/svg+xml" };
// Where the machine comes from is what a person gets: machine/sources.json's first place (the owner's Storj folder,
// decision B17). MACHINE_KAPPA names another place, given to the pages as their #kappa=/?kappa= override.
const OVERRIDE = process.env.MACHINE_KAPPA ?? null;
// Holo Linux's app (decision B8), which names the release's catalog: the IDE opens it as a person would.
const HOLO = `blake3:${blake3Hex(new Uint8Array(await readFile(join(fileURLToPath(new URL("../", import.meta.url)), "fixtures/holo-linux.holo"))))}`;

const scratch = await mkdtemp(join(tmpdir(), "q-computer-"));
test.after(() => rm(scratch, { recursive: true, force: true }));
const h = await openHolospace({ base: new URL("../", import.meta.url), fetchBytes: async (url) => new Uint8Array(await readFile(fileURLToPath(url))), backing: memoryBacking(), locks: null });
await fillMirror(await h.toolchain({ fetchBytes: mirrored, kernelFetch: async (url) => new Response(await readFile(fileURLToPath(url))), host: inProcessHost({ dir: scratch }) }).opened());

const server = createServer(async (request, response) => {
  try {
    const pathname = new URL(request.url, "http://localhost").pathname;
    const path = resolve(root, "." + (pathname === "/" ? "/index.html" : pathname));
    assert.ok(path.startsWith(root.endsWith(sep) ? root : root + sep));
    // This checkout's own machine/dist is never served: every part of the machine comes from the places the page names.
    if (pathname.startsWith("/machine/dist/")) throw new Error("not published here");
    response.setHeader("content-type", types[extname(path)] ?? "application/octet-stream");
    response.end(await readFile(path));
  } catch { response.writeHead(404).end(); }
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const url = `http://127.0.0.1:${server.address().port}/`;
test.after(() => server.close());
const SOURCE = `${TOOLCHAIN.source}${TOOLCHAIN.store}`;

// The published machine's packs, by label: a wake that asks for one of these asked for pieces.
const sources = JSON.parse(await readFile(join(root, "machine/sources.json"), "utf8"));
const KAPPA = OVERRIDE ?? sources.sources[0];
// The IPFS gateways after it: unreachable in this test, as they are on the owner's network.
const GATEWAYS = sources.sources.filter((place) => place !== KAPPA);
const catalog = await (await fetch(new URL(sources.release.catalog.slice(7), KAPPA))).json();
const debian = await (await fetch(new URL(catalog.machines.find((m) => m.id === "debian").machine.slice(7), KAPPA))).json();
const PACKS = new Set([debian.named.hot.pack, debian.named.hot.gz, debian.named.warm.pack, ...debian.named.cold].filter(Boolean).map((l) => l.slice(7)));

const sse = (events) => events.map((d) => `event: ${d.type}\ndata: ${JSON.stringify(d)}\n\n`).join("");
const start = { type: "message_start", message: { usage: { input_tokens: 10, output_tokens: 0 } } };
const reply = (calls, text = "") => sse([start,
  ...(text ? [{ type: "content_block_start", index: 0, content_block: { type: "text", text: "" } }, { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } }, { type: "content_block_stop", index: 0 }] : []),
  ...calls.flatMap(([id, name, input], i) => [{ type: "content_block_start", index: i + 1, content_block: { type: "tool_use", id, name: name.replace(/\./g, "__") } }, { type: "content_block_delta", index: i + 1, delta: { type: "input_json_delta", partial_json: JSON.stringify(input) } }, { type: "content_block_stop", index: i + 1 }]),
  { type: "message_delta", delta: { stop_reason: calls.length ? "tool_use" : "end_turn" }, usage: { output_tokens: 5 } }]);
const FIRST = "uname -sr; echo to-stderr >&2; exit 7";
const SCRIPT = "printf 'echo script-ran-$((6*7))\\n' > hello.sh && bash hello.sh && date +%s%N > kept.txt";
const HELD = "held: the person holds the input; wait for the hand back";
const defer = () => { let go; const wait = new Promise((r) => { go = r; }); return { wait, go }; };
/** The result Q was given for a call, from the request that followed it. */
const resultOf = (prompt, id) => { for (const m of prompt.messages) for (const c of Array.isArray(m.content) ? m.content : []) if (c.type === "tool_result" && c.tool_use_id === id) return c; return null; };

for (const name of (process.env.BROWSERS ?? "chromium,firefox,webkit").split(",")) {
  test(`${name}: Q runs commands in Debian with their exit codes, is refused while the person holds the computer, and finds it as it was after a sleep and a reload`, { timeout: 1_800_000 }, async () => {
    const browser = await playwright[name].launch();
    try {
      // WebKit: once the page's service worker controls it, Playwright no longer routes the page's requests, even those
      // the worker passes straight through (sw.js answers only its own origin's GETs). Q's model calls then went to the
      // real API (401) instead of this test's stand-in, and Q stopped. The worker is kept out of WebKit's run; the
      // journey does not rest on it.
      const context = await browser.newContext({ viewport: { width: 1280, height: 860 }, ...(name === "webkit" ? { serviceWorkers: "block" } : {}) });
      const page = await context.newPage();
      const errors = [];
      // What the page asked that failed, and what it logged as an error: kept for a diagnosis, never a failure itself
      // (a test server lacks files a site has, such as home/app.holo).
      const noise = [];
      page.on("pageerror", (error) => errors.push(String(error)));
      page.on("response", (r) => { if (r.status() >= 400) noise.push(`${r.status()} ${r.request().method()} ${r.url().slice(0, 200)}`); });
      page.on("console", (m) => { if (m.type() === "error") noise.push(`console: ${m.text().slice(0, 300)} at ${m.location()?.url ?? "?"}`); });
      await context.route(`${SOURCE}*`, async (route) => {
        const hex = /([0-9a-f]{64})$/.exec(route.request().url())?.[1];
        try { await route.fulfill({ status: 200, headers: { "access-control-allow-origin": "*", "content-type": "application/octet-stream" }, body: await readFile(new URL(`kappa/${hex}`, MIRROR)) }); }
        catch { await route.fulfill({ status: 404, body: "" }); }
      });
      // A first visit with the IPFS gateways unreachable still wakes debian: every request to them fails.
      const gatewaysAsked = [];
      for (const place of GATEWAYS) await context.route(`${new URL(place).origin}/**`, (route) => { gatewaysAsked.push(route.request().url()); return route.abort("connectionrefused"); });
      // What the machine's places were asked for, from the reload on: a pack's label is a piece fetched.
      const asked = { on: false, packs: [], bytes: 0 };
      // 100% serverless: every request the page makes is to its own static site, to the folder serving the machine's
      // objects by their BLAKE3 labels, or to the model provider the person named. Nothing else, and no WebSocket.
      const elsewhere = [];
      // From Q's home on: the desktop page a visit starts on loads its wallpaper through a Cloudflare Worker (an image
      // proxy), which is the desktop's and is reported in docs/Q-BOT-PHASE2.md, not this page's.
      const watching = { on: false };
      page.on("websocket", (ws) => elsewhere.push(`websocket ${ws.url()}`));
      context.on("request", (request) => {
        if (!watching.on) return;
        const at = request.url();
        if (at.startsWith(url) || at.startsWith(SOURCE) || at.startsWith("https://api.anthropic.com/") || /^(data|blob):/.test(at)) return;
        if ([KAPPA, ...sources.sources].some((place) => at.startsWith(place) && /^[0-9a-f]{64}$/.test(at.slice(place.length)))) return;
        elsewhere.push(at);
      });
      context.on("requestfinished", async (request) => {
        if (!asked.on || !request.url().startsWith(KAPPA)) return;
        const hex = request.url().slice(KAPPA.length);
        if (PACKS.has(hex)) asked.packs.push(hex);
        asked.bytes += (await request.sizes().catch(() => ({ responseBodySize: 0 }))).responseBodySize;
      });
      // The model's turns. Three wait for the person: for the machine to be given, for the take-over, for the hand back.
      const prompts = [];
      const gate = { given: defer(), taken: defer(), back: defer() };
      await context.route("https://api.anthropic.com/**", async (route) => {
        const request = route.request();
        if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "POST" } });
        prompts.push(JSON.parse(request.postData() ?? "{}"));
        const turn = prompts.length;
        if (turn === 2) await gate.given.wait;
        if (turn === 4) await gate.taken.wait;
        if (turn === 5) await gate.back.wait;
        const text = turn === 1 ? reply([["m0", "machine.run", { command: FIRST }]], "I will run it on the computer.")
          : turn === 2 ? reply([["m1", "machine.run", { command: FIRST }]], "Now that I may, again.")
          : turn === 3 ? reply([["m2", "machine.run", { command: SCRIPT }]], "And a script.")
          : turn === 4 ? reply([["m3", "machine.run", { command: "echo after-take" }]], "One more.")
          : turn === 5 ? reply([["m4", "machine.run", { command: "echo after-back" }]], "Carrying on.")
          : turn === 6 ? reply([], "Done on the computer.")
          : turn === 7 ? reply([["m5", "machine.run", { command: "cat kept.txt; cat hello.sh" }]], "Reading what I left.")
          : reply([], "It was all there.");
        await route.fulfill({ status: 200, headers: { "access-control-allow-origin": "*", "content-type": "text/event-stream" }, body: text });
      });
      const measured = { engine: name };
      const home = (f, arg) => page.evaluate(f, arg);
      const ready = () => page.waitForFunction(() => globalThis.holospaceHome?.h && globalThis.holospaceHome?.ready, null, { timeout: 120_000 });
      const until = async (what, f, ms = 300_000) => { const t0 = Date.now(); for (;;) { const v = await f(); if (v) return v; if (Date.now() - t0 > ms) assert.fail(`waited ${ms} ms for ${what}`); await page.waitForTimeout(100); } };
      const computer = () => home(async () => ({ state: globalThis.holospaceHome.computer?.state() ?? "asleep", timings: globalThis.holospaceHome.computer?.timings ?? null }));

      await page.goto(url);
      await page.waitForFunction(() => document.body.classList.contains("up"), null, { timeout: 30_000 });
      await page.click("#cta-guest");
      await page.waitForFunction(() => document.body.classList.contains("in-session") && !document.querySelector(".win"), null, { timeout: 30_000 });
      watching.on = true;
      await page.goto(`${url}agents.html${OVERRIDE ? `?kappa=${encodeURIComponent(OVERRIDE)}` : ""}`);
      await ready();
      // The person's own settings, with no machine given: deny by default.
      await home(async () => {
        const { writeSettings, SETTINGS_SCHEMA } = await import("./agent-grants.mjs");
        const home = globalThis.holospaceHome;
        await home.vault.secrets.grant({ name: "anthropic", host: "api.anthropic.com", route: "/v1/", header: "x-api-key", value: "sk-test-not-real" });
        await writeSettings(home.h.store, home.HOME, { schema: SETTINGS_SCHEMA, privacy: "open", allowed: "write", runMode: "auto", budget: { perDay: 1_000_000 }, mcp: [], secrets: ["anthropic"], models: [{ model: "m", provider: "anthropic", secret: "anthropic", providerClass: "standard" }] });
      });

      // ---- not given: the tool word refuses, and the Computer tab says so ---------------------------------------------
      const chat = page.frameLocator("#chat");
      await chat.locator("textarea").fill("Run uname on your computer.");
      await chat.locator("textarea").press("Enter");
      await until("the first refusal to reach the model", async () => prompts.length >= 2, 600_000);
      // (The second turn waits for the person; its request carries the first call's result.)
      assert.equal(resultOf(prompts[1], "m0")?.content, "refused by the holospace's kernel: effectBeyondGrant", "a caller the person did not give the machine is refused by the tool word");
      assert.equal((await computer()).state, "asleep", "and nothing was woken for it");
      await page.waitForSelector(".aside-computer .aside-computer-grant[data-given=false]", { timeout: 60_000 });
      assert.equal(await page.textContent(".aside-computer-grant"), `${DESK["computer.notgiven"]}${DESK["computer.give"]}`);
      await page.click(".aside-computer-give");
      await until("the grant to be kept", async () => (await page.getAttribute(".aside-computer-give", "data-given").catch(() => null)) === "true");
      // Once given, the quiet line says it is shared by the person's agents and not a wall between them.
      assert.equal(await page.textContent(".aside-computer-shared"), DESK["computer.shared"]);
      gate.given.go();

      // ---- given: a command in, stdout, stderr and the exit code out ---------------------------------------------------
      const woke = Date.now();
      await until("the first command's result", async () => prompts.length >= 3, 900_000);
      measured.firstRunWithWakeMs = Date.now() - woke;
      const first = JSON.parse(resultOf(prompts[2], "m1").content);
      assert.match(first.stdout, /^Linux 6\.12\.\S+\n$/);
      assert.equal(first.stderr, "to-stderr\n");
      assert.equal(first.exit_code, 7, "the exit code is the command's own, not read off a screen");
      assert.equal(first.cwd, "/workspace");
      const t1 = (await computer()).timings;
      Object.assign(measured, { wakeColdMs: t1.readyMs, wakeFetchMs: t1.fetchMs, wakeStartMs: t1.startMs, firstRunMs: first.ms });
      await until("the script's result", async () => prompts.length >= 4, 300_000);
      const script = JSON.parse(resultOf(prompts[3], "m2").content);
      assert.deepEqual([script.stdout, script.exit_code], ["script-ran-42\n", 0]);
      measured.scriptMs = script.ms;
      // The panel followed: Q's commands are on the computer's screen, marked, with what came back.
      await until("the computer tab in front", async () => (await page.$$eval(".aside-tab [role=tab][aria-selected=true]", (all) => all.map((x) => x.textContent).join(""))) === DESK["computer.title"]);
      assert.ok((await page.textContent(".aside-computer .aside-screen")).includes(`Q# ${FIRST}\n`), "Q's command on the screen");
      assert.ok((await page.textContent(".aside-computer .aside-screen")).includes("script-ran-42\n(exit 0)\n"), "and what came back");

      // ---- the person takes the computer over: Q's next command is refused ---------------------------------------------
      assert.deepEqual([await page.getAttribute('.aside-hold[data-hold="machine"]', "data-holder"), await page.textContent('.aside-hold[data-hold="machine"] .says')], ["agent", DESK["hold.agent.machine"]]);
      const t0 = Date.now();
      // The console is a real terminal (xterm): the person clicks into it and types, keys as they are.
      await page.waitForSelector('.aside-xterm[data-xterm="ready"]', { timeout: 60_000 });
      await page.click(".aside-xterm");
      await page.keyboard.type("echo person-was-here");
      await page.keyboard.press("Enter");
      await until("the person to hold the computer", async () => (await page.getAttribute('.aside-hold[data-hold="machine"]', "data-holder")) === "person");
      measured.takeOverMs = Date.now() - t0;
      measured.takeOverKernelMs = Math.round((await home(() => globalThis.holospaceHome.timings.takeover)) * 10) / 10;
      assert.equal(await page.textContent('.aside-hold[data-hold="machine"] .says'), DESK["hold.person.machine"]);
      await until("the person's line on the console", async () => (await page.textContent(".aside-computer .aside-screen")).includes("person-was-here\n"));
      gate.taken.go();
      await until("Q's refused command to reach the model", async () => prompts.length >= 5);
      assert.equal(resultOf(prompts[4], "m3")?.content, `refused by the holospace's kernel: ${HELD}`, "while the person holds the computer, Q's command is not run");
      assert.ok(!(await page.textContent(".aside-computer .aside-screen")).includes("\nafter-take\n"), "and nothing of it ran: the command is on the screen, its output is not");
      await page.click('.aside-hold[data-hold="machine"] .aside-hold-act[data-act="handback"]');
      await until("the hand back", async () => (await page.getAttribute('.aside-hold[data-hold="machine"]', "data-holder")) === "agent");

      // ---- the IDE: the same machine, the same files, the same hold ----------------------------------------------------
      // Holo Linux's app in space.html, the editor's page, opening debian: it attaches to the machine Q's home runs
      // (machine-share.mjs: a Web Lock picks the page that runs it, a BroadcastChannel carries the rest).
      const shared = true;
      let ide = null;
      const ideSaw = [];
      if (shared) {
        ide = await context.newPage();
        ide.on("pageerror", (error) => errors.push(`ide: ${error}`));
        const i0 = Date.now();
        await ide.goto(`${url}space.html#app=${HOLO}&holo=./fixtures/holo-linux.holo&os=debian${OVERRIDE ? `&kappa=${encodeURIComponent(OVERRIDE)}` : ""}`);
        await ide.waitForFunction(() => window.holospace?.error || (window.holospace?.events ?? []).some((e) => e.type === "machine:ready"), null, { timeout: 300_000, polling: 100 });
        assert.equal(await ide.evaluate(() => window.holospace.error), null);
        measured.ideAttachMs = Date.now() - i0;
        assert.equal(await ide.evaluate(() => window.holospace.machine?.attached), true, "the IDE attached to the machine Q's home runs: no second machine");
        assert.ok((await ide.evaluate(() => window.holospace.machineRecent())).includes("person-was-here"), "and sees its console as it is");
        await ide.evaluate(() => { window.seen = ""; window.holospace.machineConsole((text) => { window.seen += text; }); });
        // One set of files: the script Q wrote in the guest's /workspace is in the IDE's workspace (machine-workspace.mjs).
        const f0 = Date.now();
        await until("Q's file in the IDE", () => ide.evaluate(() => window.holospace.workspaceLink.read("hello.sh").then((b) => new TextDecoder().decode(b), () => null)), 60_000);
        measured.guestToIdeMs = Date.now() - f0;
        const f1 = Date.now();
        await ide.evaluate(() => window.holospace.workspaceLink.write("from-ide.txt", new TextEncoder().encode("written in the IDE\n")));
        await until("the IDE's file in the guest", async () => (await home(() => globalThis.holospaceHome.computer.run("cat from-ide.txt"))).stdout === "written in the IDE\n", 60_000);
        measured.ideToGuestMs = Date.now() - f1;
        // One rule for input: the person typing in the IDE's terminal takes the machine in Q's home.
        await ide.evaluate(() => window.holospace.machineType("echo typed-in-the-ide\r"));
        await until("the IDE's typing to take the machine", async () => (await page.getAttribute('.aside-hold[data-hold="machine"]', "data-holder")) === "person");
        await page.click('.aside-hold[data-hold="machine"] .aside-hold-act[data-act="handback"]');
        await until("the hand back", async () => (await page.getAttribute('.aside-hold[data-hold="machine"]', "data-holder")) === "agent");
      }
      gate.back.go();
      await until("Q's command after the hand back", async () => prompts.length >= 6, 300_000).catch(async (error) => {
        // What the machine and the page were doing, for whoever reads the failure.
        const said = await home(async () => {
          const c = globalThis.holospaceHome.computer;
          const status = await c.status().catch((e) => String(e));
          const ls = await Promise.race([c.run("ls -la /workspace/.hs-tasks; ps -eo pid,stat,args | grep -v ']$' | tail -25"), new Promise((r) => setTimeout(() => r("no answer in 20 s"), 20_000))]);
          return { state: status.state, absent: status.lazy?.absent, ls, holder: document.querySelector('.aside-hold[data-hold="machine"]')?.dataset.holder, screen: document.querySelector(".aside-computer .aside-screen")?.textContent.slice(-1500) };
        }).catch((e) => String(e));
        const agent = await home(() => ({ working: [...(globalThis.holospaceHome.working ?? [])], task: globalThis.holospaceHome.task ?? null, since: globalThis.holospaceHome.since ?? null })).catch((e) => String(e));
        const chatLast = await chat.locator(".msg").allTextContents().then((all) => all.slice(-4).map((t) => t.slice(0, 200))).catch((e) => String(e));
        console.log(`DIAGNOSIS ${JSON.stringify({ prompts: prompts.length, said, errors: errors.slice(-10), noise: noise.slice(-12), agent, chatLast })}`);
        throw error;
      });
      assert.deepEqual(JSON.parse(resultOf(prompts[5], "m4").content).stdout, "after-back\n");
      if (shared) {
        // A line Q runs is on the IDE's terminal too, marked as Q's, with what came back.
        await until("Q's line in the IDE's terminal", () => ide.evaluate(() => {
          // Q's line, then what came back; the guest's own prompt may be drawn between the two, as in any terminal.
          const seen = window.seen.replace(/\r/g, "").replace(/\u001b\[[0-9;]*m/g, "");
          const at = seen.indexOf("Q# echo after-back\n");
          return at >= 0 && /after-back\n\(exit 0\)\n/.test(seen.slice(at + "Q# echo after-back\n".length));
        }), 60_000);
        await ide.close();
      }
      await chat.locator(".msg.assistant p", { hasText: "Done on the computer." }).waitFor({ timeout: 120_000 });

      // ---- to sleep, then a reload --------------------------------------------------------------------------------------
      // In every engine: where a worker has no private file system (Playwright's WebKit on Windows), the pieces are kept
      // in IndexedDB (machine-store.mjs), and the machine sleeps and wakes all the same.
      measured.backing = await home(async () => (await globalThis.holospaceHome.computer.status()).lazy?.store?.backing ?? null);
      const s0 = Date.now();
      // It sleeps by itself once nobody uses it (here, asked at once rather than after the idle time).
      home(() => globalThis.holospaceHome.computer.sleep()).catch(() => {});
      await until("the machine asleep", async () => { const c = await computer(); if (c.state === "awake" && c.timings?.sleepError) assert.fail(`the sleep was refused: ${c.timings.sleepError}`); return c.state === "asleep"; }, 1_200_000);
      measured.sleepMs = Date.now() - s0;
      measured.slept = (await computer()).timings.slept;
      assert.ok(measured.slept.pieces > 50_000 && measured.slept.manifestBytes > 0, "the whole machine, named");
      asked.on = true;
      await page.reload();
      await ready();
      await chat.locator("textarea").fill("What did you leave on the computer?");
      const w0 = Date.now();
      await chat.locator("textarea").press("Enter");
      await until("the command after the reload", async () => prompts.length >= 8, 600_000);
      measured.wakeAfterReloadRunMs = Date.now() - w0;
      const back = JSON.parse(resultOf(prompts[7], "m5").content);
      assert.match(back.stdout, /^\d{19}\necho script-ran-\$\(\(6\*7\)\)\n$/, "the files written before the sleep are there");
      const t2 = (await computer()).timings;
      const after = await home(async () => (await globalThis.holospaceHome.computer.status()).lazy ?? {});
      Object.assign(measured, { wakeFromSleepMs: t2.readyMs, wakeFrom: t2.from, secondWakePacks: asked.packs.length, secondWakeBytes: asked.bytes, secondWakeDemanded: after.demanded, storedPieces: after.store?.pieces });
      assert.equal(t2.from, "sleep");
      // With the private file system every piece is read synchronously from the store: nothing is fetched again. With
      // IndexedDB, what is read ahead (RAM, the hot pack) is not fetched; a disk block the guest reads before it is read
      // ahead is fetched again, and the count is recorded.
      measured.gatewaysAsked = gatewaysAsked.length;
      console.log(`MEASURED ${JSON.stringify(measured)}`);
      if (measured.backing === "opfs") assert.deepEqual(asked.packs, [], "a second visit fetches no piece the browser already holds");
      assert.deepEqual(errors, []);
      assert.deepEqual(elsewhere, [], "no request but to the static site, the machine's objects by label, and the person's model");
    } finally {
      await browser.close();
    }
  });
}
