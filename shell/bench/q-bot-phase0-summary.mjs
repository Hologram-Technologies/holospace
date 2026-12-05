// Q bot, Phase 0: the median and range of each measurement in one or more results files of q-bot-phase0.mjs.
//   node bench/q-bot-phase0-summary.mjs <results.jsonl> [...]
// Prints Markdown tables: wake times per engine and machine (cold, warm), bytes before the prompt, peak memory.
import { readFile } from "node:fs/promises";

const rows = [];
for (const file of process.argv.slice(2)) for (const line of (await readFile(file, "utf8")).split(/\r?\n/)) if (line.trim()) rows.push(JSON.parse(line));
const wakes = rows.filter((r) => r.mode === "wake" && /^(cold|warm)-\d+$/.test(r.label ?? ""));
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const sec = (ms) => (ms / 1000).toFixed(1);
const cell = (xs, f = sec) => (xs.length === 0 ? "none" : xs.length === 1 ? `${f(xs[0])} (one run)` : `${f(median(xs))} (${f(Math.min(...xs))} to ${f(Math.max(...xs))}), n=${xs.length}`);
const osOf = (r) => r.os?.id ?? r.os;
const groups = new Map();
for (const r of wakes) {
  const key = `${osOf(r)}|${r.engine}|${r.label.split("-")[0]}`;
  if (!groups.has(key)) groups.set(key, []);
  groups.get(key).push(r);
}
const keys = [...groups.keys()].sort();
const pick = (list, f) => list.map(f).filter((x) => typeof x === "number" && Number.isFinite(x));
console.log("| Machine | Engine | Cache | Prompt answers, s | First command answered, s | First frame, s | Click answered, s | Failed runs |");
console.log("|---|---|---|---|---|---|---|---|");
for (const key of keys) {
  const [os, engine, cache] = key.split("|");
  const list = groups.get(key);
  const ok = list.filter((r) => !r.error);
  const failed = list.filter((r) => r.error).map((r) => r.error);
  const shown = (f) => { const xs = pick(ok, f); return xs.length ? cell(xs) : "none"; };
  console.log(`| ${os} | ${engine} | ${cache} | ${shown((r) => r.ms.prompt)} | ${shown((r) => r.ms.firstCommand)} | ${shown((r) => r.ms.firstFrame)} | ${shown((r) => r.ms.clickable)} | ${failed.length ? `${failed.length}: ${[...new Set(failed)].join(", ")}` : "0"} |`);
}
console.log("\n| Machine | Engine | Cache | MB fetched before the prompt | MB from the store | Largest process, private MB at peak | Browser tree, private MB at peak |");
console.log("|---|---|---|---|---|---|---|");
const mbf = (x) => x.toFixed(1);
for (const key of keys) {
  const [os, engine, cache] = key.split("|");
  const ok = groups.get(key).filter((r) => !r.error && r.bytesAtPrompt);
  const store = (r) => Object.entries(r.bytesAtPrompt.byHost).filter(([h]) => !h.startsWith("127.0.0.1")).reduce((s, [, b]) => s + b, 0) / 1e6;
  console.log(`| ${os} | ${engine} | ${cache} | ${cell(pick(ok, (r) => r.bytesAtPrompt.bytes / 1e6), mbf)} | ${cell(pick(ok, store), mbf)} | ${cell(pick(ok, (r) => r.peak?.largestPrivateMB), (x) => x.toFixed(0))} | ${cell(pick(ok, (r) => r.peak?.privateMB), (x) => x.toFixed(0))} |`);
}
const whole = wakes.filter((r) => r.wholeMachine);
if (whole.length) {
  console.log("\n| Machine | Engine | All of it streamed in, s after the prompt | MB fetched for all of it | Largest process, private MB, all in |");
  console.log("|---|---|---|---|---|");
  for (const r of whole) console.log(`| ${osOf(r)} | ${r.engine} | ${sec(r.wholeMachine.ms)} | ${(r.bytesWhole.bytes / 1e6).toFixed(1)} | ${r.peakWhole?.largestPrivateMB?.toFixed(0) ?? "none"} |`);
}
for (const r of rows.filter((r) => r.mode === "echo" && r.echo)) console.log(`\necho ${osOf(r)} ${r.engine}: median ${r.echo.median} ms, 90th ${r.echo.p90} ms, ${r.echo.least} to ${r.echo.most} ms over ${r.echo.keys} keys`);
const versions = new Map(rows.filter((r) => r.version).map((r) => [r.engine, r.version]));
console.log(`\nengines: ${[...versions].map(([e, v]) => `${e} ${v}`).join(", ")}`);
