// The page's side of a command run in a Linux machine (machine-tasks.mjs), against a shared folder played by a fake
// guest: what is written, what is read back, a command past its time ended, and the folder left clean.
import assert from "node:assert/strict";
import test from "node:test";
import { RUNNER_SCRIPT, RUNNER_START, TASKS, runTask } from "../machine-tasks.mjs";

const enc = new TextEncoder();
const dec = new TextDecoder();

/** A shared folder with a guest that runs `answer(command)` → { out, err, exit } after `after` polls (null: never). */
function guest(answer, { after = 2 } = {}) {
  const files = new Map();
  let polls = 0;
  const step = () => {
    polls++;
    for (const [path, bytes] of [...files]) {
      if (!path.endsWith(".cmd") || polls < after) continue;
      const base = path.slice(0, -4);
      const said = answer(dec.decode(bytes), files.has(`${base}.cwd`) ? dec.decode(files.get(`${base}.cwd`)).trim() : "/workspace", files.has(`${base}.kill`));
      if (said === null) continue;
      files.delete(path);
      files.set(`${base}.out`, enc.encode(said.out));
      files.set(`${base}.err`, enc.encode(said.err ?? ""));
      files.set(`${base}.exit`, enc.encode(`${said.exit}\n`));
    }
  };
  return {
    files,
    shared: {
      write: async (path, bytes) => { files.set(path, new Uint8Array(bytes)); },
      read: async (path) => { step(); return files.get(path); },
      remove: async (path) => { files.delete(path); },
    },
  };
}
const fast = { pollMs: 0, wait: async () => {} };

test("a command's output, errors and exit code come back as the guest wrote them, and the folder is left clean", async () => {
  const g = guest((command, cwd) => ({ out: `ran ${command.trim()} in ${cwd}\n`, err: "a warning\n", exit: 3 }));
  const r = await runTask(g.shared, "make test", { ...fast, cwd: "scout" });
  assert.deepEqual([r.stdout, r.stderr, r.exitCode, r.timedOut], ["ran make test in /workspace/scout\n", "a warning\n", 3, false]);
  assert.deepEqual([...g.files.keys()], [], "nothing of the task is left in the shared folder");
});

test("a command past its time is ended by its kill file, and the answer says so", async () => {
  let t = 0;
  const g = guest((command, cwd, killed) => (killed ? { out: "partial\n", exit: 143 } : null));
  const r = await runTask(g.shared, "sleep 999", { pollMs: 0, wait: async () => { t += 1000; }, now: () => t, timeoutMs: 5000 });
  assert.deepEqual([r.stdout, r.exitCode, r.timedOut], ["partial\n", 143, true]);
});

test("a guest that never answers is given up on, with no exit code", async () => {
  let t = 0;
  const g = guest(() => null);
  const r = await runTask(g.shared, "true", { pollMs: 0, wait: async () => { t += 1000; }, now: () => t, timeoutMs: 2000 });
  assert.deepEqual([r.exitCode, r.timedOut], [null, true]);
});

test("only a folder under /workspace is a working folder, and an empty command is no command", async () => {
  const g = guest(() => ({ out: "", exit: 0 }));
  await assert.rejects(runTask(g.shared, "ls", { ...fast, cwd: "../etc" }), { code: "machine.cwd" });
  await assert.rejects(runTask(g.shared, "ls", { ...fast, cwd: "/root" }), { code: "machine.cwd" });
  await assert.rejects(runTask(g.shared, "  ", fast), { code: "machine.command" });
});

test("output past the most kept is its last bytes, and what was dropped is counted", async () => {
  const g = guest(() => ({ out: "x".repeat(100) + "END", exit: 0 }));
  const r = await runTask(g.shared, "yes", { ...fast, maximum: 10 });
  assert.equal(r.stdout, "xxxxxxxEND");
  assert.equal(r.dropped, 93);
});

test("the runner is bash that starts with builtins alone, and the line that starts it names it", () => {
  assert.ok(RUNNER_SCRIPT.startsWith("#!/bin/bash\n"));
  assert.ok(RUNNER_SCRIPT.includes(`d=/workspace/${TASKS}\n`));
  // Started with nothing the machine must fetch first: no mkfifo, cat or setsid before its loop begins.
  const before = RUNNER_SCRIPT.slice(0, RUNNER_SCRIPT.indexOf("while :; do"));
  for (const program of ["mkfifo", "cat ", "setsid", "sleep "]) assert.ok(!before.split("\n").filter((l) => !l.startsWith("#")).join("\n").includes(program), program);
  assert.match(RUNNER_START, /bash \/workspace\/\.hs-tasks\/\.runner .*& disown; \}; $/);
});
