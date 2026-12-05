// Q bot, Phase 0: measurements of the Linux machines a holospace runs (docs/Q-BOT-PHASE0.md). Not product code and
// not a test: it asserts nothing, it writes what it saw as one JSON line per run.
//
//   node bench/q-bot-phase0.mjs wake  --engine chromium --os debian [--runs 3]
//   node bench/q-bot-phase0.mjs echo  --engine chromium --os debian
//   node bench/q-bot-phase0.mjs shell --engine chromium --os debian --script bench/workloads/guest.json
//   node bench/q-bot-phase0.mjs esr   --engine chromium            (Firefox ESR inside debian-desktop)
//
// A machine is opened the way a person opens it: space.html with the holo-linux app, #os=<id> naming one machine of
// its catalog (debian, debian-desktop, alpine-desktop). Its parts come from the places machine/sources.json names
// (public IPFS gateways), because this checkout has no machine/dist. Run `npm run precache` first. Playwright is the
// global install, as test/browser.test.mjs takes it (PLAYWRIGHT_MODULE overrides where).
//
// "Cold" is a new browser context: no HTTP cache, no service worker, no stored data. "Warm" is a new page in a
// context that already opened the machine and let all of it stream in.
//
// Memory is the browser's whole process tree as Windows reports it (Win32_Process), sampled once a second: the sum of
// private bytes and of working sets, and the largest single process. It is Windows-only; elsewhere it is null.
import { execSync, spawn } from "node:child_process";
import { appendFile, mkdir, readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, join, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { blake3Hex } from "../vendor/prism-code/src/blake3.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const [mode, ...rest] = process.argv.slice(2);
const arg = (name, fallback = null) => { const at = rest.indexOf(`--${name}`); return at < 0 ? fallback : rest[at + 1]; };
const engine = arg("engine", "chromium");
const os = arg("os", mode === "esr" ? "debian-desktop" : "debian");
const runs = Number(arg("runs", "3"));
const out = arg("out", join(root, "bench", "results.jsonl"));
const shots = arg("shots", null);
const extra = arg("hash", "");
const LONG = 900_000;

const moduleAt = process.env.PLAYWRIGHT_MODULE ?? join(execSync("npm root -g", { encoding: "utf8" }).trim(), "playwright", "index.mjs");
const playwright = await import(pathToFileURL(moduleAt).href);

const types = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".css": "text/css", ".wasm": "application/wasm", ".svg": "image/svg+xml", ".webp": "image/webp", ".holo": "application/octet-stream" };
const server = createServer(async (request, response) => {
  try {
    const pathname = new URL(request.url, "http://localhost").pathname.replace(/\/$/, "/index.html");
    const path = resolve(root, "." + pathname);
    if (!path.startsWith(root.endsWith(sep) ? root : root + sep)) throw new Error("outside");
    // A visitor of the published site has no machine/dist: this checkout's copy is never served, so every part comes from the places the page names.
    if (pathname.startsWith("/machine/dist/")) throw new Error("not published");
    if (pathname.startsWith("/fixtures/")) response.setHeader("access-control-allow-origin", "*");
    response.setHeader("content-type", types[extname(path)] ?? "application/octet-stream");
    response.end(await readFile(path));
  } catch { response.writeHead(404).end(); }
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const site = `http://127.0.0.1:${server.address().port}/`;
const holo = new Uint8Array(await readFile(join(root, "fixtures/holo-linux.holo")));
const address = `blake3:${blake3Hex(holo)}`;
const link = (id) => `${site}space.html#app=${address}&holo=./fixtures/holo-linux.holo&os=${id}${extra ? `&${extra}` : ""}`;

// The browser as a server of its own, so its process id is known and its tree can be measured.
const launched = await playwright[engine].launchServer({ headless: true });
const browser = await playwright[engine].connect(launched.wsEndpoint());
const version = browser.version();

/** Samples the browser's process tree once a second: peak sums and the largest single process. */
function sampler(pid) {
  const peak = { privateBytes: 0, workingSet: 0, largestPrivate: 0, largestWorkingSet: 0, largestName: null, processes: 0, samples: 0 };
  if (process.platform !== "win32") return { peak: null, reset() {}, stop() {} };
  const script = "while($true){ $p = Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,WorkingSetSize,PrivatePageCount,Name | ForEach-Object { '' + $_.ProcessId + ',' + $_.ParentProcessId + ',' + $_.WorkingSetSize + ',' + $_.PrivatePageCount + ',' + $_.Name }; [Console]::Out.WriteLine('#' + ($p -join ';')); Start-Sleep -Milliseconds 1000 }";
  const child = spawn("powershell", ["-NoProfile", "-NonInteractive", "-Command", script], { stdio: ["ignore", "pipe", "ignore"] });
  let pending = "";
  child.stdout.on("data", (chunk) => {
    pending += chunk;
    for (;;) {
      const end = pending.indexOf("\n");
      if (end < 0) break;
      const line = pending.slice(0, end).trim();
      pending = pending.slice(end + 1);
      if (!line.startsWith("#")) continue;
      const rows = line.slice(1).split(";").map((r) => r.split(",")).map(([id, parent, ws, priv, name]) => ({ id: Number(id), parent: Number(parent), ws: Number(ws), priv: Number(priv), name }));
      const tree = new Set([pid]);
      for (let grew = true; grew; ) { grew = false; for (const r of rows) if (tree.has(r.parent) && !tree.has(r.id)) { tree.add(r.id); grew = true; } }
      const mine = rows.filter((r) => tree.has(r.id));
      const priv = mine.reduce((sum, r) => sum + r.priv, 0);
      const ws = mine.reduce((sum, r) => sum + r.ws, 0);
      peak.samples++;
      peak.processes = Math.max(peak.processes, mine.length);
      peak.privateBytes = Math.max(peak.privateBytes, priv);
      peak.workingSet = Math.max(peak.workingSet, ws);
      for (const r of mine) {
        if (r.priv > peak.largestPrivate) { peak.largestPrivate = r.priv; peak.largestName = r.name; }
        peak.largestWorkingSet = Math.max(peak.largestWorkingSet, r.ws);
      }
    }
  });
  return { peak, reset() { for (const key of Object.keys(peak)) peak[key] = key === "largestName" ? null : 0; }, stop() { child.kill(); } };
}
const memory = sampler(launched.process().pid);
const mb = (bytes) => Math.round(bytes / 1e5) / 10;
const peakNow = () => (memory.peak ? { privateMB: mb(memory.peak.privateBytes), workingSetMB: mb(memory.peak.workingSet), largestPrivateMB: mb(memory.peak.largestPrivate), largestWorkingSetMB: mb(memory.peak.largestWorkingSet), largestName: memory.peak.largestName, processes: memory.peak.processes, samples: memory.peak.samples } : null);

/** Counts what a context fetched: bytes on the wire by host, and answers that were refused. */
function counting(context) {
  const net = { bytes: 0, requests: 0, byHost: {}, refused: {}, unsized: 0 };
  const waiting = new Set();
  context.on("requestfinished", (request) => {
    const job = (async () => {
      const host = new URL(request.url()).host;
      let size = 0;
      try { const sizes = await request.sizes(); size = Math.max(0, sizes.responseBodySize) + Math.max(0, sizes.responseHeadersSize); } catch { net.unsized++; }
      net.bytes += size;
      net.requests++;
      net.byHost[host] = (net.byHost[host] ?? 0) + size;
    })();
    waiting.add(job);
    job.finally(() => waiting.delete(job));
  });
  context.on("response", (response) => { if (response.status() >= 400) { const key = `${new URL(response.url()).host} ${response.status()}`; net.refused[key] = (net.refused[key] ?? 0) + 1; } });
  return { net, settle: () => Promise.all([...waiting]), copy: () => JSON.parse(JSON.stringify(net)) };
}

const said = (page, type) => page.evaluate((t) => (window.holospace?.events ?? []).filter((e) => e.type === t).length > 0, type);
const waitSaid = (page, type, timeout = LONG) => page.waitForFunction((t) => window.holospace?.error || (window.holospace?.events ?? []).some((e) => e.type === t), type, { timeout, polling: 50 });

/**
 * Opens one machine in a new page of `context` and times it from the navigation: the page ready, the shell
 * answering ("machine:ready"), the first command answered, and, with a display, the first frame and a click answered.
 */
async function wake(context, id, { counter, label }) {
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error).slice(0, 200)));
  const t0 = Date.now();
  const at = () => Date.now() - t0;
  const run = { label, engine, version, os: id, ms: {}, errors };
  await page.goto(link(id));
  await page.waitForFunction(() => window.holospace?.ready === true || window.holospace?.error, null, { timeout: LONG, polling: 50 });
  run.ms.pageReady = at();
  const state = await page.evaluate(() => ({ error: window.holospace.error ?? null, verdict: window.holospace.verdict, machine: window.holospace.machine ?? null, os: window.holospace.os ?? null, source: window.holospace.source ?? null }));
  Object.assign(run, state);
  if (state.error) run.errorMessage = await page.evaluate(() => window.holospace.events.filter((e) => e.type === "error").map((e) => e.message).join(" | ").slice(0, 600));
  if (state.error || !state.machine) return { page, run };
  // --verbose: how the machine is getting on, every five seconds, on stderr.
  const ticker = rest.includes("--verbose") ? setInterval(async () => {
    const seen = await page.evaluate(async () => ({ events: window.holospace.events.map((e) => e.type + (e.phase ? `:${e.phase}` : "")).join(" "), status: await window.holospace.machineStatus() })).catch((error) => ({ error: String(error).slice(0, 100) }));
    console.error(`# ${at()} ms ${JSON.stringify(seen).slice(0, 900)}`);
  }, 5000) : null;
  page.on("close", () => clearInterval(ticker));
  const display = Boolean(await page.evaluate(() => typeof window.holospace.displayStatus === "function"));
  const prompt = (async () => {
    await waitSaid(page, "machine:ready");
    run.ms.prompt = at();
    run.answered = await page.evaluate(() => window.holospace.events.find((e) => e.type === "machine:ready")?.answered ?? null);
    await counter.settle();
    run.bytesAtPrompt = counter.copy();
    run.statusAtPrompt = await page.evaluate(() => window.holospace.machineStatus()).then(({ hotBytes, streamedBytes, demanded, demandedBytes, demandedMs, cacheHits, absent, warmBytes, retries, compiledAt, compiledError, run }) => ({ hotBytes, streamedBytes, demanded, demandedBytes, demandedMs, cacheHits, absent, warmBytes, retries, compiledAt, compiledError, run }));
    const asked = Date.now();
    run.firstAnswer = await page.evaluate(() => window.holospace.ask("echo ok-$((6*7))"));
    run.ms.firstCommand = at();
    run.ms.firstCommandAlone = Date.now() - asked;
  })();
  const screen = display ? (async () => {
    await waitSaid(page, "machine:screen");
    run.ms.firstFrame = at();
    run.display = await page.evaluate(() => ({ ...window.holospace.machine.display, backend: window.holospace.displayStatus().backend }));
    // "Clickable": a right click in the middle of the screen is answered by the guest drawing something larger than
    // a pointer (a menu). Tried every two seconds until it is.
    const box = await page.locator("#screen").boundingBox();
    for (let tries = 0; tries < 300; tries++) {
      const before = await page.evaluate(() => window.holospace.displayStatus().bytes);
      await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.55);
      await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.55, { button: "right" });
      const drew = await page.waitForFunction((b) => window.holospace.displayStatus().bytes - b > 40_000, before, { timeout: 2000, polling: 25 }).then(() => true, () => false);
      if (drew) { run.ms.clickable = at(); run.clickTries = tries + 1; break; }
    }
    if (shots) { await mkdir(shots, { recursive: true }); await page.screenshot({ path: join(shots, `${engine}-${id}-${label}.png`) }).catch(() => {}); }
    await page.keyboard.press("Escape").catch(() => {});
  })() : Promise.resolve();
  await Promise.all([prompt, screen]);
  return { page, run };
}

/** Waits until all of the machine has streamed in (no RAM page absent), at most `limit` ms. */
async function streamed(page, limit = 600_000) {
  const started = Date.now();
  for (;;) {
    const status = await page.evaluate(() => window.holospace.machineStatus()).catch(() => null);
    if (status?.absent === 0 || status?.streamError || Date.now() - started > limit) return { ms: Date.now() - started, absent: status?.absent ?? null, streamedBytes: status?.streamedBytes ?? null, demanded: status?.demanded ?? null, demandedBytes: status?.demandedBytes ?? null, streamError: status?.streamError ?? null, retries: status?.retries ?? 0 };
    await new Promise((done) => setTimeout(done, 1000));
  }
}

/** A shell on the machine's console for this script: run(command, timeoutMs) gives { out, code, ms }. */
async function shell(page) {
  await page.evaluate(() => {
    const bench = (window.__bench = { seen: "", n: 0 });
    bench.session = window.holospace.terminal((text) => { bench.seen += text; });
  });
  const run = (command, timeoutMs = 120_000) => page.evaluate(async ({ command, timeoutMs }) => {
    const bench = window.__bench;
    const tag = `bq${++bench.n}`;
    const from = bench.seen.length;
    const done = new RegExp(`${tag}-(\\d+)-end`);
    const started = performance.now();
    // The marker is put together by the shell, so its echo as it is typed does not match.
    await bench.session.write(`${command}; echo ${tag}-"$?"-end\r`);
    for (;;) {
      const seen = bench.seen.slice(from);
      const hit = done.exec(seen);
      if (hit) {
        const text = seen.slice(0, hit.index).replace(/\u001b\[[0-9;?]*[ -\/]*[@-~]/g, "").replace(/\r/g, "");
        return { out: text.slice(text.indexOf("\n") + 1).trimEnd(), code: Number(hit[1]), ms: Math.round(performance.now() - started) };
      }
      if (performance.now() - started > timeoutMs) return { out: seen.slice(-2000), code: null, ms: Math.round(performance.now() - started), timedOut: true };
      await new Promise((wait) => setTimeout(wait, 20));
    }
  }, { command, timeoutMs });
  /** Writes a file in the guest from bytes here, as base64 typed in pieces. */
  const put = async (path, bytes) => {
    const text = Buffer.from(bytes).toString("base64");
    await run(`mkdir -p $(dirname ${path}); : > ${path}.b64`);
    for (let at = 0; at < text.length; at += 3000) await run(`echo ${text.slice(at, at + 3000)} >> ${path}.b64`);
    return run(`base64 -d ${path}.b64 > ${path}; rm ${path}.b64; wc -c < ${path}`);
  };
  return { run, put };
}

const record = async (line) => { const text = JSON.stringify({ at: new Date().toISOString(), mode, ...line }); console.log(text); await appendFile(out, text + "\n"); };

try {
  if (mode === "wake") {
    // Cold: a new context each time. The last cold context is kept, the whole machine let in, and reopened warm.
    let kept = null;
    for (let i = 0; i < runs; i++) {
      memory.reset();
      const context = await browser.newContext();
      const counter = counting(context);
      const { page, run } = await wake(context, os, { counter, label: `cold-${i + 1}` });
      run.peak = peakNow();
      if (i === runs - 1 && !run.error) {
        run.wholeMachine = await streamed(page);
        await counter.settle();
        run.bytesWhole = counter.copy();
        run.peakWhole = peakNow();
        kept = context;
      }
      await record(run);
      await page.close();
      if (kept !== context) await context.close();
    }
    for (let i = 0; kept && i < runs; i++) {
      memory.reset();
      const counter = counting(kept);
      const { page, run } = await wake(kept, os, { counter, label: `warm-${i + 1}` });
      run.peak = peakNow();
      await record(run);
      await page.close();
    }
  } else if (mode === "echo") {
    const context = await browser.newContext();
    const { page, run } = await wake(context, os, { counter: counting(context), label: "echo" });
    if (run.error) throw new Error(run.error);
    // 40 keys at random moments, each timed from the write to the first text the machine prints after it.
    const echo = await page.evaluate(async () => {
      let seen = 0;
      let wake = null;
      const session = window.holospace.terminal((text) => { seen += text.length; wake?.(); });
      const printed = () => new Promise((done) => { wake = done; });
      await new Promise((done) => setTimeout(done, 1500));
      const times = [];
      for (let i = 0; i < 40; i++) {
        await new Promise((done) => setTimeout(done, 40 + 40 * Math.random()));
        const before = seen;
        const started = performance.now();
        session.write("k");
        while (seen === before) await printed();
        times.push(performance.now() - started);
      }
      await session.write(String.fromCharCode(21));
      session.close();
      times.sort((x, y) => x - y);
      const round = (x) => Math.round(x * 10) / 10;
      return { keys: times.length, median: round((times[19] + times[20]) / 2), p90: round(times[35]), least: round(times[0]), most: round(times[39]) };
    });
    await record({ label: "echo", engine, version, os, wakeMs: run.ms, echo, peak: peakNow() });
  } else if (mode === "shell") {
    // A script: { files: { "<guest path>": "<path here>" }, steps: [{ name, run, timeoutMs }] }, each step one line.
    const script = JSON.parse(await readFile(arg("script"), "utf8"));
    const context = await browser.newContext();
    const counter = counting(context);
    const { page, run } = await wake(context, os, { counter, label: "shell" });
    if (run.error) throw new Error(run.error);
    await record({ ...run, peak: peakNow() });
    if (script.whole) await record({ label: "whole", engine, os, wholeMachine: await streamed(page) });
    const sh = await shell(page);
    for (const [guest, here] of Object.entries(script.files ?? {})) await record({ label: "put", engine, os, guest, ...(await sh.put(guest, await readFile(resolve(root, here)))) });
    for (const step of script.steps) {
      if (step.page) { await record({ label: "step", engine, os, name: step.name, page: await page.evaluate(step.page).catch((error) => ({ error: String(error) })) }); continue; }
      if (step.sleepMs) { await new Promise((done) => setTimeout(done, step.sleepMs)); continue; }
      const result = await sh.run(step.run, step.timeoutMs ?? 120_000);
      await record({ label: "step", engine, os, name: step.name, run: step.run.slice(0, 300), ...result, out: result.out.slice(-(step.keep ?? 1500)) });
      if (shots && step.shot) await page.screenshot({ path: join(shots, `${engine}-${os}-${step.shot}.png`) }).catch(() => {});
    }
    await counter.settle();
    await record({ label: "end", engine, version, os, peak: peakNow(), status: await page.evaluate(() => window.holospace.machineStatus()).then(({ net, run, absent, streamedBytes, demanded, demandedBytes }) => ({ net, run, absent, streamedBytes, demanded, demandedBytes })), bytes: counter.copy() });
  } else if (mode === "esr") {
    // Firefox ESR inside debian-desktop: stopped if the snapshot left it running, started again on a page, and timed
    // until its window is on the screen (xdotool or wmctrl if the image has one; else the screen's own frames).
    const context = await browser.newContext();
    const counter = counting(context);
    const { page, run } = await wake(context, "debian-desktop", { counter, label: "esr" });
    if (run.error) throw new Error(run.error);
    await record({ ...run, peak: peakNow() });
    const sh = await shell(page);
    const target = arg("url", "file:///tmp/qb.html");
    await sh.run("printf '<!doctype html><title>qbot-local-page</title><h1>qbot local page</h1>' > /tmp/qb.html");
    await record({ label: "esr-before", engine, ...(await sh.run("export DISPLAY=:0; pgrep -a firefox | head -3; command -v xdotool wmctrl xwininfo xprop firefox-esr; free -m | sed -n 2p")) });
    await record({ label: "esr-kill", engine, ...(await sh.run("pkill -f firefox-esr; sleep 3; pgrep -c firefox; true", 120_000)) });
    const shot = async (name) => { if (shots) { await mkdir(shots, { recursive: true }); await page.screenshot({ path: join(shots, `${engine}-esr-${name}.png`) }).catch(() => {}); } };
    await shot("before");
    // The image has no xdotool, wmctrl, xwininfo or xprop, so the window is found on the screen: the time from the
    // command to the first redraw of at least a third of it (a window opening), confirmed by a screenshot then and
    // 30 s later. Firefox's own log and its processes are kept.
    const drawnSince = (from) => page.evaluate((f) => window.holospace.displayStatus().bytes - f, from);
    const third = (1024 * 768 * 4) / 3;
    for (let i = 0; i < runs; i++) {
      const bytes0 = await page.evaluate(() => window.holospace.displayStatus().bytes);
      const started = Date.now();
      const begun = await sh.run(`(firefox-esr '${target}' >/tmp/ff.log 2>&1 &) ; true`);
      let windowMs = null;
      for (let at = 0; at < 300 && windowMs === null; at++) {
        if ((await drawnSince(bytes0)) > third) windowMs = Date.now() - started;
        else await new Promise((done) => setTimeout(done, 1000));
      }
      await shot(`run${i + 1}-window`);
      await new Promise((done) => setTimeout(done, 30_000));
      await shot(`run${i + 1}-later`);
      const after = await sh.run("pgrep -c firefox-esr; tail -5 /tmp/ff.log", 120_000);
      await record({ label: `esr-start-${i + 1}`, engine, version, target, begun: begun.code, commandMs: begun.ms, windowMs, processes: after.out.slice(-600) });
      await sh.run("pkill -f firefox-esr; sleep 5; true", 120_000);
    }
    const net0 = await page.evaluate(() => window.holospace.displayStatus().bytes);
    await sh.run("(firefox-esr http://example.com/ >/tmp/ff2.log 2>&1 &); true");
    await new Promise((done) => setTimeout(done, 90_000));
    await shot("network");
    await record({ label: "esr-network", engine, drawn: await drawnSince(net0), log: (await sh.run("tail -5 /tmp/ff2.log")).out.slice(-600) });
    await record({ label: "esr-end", engine, peak: peakNow(), net: (await page.evaluate(() => window.holospace.machineStatus())).net });
  } else {
    console.error("usage: node bench/q-bot-phase0.mjs wake|echo|shell|esr --engine <name> --os <id> [--runs n] [--script file] [--out file] [--shots dir]");
    process.exitCode = 64;
  }
} catch (error) {
  await record({ label: "failed", engine, version, os, error: String(error?.stack ?? error).slice(0, 1500) });
  process.exitCode = 1;
} finally {
  memory.stop();
  await browser.close().catch(() => {});
  await launched.close().catch(() => {});
  server.close();
}
