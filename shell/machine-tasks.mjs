// Commands run in a Linux machine for an agent, with what they printed and how they ended (docs/Q-BOT-PHASE2.md).
//
// Typing at the console and reading the screen until the prompt is back gives text, not an answer: no exit code, the
// echo and the prompt mixed in, and the person's own typing in the way. So a command goes by the machine's shared
// folder instead, as hologram-compute's own task runner does it (CC-53: /workspace/.hs-tasks/<id>.cmd, .out, .exit,
// .kill). The page writes `<id>.cmd` (and where to run it, `<id>.cwd`); a small loop in the guest runs it in a session
// of its own, its standard output to `<id>.out`, its errors to `<id>.err`, and its exit status to `<id>.exit`, written
// last and whole. The page reads those three and removes them. A command past its time is ended by `<id>.kill`: the
// whole process group, as Ctrl-C would.
//
// The loop is not in the machine's image. The page writes it into the shared folder as the machine wakes, and starts
// it in the same hidden line that sets the guest's clock (machine-worker.mjs setDate), so it runs in every machine
// with bash, a published one or one woken from its own sleep, with no image rebuilt. A loop already running (a machine
// put to sleep with it) is left as it is. Idle, it costs the guest a timed read every RUNNER_POLL seconds, no process.

export const TASKS = ".hs-tasks";
export const RUNNER = `${TASKS}/.runner`;
const RUNNER_POLL = "0.2";

/** The loop, as bash. One file; nothing else of it lives in the guest. */
export const RUNNER_SCRIPT = `#!/bin/bash
# Holospace's task runner (shell/machine-tasks.mjs): written here by the page, run once per machine.
# It starts with bash's own builtins only. Each program it would run first (mkfifo, cat, setsid) is fetched piece by
# piece as the machine reaches it, synchronously, about 1.6 s a request on a slow network, and that delayed the
# shell's first prompt by 20 s. A process substitution's pipe, held open for reading and writing, is a wait with no
# process: read -t on it times out and never reads.
d=/workspace/${TASKS}
pid=/run/hs-tasks.pid
if [ -f "$pid" ]; then read -r old < "$pid"; [ -n "$old" ] && kill -0 "$old" 2>/dev/null && exit 0; fi
echo $$ > "$pid"
# The loop is the agent's only way in: the out-of-memory killer never takes it (a command that eats the machine's
# memory is what it takes). Each command is put back to the ordinary score before it runs, so it stays killable.
echo -1000 > /proc/$$/oom_score_adj 2>/dev/null
export HOME=/root TERM=dumb DEBIAN_FRONTEND=noninteractive PAGER=cat
export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
exec 3<> <(:)
while :; do
  for f in "$d"/*.cmd; do
    [ -e "$f" ] || continue
    b=\${f%.cmd}
    mv "$f" "$b.run" 2>/dev/null || continue
    (
      w=; [ -f "$b.cwd" ] && read -r w < "$b.cwd"; [ -n "$w" ] || w=/workspace
      mkdir -p "$w" && cd "$w" || cd /workspace
      setsid bash -c 'echo 0 > /proc/self/oom_score_adj 2>/dev/null; exec bash "$0"' "$b.run" > "$b.out" 2> "$b.err" < /dev/null &
      p=$!
      while kill -0 "$p" 2>/dev/null; do
        [ -e "$b.kill" ] && kill -TERM -- "-$p" 2>/dev/null
        read -t ${RUNNER_POLL} -u 3 _
      done
      wait "$p"; s=$?
      echo "$s" > "$b.exit.part" && mv "$b.exit.part" "$b.exit"
      rm -f "$b.run" "$b.kill" "$b.cwd"
    ) &
  done
  read -t ${RUNNER_POLL} -u 3 _
done
`;

/** The hidden words that start the loop, said in the same line as the clock: bash's own, so nothing new is fetched. */
export const RUNNER_START = `[ -f /workspace/${RUNNER} ] && { bash /workspace/${RUNNER} </dev/null >/dev/null 2>&1 & disown; }; `;

const enc = new TextEncoder();
const dec = new TextDecoder();
let sequence = 0;
const idOf = () => `t${Date.now().toString(36)}${(sequence++).toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
/** A folder under /workspace an agent may name: letters, digits, dot, dash and underscore, never "..". */
const FOLDER = /^(?:[A-Za-z0-9._-]+\/)*[A-Za-z0-9._-]+$/;

/** Text kept to its last `maximum` bytes, with how much was dropped. */
function tail(bytes, maximum) {
  if (!bytes) return { text: "", dropped: 0 };
  if (bytes.length <= maximum) return { text: dec.decode(bytes), dropped: 0 };
  return { text: dec.decode(bytes.subarray(bytes.length - maximum)).replace(/^�+/, ""), dropped: bytes.length - maximum };
}

/**
 * Run `command` in the guest through its shared folder. `shared`: the machine's folder (machine-app.mjs `shared`:
 * list, read, write, remove). `cwd`: a folder under /workspace ("" for /workspace itself). `timeoutMs`: past it the
 * command is ended and the answer says so. `onOutput(text)`: told what it prints as it runs, every `pollMs`.
 * Gives { stdout, stderr, exitCode, timedOut, ms, dropped }: exitCode null only when the guest never said how it ended.
 */
export async function runTask(shared, command, { cwd = "", timeoutMs = 120_000, maximum = 65_536, pollMs = 50, onOutput = null, now = () => performance.now(), wait = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  const line = String(command ?? "");
  if (!line.trim()) throw Object.assign(new Error("no command was given"), { code: "machine.command" });
  if (cwd !== "" && (!FOLDER.test(cwd) || cwd.split("/").some((part) => part === "." || part === ".."))) throw Object.assign(new Error(`${JSON.stringify(cwd)} is not a folder under /workspace`), { code: "machine.cwd" });
  const id = idOf();
  const at = (ext) => `${TASKS}/${id}.${ext}`;
  const started = now();
  if (cwd) await shared.write(at("cwd"), enc.encode(`/workspace/${cwd}\n`));
  await shared.write(at("cmd"), enc.encode(line.endsWith("\n") ? line : `${line}\n`));
  let killed = false;
  let shown = 0;
  let exit;
  for (;;) {
    exit = await shared.read(at("exit"));
    if (exit !== undefined) break;
    if (onOutput) {
      const out = await shared.read(at("out"));
      if (out && out.length > shown) { onOutput(dec.decode(out.subarray(shown))); shown = out.length; }
    }
    if (!killed && now() - started > timeoutMs) {
      killed = true;
      await shared.write(at("kill"), enc.encode("\n"));
    }
    // A guest that never answers a kill: given up on after a further ten seconds, with what it printed.
    if (killed && now() - started > timeoutMs + 10_000) break;
    await wait(pollMs);
  }
  const [out, err] = await Promise.all([shared.read(at("out")), shared.read(at("err"))]);
  if (onOutput && out && out.length > shown) onOutput(dec.decode(out.subarray(shown)));
  for (const ext of ["out", "err", "exit", "kill", "cwd", "cmd"]) await shared.remove(at(ext)).catch(() => {});
  const code = exit === undefined ? null : Number.parseInt(dec.decode(exit).trim(), 10);
  const stdout = tail(out, maximum);
  const stderr = tail(err, maximum);
  return { stdout: stdout.text, stderr: stderr.text, exitCode: Number.isInteger(code) ? code : null, timedOut: killed, ms: Math.round(now() - started), dropped: stdout.dropped + stderr.dropped };
}
