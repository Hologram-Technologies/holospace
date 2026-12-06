// A stress test of Q's computer, the Linux machine in a tab (docs/LINUX-VM-STRESS.md). Not a test of the suite: it
// asserts nothing and writes what it saw, one JSON file per engine, with screenshots.
//
//   node bench/linux-stress.mjs --engine chromium [--out bench/stress] [--quick]
//
// What a person meets is what is measured: Q's home (agents.html) served from this checkout, the machine from the
// places machine/sources.json names (the owner's Storj folder first), the Computer tab's terminal driven with real key
// presses, and Q's own path (computer.run, what machine.run calls) for the battery of programs. A fresh browser
// context: a cold first visit, then reloads within it. Memory is the browser's whole process tree (Windows only).
import { execSync, spawn } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, join, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const args = process.argv.slice(2);
const arg = (name, fallback = null) => { const at = args.indexOf(`--${name}`); return at < 0 ? fallback : args[at + 1]; };
const engine = arg("engine", "chromium");
const outDir = resolve(root, arg("out", "bench/stress"));
const quick = args.includes("--quick");
await mkdir(outDir, { recursive: true });
const shot = (name) => join(outDir, `${engine}-${name}.png`);

const moduleAt = process.env.PLAYWRIGHT_MODULE ?? join(execSync("npm root -g", { encoding: "utf8" }).trim(), "playwright", "index.mjs");
const playwright = await import(pathToFileURL(moduleAt).href);
const types = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".css": "text/css", ".wasm": "application/wasm", ".svg": "image/svg+xml", ".webp": "image/webp", ".holo": "application/octet-stream" };
const server = createServer(async (request, response) => {
  try {
    const pathname = new URL(request.url, "http://localhost").pathname.replace(/\/$/, "/index.html");
    const path = resolve(root, "." + pathname);
    if (!path.startsWith(root.endsWith(sep) ? root : root + sep) || pathname.startsWith("/machine/dist/")) throw new Error("not served");
    response.setHeader("content-type", types[extname(path)] ?? "application/octet-stream");
    response.end(await readFile(path));
  } catch { response.writeHead(404).end(); }
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const site = `http://127.0.0.1:${server.address().port}/`;

const launched = await playwright[engine].launchServer({ headless: true });
const browser = await playwright[engine].connect(launched.wsEndpoint());
const result = { engine, version: browser.version(), at: new Date().toISOString(), host: { cpu: process.env.PROCESSOR_IDENTIFIER ?? null, platform: process.platform }, steps: {}, functional: [], terminal: [], throughput: [], notes: [] };

// ---- memory: the browser's process tree, sampled once a second --------------------------------------------------------
const peak = { privateMB: 0, workingSetMB: 0, samples: 0 };
let sampler = null;
if (process.platform === "win32") {
  const script = "while($true){ $p = Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,WorkingSetSize,PrivatePageCount | ForEach-Object { '' + $_.ProcessId + ',' + $_.ParentProcessId + ',' + $_.WorkingSetSize + ',' + $_.PrivatePageCount }; [Console]::Out.WriteLine('#' + ($p -join ';')); Start-Sleep -Milliseconds 1000 }";
  sampler = spawn("powershell", ["-NoProfile", "-NonInteractive", "-Command", script], { stdio: ["ignore", "pipe", "ignore"] });
  let pending = "";
  const pid = launched.process().pid;
  sampler.stdout.on("data", (chunk) => {
    pending += chunk;
    for (let end = pending.indexOf("\n"); end >= 0; end = pending.indexOf("\n")) {
      const line = pending.slice(0, end).trim();
      pending = pending.slice(end + 1);
      if (!line.startsWith("#")) continue;
      const rows = line.slice(1).split(";").map((r) => r.split(",").map(Number));
      const tree = new Set([pid]);
      for (let grew = true; grew; ) { grew = false; for (const [id, parent] of rows) if (tree.has(parent) && !tree.has(id)) { tree.add(id); grew = true; } }
      const mine = rows.filter(([id]) => tree.has(id));
      peak.samples++;
      peak.privateMB = Math.max(peak.privateMB, Math.round(mine.reduce((s, r) => s + r[3], 0) / 1e6));
      peak.workingSetMB = Math.max(peak.workingSetMB, Math.round(mine.reduce((s, r) => s + r[2], 0) / 1e6));
    }
  });
}

// ---- the network: bytes from the machine's places, and any request to anything else ----------------------------------
const sources = JSON.parse(await readFile(join(root, "machine/sources.json"), "utf8"));
const places = sources.sources;
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const net = { bytes: 0, requests: 0, elsewhere: [] };
context.on("requestfinished", async (request) => {
  const at = request.url();
  if (at.startsWith(site) || /^(data|blob):/.test(at)) return;
  if (places.some((p) => at.startsWith(p))) { net.requests++; net.bytes += Math.max(0, (await request.sizes().catch(() => ({ responseBodySize: 0 }))).responseBodySize); return; }
  net.elsewhere.push(at.slice(0, 120));
});
const netNow = () => ({ bytes: net.bytes, requests: net.requests });
const page = await context.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e).slice(0, 300)));
page.on("console", (m) => { if (m.type() === "error") errors.push(`console: ${m.text().slice(0, 400)}`); });

const home = (f, a) => page.evaluate(f, a);
const now = () => Date.now();
const wait = (ms) => page.waitForTimeout(ms);
const until = async (f, ms = 300_000) => { const t0 = now(); for (;;) { const v = await f().catch(() => null); if (v) return v; if (now() - t0 > ms) return null; await wait(250); } };

async function openHome() {
  await page.goto(`${site}agents.html`);
  await page.waitForFunction(() => globalThis.holospaceHome?.h, null, { timeout: 120_000 });
  await page.click("#aside-toggle").catch(() => {});
  await page.locator('[data-card="computer"]').click({ timeout: 30_000 });
  await page.waitForSelector('.aside-xterm[data-xterm="ready"]', { timeout: 60_000 });
  // What the console prints, as it comes: for timings and for reading what the terminal shows.
  await home(() => { window.__out = ""; window.__outAt = []; globalThis.holospaceHome.computer.console((t) => { window.__out += t; window.__outAt.push([performance.now(), t]); }); });
}
const plain = (t) => String(t).replace(/\u001b\[[0-9;?]*[ -/]*[@-~]|\u001b\][^\u0007]*\u0007|\u001b[@-_]/g, "").replace(/\r/g, "");
const consoleText = async () => plain(await home(() => window.__out));
/** Waits until a program the person started at the console runs (a key sent sooner reaches bash, not it). */
const running = (args) => until(() => home((a) => globalThis.holospaceHome.computer.run(`pgrep -xf '${a}'`).then((r) => r.exitCode === 0), args), 60_000);
/** Types keys into the terminal as a person does, and waits until `seen` shows up in what the console printed after. */
async function keys(text, { seen = null, ms = 60_000 } = {}) {
  const from = (await home(() => window.__out.length));
  await page.click(".aside-xterm");
  if (text) await page.keyboard.type(text, { delay: 15 });
  if (!seen) return true;
  return until(async () => { const out = plain(await home((f) => window.__out.slice(f), from)); return seen instanceof RegExp ? seen.test(out) : out.includes(seen); }, ms);
}

try {
  // ---- 1. first visit: nothing configured but the person's yes ------------------------------------------------------
  await openHome();
  await home(async () => {
    const { writeSettings, readSettings, SETTINGS_SCHEMA } = await import("./agent-grants.mjs");
    const h = globalThis.holospaceHome;
    const own = (await readSettings(h.h.store, h.HOME)) ?? { schema: SETTINGS_SCHEMA, models: [], privacy: "private", allowed: "write", budget: { perDay: 200000 }, mcp: [], secrets: [] };
    await writeSettings(h.h.store, h.HOME, { ...own, machine: true });
  });
  await page.screenshot({ path: shot("01-asleep") });
  const b0 = netNow();
  const t0 = now();
  // Typing wakes it: the first key the person presses.
  await page.click(".aside-xterm");
  await page.keyboard.type("echo first-light\n", { delay: 15 });
  const ready = await until(() => home(() => globalThis.holospaceHome.computer.state() === "awake"), 600_000);
  result.steps.coldWake = { readyMs: now() - t0, ok: Boolean(ready), timings: await home(() => globalThis.holospaceHome.computer.timings), bytesBeforePrompt: netNow().bytes - b0.bytes, requests: netNow().requests - b0.requests };
  result.steps.coldWake.firstEchoMs = (await until(async () => (await consoleText()).includes("first-light\n"), 120_000)) ? now() - t0 : null;
  await page.screenshot({ path: shot("02-ready") });

  // ---- 2. the terminal, as a person uses it -------------------------------------------------------------------------
  const term = async (name, f) => { const t1 = now(); let ok = false, detail = null; try { const r = await f(); ok = r === true || (r && r.ok !== false); detail = r && r !== true ? r : null; } catch (e) { detail = String(e).slice(0, 200); } result.terminal.push({ name, ok, ms: now() - t1, ...(detail ? { detail } : {}) }); console.error(`[${engine}] terminal ${ok ? "ok  " : "FAIL"} ${now() - t1} ms  ${name}`); };
  // Key to echo: a key typed at the prompt and the moment its echo comes back from the guest, 40 keys.
  await term("key to echo (40 keys at the prompt)", async () => {
    const samples = await home(async () => {
      const c = globalThis.holospaceHome.computer;
      const out = [];
      for (const ch of "abcdefghijklmnopqrstuvwxyzabcdefghijklmn") {
        const from = window.__out.length;
        const t = performance.now();
        await c.type(ch);
        for (;;) { if (window.__out.slice(from).includes(ch)) break; await new Promise((r) => setTimeout(r, 1)); if (performance.now() - t > 5000) break; }
        out.push(performance.now() - t);
      }
      await c.type("\u0015"); // Ctrl+U: the line given back empty
      return out;
    });
    const sorted = [...samples].sort((a, b) => a - b);
    return { ok: true, medianMs: Math.round(sorted[Math.floor(sorted.length / 2)] * 10) / 10, p95Ms: Math.round(sorted[Math.floor(sorted.length * 0.95)] * 10) / 10, maxMs: Math.round(sorted.at(-1)) };
  });
  await term("history: Up brings back the last line", async () => { await keys("echo history-check\n", { seen: "history-check\n" }); await page.keyboard.press("ArrowUp"); await page.keyboard.press("Enter"); return Boolean(await until(async () => (await consoleText()).split("history-check").length >= 5, 30_000)); });
  await term("Tab completes a path", async () => { await keys("ls /us"); await page.keyboard.press("Tab"); await page.keyboard.type("\n"); return Boolean(await until(async () => /ls \/usr\/\s*\n[\s\S]*bin/.test(await consoleText()), 30_000)); });
  await term("Ctrl+C ends a running program", async () => { await keys("sleep 300\n"); await running("sleep 300"); const t1 = now(); await page.keyboard.press("Control+c"); const back = await until(async () => /sleep 300[\s\S]*\^C\n[^\n]*# $/.test(await consoleText()), 20_000); return { ok: Boolean(back), backMs: now() - t1 }; });
  await term("Enter ends a line a program reads (read, a Y/n prompt)", async () => { await keys("read -r -p 'Continue? [Y/n] ' a; echo answer=$a\n", { seen: "[Y/n] " }); return Boolean(await keys("y\n", { seen: "answer=y\n", ms: 20_000 })); });
  await term("Ctrl+Z and fg", async () => { await keys("sleep 120\n"); await running("sleep 120"); await page.keyboard.press("Control+z"); const stopped = await until(async () => /Stopped\s+sleep 120/.test(await consoleText()), 20_000); await keys("kill %1\n"); return Boolean(stopped); });
  await term("colours: ls --color and 256 colours", async () => { await keys("ls --color=always / && for i in $(seq 0 255); do printf '\\e[48;5;%sm  ' $i; done; printf '\\e[0m\\n'\n", { seen: /workspace/ }); await wait(2500); await page.screenshot({ path: shot("03-colours") }); return true; });
  await term("Unicode and wide characters", async () => { await keys("printf '日本語 ┌─┐ │ │ └─┘ λ → ✓ 🙂\\n'\n", { seen: "✓" }); await page.screenshot({ path: shot("04-unicode") }); return { ok: (await consoleText()).includes("日本語 ┌─┐"), note: "rendering judged from the screenshot" }; });
  await term("top, full screen", async () => { await keys("top\n", { seen: /load average/ }); await wait(3000); await page.screenshot({ path: shot("05-top") }); await page.keyboard.type("q"); return Boolean(await until(async () => /# $/.test((await consoleText()).slice(-200)), 20_000)); });
  await term("less, full screen, and quit", async () => { await keys("less /etc/services\n", { seen: /Network services/ }); await page.keyboard.press("PageDown"); await wait(1000); await page.screenshot({ path: shot("06-less") }); await page.keyboard.type("q"); return true; });
  await term("nano: edit, save (Ctrl+O), quit (Ctrl+X)", async () => {
    await keys("nano /tmp/edited.txt\n", { seen: /GNU nano/ });
    await page.keyboard.type("written in nano in the browser", { delay: 10 });
    await page.screenshot({ path: shot("07-nano") });
    await page.keyboard.press("Control+o"); await wait(800); await page.keyboard.press("Enter"); await wait(800); await page.keyboard.press("Control+x"); await wait(1500);
    const r = await home(() => globalThis.holospaceHome.computer.run("cat /tmp/edited.txt"));
    return { ok: r.stdout.includes("written in nano"), saved: r.stdout.trim() };
  });
  await term("resize: the console follows the panel", async () => {
    const before = await home(() => globalThis.holospaceHome.computer.run("stty size </dev/console 2>/dev/null || true").then((r) => r.stdout.trim()));
    await keys("stty size\n", { seen: /\n\d+ \d+\n/ });
    const a = (await consoleText()).match(/\n(\d+) (\d+)\n[^\n]*$/);
    await page.setViewportSize({ width: 1100, height: 700 }); await wait(2500);
    await keys("stty size\n"); await wait(2500);
    const all = [...(await consoleText()).matchAll(/\n(\d+) (\d+)\n/g)];
    await page.setViewportSize({ width: 1440, height: 900 }); await wait(1500);
    const sizes = all.map((m) => `${m[1]}x${m[2]}`);
    return { ok: sizes.length >= 2 && sizes.at(-1) !== sizes.at(-2), sizes, before, first: a?.[0]?.trim() };
  });
  await term("a paste of several lines", async () => {
    await page.click(".aside-xterm");
    await home(() => globalThis.holospaceHome.computer.type("\u001b[200~echo paste-one\necho paste-two\n\u001b[201~"));
    return Boolean(await until(async () => /paste-one\n[\s\S]*paste-two\n/.test(await consoleText()), 20_000));
  });
  await term("10,000 lines out, terminal stays responsive", async () => { const t1 = now(); await keys("seq 1 10000\n", { seen: "\n10000\n", ms: 120_000 }); const outMs = now() - t1; const t2 = now(); await keys("echo still-here\n", { seen: "still-here\n" }); return { ok: true, outMs, nextEchoMs: now() - t2 }; });

  // ---- 3. the operating system and programs, through Q's path (what machine.run calls) --------------------------------
  const run = async (name, command, { expect = null, timeoutMs = 300_000, exit = 0 } = {}) => {
    const t1 = now();
    const r = await home(([c, t]) => globalThis.holospaceHome.computer.run(c, { timeoutMs: t }), [command, timeoutMs]).catch((e) => ({ error: String(e) }));
    const out = `${r.stdout ?? ""}${r.stderr ? `\n[stderr] ${r.stderr}` : ""}`;
    const ok = !r.error && r.exitCode === exit && (expect === null || (expect instanceof RegExp ? expect.test(out) : out.includes(expect)));
    const row = { name, ok, ms: now() - t1, exit: r.exitCode ?? null, ...(r.timedOut ? { timedOut: true } : {}), out: out.slice(-600), ...(r.error ? { error: String(r.error).slice(0, 600) } : {}) };
    // A command that did not end well: whether the emulator itself failed meanwhile, and how (the worker's own stack).
    if (!ok) row.crash = await home(() => globalThis.holospaceHome.computer.status().then((s) => s.lazy?.crashed ?? null).catch((e) => `no status: ${e?.message ?? e}`)).catch(() => null);
    result.functional.push(row);
    console.error(`[${engine}] run      ${ok ? "ok  " : "FAIL"} ${row.ms} ms  ${name}`);
    return row;
  };
  await run("image: what is installed", "dpkg -l | grep -c '^ii'; for p in gcc cc make python3 perl node git curl wget ssh openssl sqlite3 vim nano less htop jq bc tar gzip xz; do printf '%s=%s ' $p $(command -v $p >/dev/null && echo yes || echo no); done; echo");
  await run("systemd running, no failed units", "systemctl is-system-running; systemctl list-units --failed --no-legend | wc -l", { expect: /running\n0/ });
  await run("a service started, stopped, restarted", "systemctl restart systemd-journald && systemctl is-active systemd-journald && systemctl status systemd-networkd --no-pager | head -3", { expect: "active" });
  await run("users and permissions", "useradd -m tester 2>/dev/null; su tester -c 'id -un; touch /home/tester/f; ls -l /home/tester/f' && chown root /home/tester/f && stat -c %U /home/tester/f", { expect: /tester[\s\S]*root/ });
  await run("processes: kill, nice, parallel jobs", "for i in 1 2 3 4 5 6; do (perl -e '$s=0;$s+=$_ for 1..300000;print \"$s\\n\"' &); done; sleep 1; nice -n 10 true && (sleep 60 & echo started $!; kill $!; wait) 2>&1 | head -2; wait", { expect: "started" });
  await run("a fork bomb, held by ulimit", "id tester >/dev/null 2>&1 || useradd -m tester; (su tester -c 'ulimit -u 25; f(){ f|f & }; f' >/dev/null 2>&1 &); sleep 5; n=0; while pgrep -u tester >/dev/null && [ $n -lt 60 ]; do pkill -9 -u tester; sleep 0.5; n=$((n+1)); done; pgrep -u tester >/dev/null && echo left || echo survived", { expect: "survived" });
  await run("memory pressure meets the OOM killer", "perl -e '$x = \"a\" x (1500*1024*1024)' 2>&1; echo exit=$?; echo killed=$(journalctl -k --no-pager 2>/dev/null | grep -ci 'out of memory'); echo survived", { exit: 0, expect: /exit=(137|1|255)[\s\S]*survived/ });
  // Every free block taken at once (fallocate reserves them without writing a byte), a write refused, then freed.
  await run("the disk filled to 100% and recovered", "id tester >/dev/null 2>&1 || useradd -m tester; su tester -c 'fallocate -l $(df --output=avail -B1 / | tail -1) ~/fill; df --output=pcent / | tail -1; head -c 65536 /dev/zero > ~/more 2>/dev/null || echo refused; rm -f ~/fill ~/more'; df --output=pcent / | tail -1", { expect: /100%[\s\S]*refused[\s\S]*\d+%/ });
  await run("links and permissions on the disk", "cd /tmp && echo x > a && ln -s a s && ln a h && ls -li a h s | wc -l && chmod 600 a && stat -c %a a", { expect: /3\n600/ });
  await run("the clock against the host's", `date +%s; echo host=${Math.round(Date.now() / 1000)}`);
  await run("loopback networking: a server and a client", "cat > /tmp/s.pl <<'EOF'\nuse IO::Socket::INET; my $s=IO::Socket::INET->new(LocalAddr=>'127.0.0.1:8099',Listen=>5,ReuseAddr=>1) or die; my $c=$s->accept; print $c \"pong\\n\"; close $c;\nEOF\n(perl /tmp/s.pl &); sleep 1; perl -MIO::Socket::INET -e '$c=IO::Socket::INET->new(\"127.0.0.1:8099\") or die; print <$c>'", { expect: "pong" });
  await run("addresses and routes", "ip -brief addr; ip route", { expect: "10.0.2" });
  await run("outbound HTTPS (a host that answers browsers): perl", "timeout 30 perl -MIO::Socket::INET -e '$c=IO::Socket::INET->new(\"registry.npmjs.org:443\") or die \"no connection: $!\"; print \"connected\\n\"' 2>&1", { expect: "connected" });
  await run("apt-get update (Debian's mirrors)", "timeout 90 apt-get update 2>&1 | tail -3", { expect: /Hit|Get|Reading/ });
  await run("openssl: a key, encrypt, decrypt", "cd /tmp && openssl genrsa -out k.pem 2048 2>/dev/null && openssl rsa -in k.pem -pubout -out k.pub 2>/dev/null && echo secret | openssl pkeyutl -encrypt -pubin -inkey k.pub | openssl pkeyutl -decrypt -inkey k.pem", { expect: "secret" });
  await run("an agent's own folder", "pwd", { expect: "/workspace" });

  // ---- 4. speed: fixed workloads, timed in the guest ----------------------------------------------------------------
  const time = async (name, command, opts = {}) => { const r = await run(name, `TIMEFORMAT='%R'; { time ( ${command} ) >/dev/null 2>&1 ; } 2>&1 | tail -1`, opts); result.throughput.push({ name, seconds: Number.parseFloat(r.out) || null, ok: r.ok }); };
  await time("process creation: 300 runs of /bin/true", "for i in $(seq 300); do /bin/true; done");
  await time("perl: sum to 2,000,000", "perl -e '$s=0; $s+=$_ for 1..2000000'");
  await time("perl: a prime sieve to 50,000", "perl -e 'my @p; N: for my $n (2..50000) { for my $q (@p) { last if $q*$q > $n; next N if $n % $q == 0 } push @p, $n }'");
  await time("sha256 of 4 MB", "head -c 4194304 /dev/zero | sha256sum");
  await time("gzip of 4 MB", "head -c 4194304 /dev/urandom | gzip -1 > /tmp/r.gz");
  await time("write 64 MB to the guest's disk", "dd if=/dev/zero of=/tmp/w bs=1M count=64 conv=fsync status=none; rm -f /tmp/w");
  await time("write 4 MB to /workspace (9p)", "dd if=/dev/zero of=/workspace/w bs=1M count=4 conv=fsync status=none; rm -f /workspace/w");
  await time("unpack an archive: /usr/share/perl5 packed then unpacked", "cd /tmp && tar czf p.tgz -C /usr/share perl5 && mkdir -p up && tar xzf p.tgz -C up && rm -rf up p.tgz");
  await time("find / (all files)", "find / -xdev | wc -l");
  result.steps.instructions = await home(async () => { const s = await globalThis.holospaceHome.computer.status(); const r = s.lazy?.run ?? {}; const b = s.lazy?.blocks ?? {}; return { insns: r.insns, runMs: r.ms, mips: r.ms ? Math.round(r.insns / r.ms / 1000) : null, compiledShare: b.insns ? Math.round((b.blockInsns / b.insns) * 100) : null }; });

  // ---- 5. sleep, reload, wake as it was; a second sleep ------------------------------------------------------------
  await run("state to keep across a sleep", "echo kept-$(date +%s) > /workspace/kept.txt; (sleep 100000 &) ; cat /proc/uptime | cut -d' ' -f1", {});
  const keptBefore = (await home(() => globalThis.holospaceHome.computer.run("cat /workspace/kept.txt; cat /proc/uptime | cut -d. -f1"))).stdout;
  const s1 = now();
  const slept1 = await home(() => globalThis.holospaceHome.computer.sleep());
  result.steps.sleep1 = { ms: now() - s1, ...slept1 };
  await page.reload();
  await page.waitForFunction(() => globalThis.holospaceHome?.h, null, { timeout: 120_000 });
  await page.click("#aside-toggle").catch(() => {});
  await page.locator('[data-card="computer"]').click({ timeout: 30_000 });
  await page.waitForSelector('.aside-xterm[data-xterm="ready"]', { timeout: 60_000 });
  await home(() => { window.__out = ""; globalThis.holospaceHome.computer.console((t) => { window.__out += t; }); });
  const n0 = netNow();
  const w0 = now();
  await page.click(".aside-xterm");
  await page.keyboard.type("echo awake-again\n", { delay: 15 });
  await until(() => home(() => globalThis.holospaceHome.computer.state() === "awake"), 600_000);
  const wakeMs = now() - w0;
  const keptAfter = (await home(() => globalThis.holospaceHome.computer.run("cat /workspace/kept.txt; cat /proc/uptime | cut -d. -f1; pgrep -c -f 'sleep 100000'"))).stdout;
  result.steps.wakeFromSleep = { readyMs: wakeMs, timings: await home(() => globalThis.holospaceHome.computer.timings), bytes: netNow().bytes - n0.bytes, requests: netNow().requests - n0.requests, keptBefore, keptAfter, demanded: await home(async () => (await globalThis.holospaceHome.computer.status()).lazy?.demanded ?? null) };
  await page.screenshot({ path: shot("08-woken") });
  if (!quick) {
    await run("a little more work before a second sleep", "echo more > /workspace/more.txt; ls /usr/bin | wc -l");
    const s2 = now();
    const slept2 = await home(() => globalThis.holospaceHome.computer.sleep());
    result.steps.sleep2 = { ms: now() - s2, ...slept2 };
  }
} catch (error) {
  result.error = String(error?.stack ?? error).slice(0, 1500);
  await page.screenshot({ path: shot("99-error") }).catch(() => {});
} finally {
  result.memory = { ...peak };
  result.network = { fromPlaces: netNow(), elsewhere: [...new Set(net.elsewhere)] };
  result.pageErrors = errors;
  await writeFile(join(outDir, `${engine}.json`), JSON.stringify(result, null, 2));
  console.log(JSON.stringify({ engine, error: result.error ?? null, coldWake: result.steps.coldWake?.readyMs, wake: result.steps.wakeFromSleep?.readyMs, functional: `${result.functional.filter((r) => r.ok).length}/${result.functional.length}`, terminal: `${result.terminal.filter((r) => r.ok).length}/${result.terminal.length}` }));
  sampler?.kill();
  await context.close().catch(() => {});
  await browser.close().catch(() => {});
  await launched.close().catch(() => {});
  server.close();
}
