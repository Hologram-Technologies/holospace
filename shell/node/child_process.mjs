// node:child_process for the in-tab runtime: spawn, exec, execFile and fork, each a process the page starts for this
// one (node-host.mjs): `node` in a worker of its own, any other command through @holospace/api's spawn. Output comes
// back on the child's stdout and stderr streams and its exit code on 'exit' and 'close', as Node gives them.
// The synchronous forms (spawnSync, execSync, execFileSync) need a call that waits; they are refused
// (ERR_NOT_PROVIDED), never answered by a stand-in. A command line given to exec is split into words, quotes
// respected; no shell runs it (pipes, redirections and globs are not read).
export function childProcessModule({ EventEmitter, stream, spawnChild, cwd, env, keepAlive, parent }) {
  const notProvided = (name) => () => { throw Object.assign(new Error(`child_process.${name} waits for a child, which this runtime cannot do yet; use ${name.replace("Sync", "")}`), { code: "ERR_NOT_PROVIDED" }); };
  let next = 0;

  class ChildProcess extends EventEmitter {
    constructor() { super(); this.pid = undefined; this.exitCode = null; this.signalCode = null; this.killed = false; this.connected = false; }
  }

  function spawn(command, args = [], options = {}) {
    if (!Array.isArray(args)) [args, options] = [[], args ?? {}];
    // Each of stdout and stderr as its own stdio entry says, as Node's: "inherit" (fork's default) writes to this
    // process's own, "ignore" drops it, anything else is piped (esbuild's service is ["pipe", "pipe", "inherit"]).
    const modeOf = (fd) => (typeof options.stdio === "string" ? options.stdio : Array.isArray(options.stdio) ? options.stdio[fd] ?? "pipe" : "pipe");
    const modes = [null, modeOf(1), modeOf(2)];
    if (options.shell) [command, args] = [words(command)[0], [...words(command).slice(1), ...args]];
    // An IPC channel, as fork() gives one, or spawn() with "ipc" in its stdio: child.send() and its 'message' events.
    const ipc = Array.isArray(options.stdio) && options.stdio.includes("ipc");
    const child = new ChildProcess();
    child.pid = 1000 + (next += 1);
    child.spawnfile = command;
    child.spawnargs = [command, ...args];
    child.stdout = new stream.Readable({ read() {} });
    child.stderr = new stream.Readable({ read() {} });
    if (options.encoding) { child.stdout.setEncoding(options.encoding); child.stderr.setEncoding(options.encoding); }
    // A child keeps its parent alive until it ends, unless unref'd (and again once ref'd), as in Node.
    let held = keepAlive(), ended = false;
    const release = () => { ended = true; held?.(); held = null; };
    const closeChannel = () => { if (!child.connected) return; child.connected = false; queueMicrotask(() => child.emit("disconnect")); };
    const handle = spawnChild({ command: String(command), args: args.map(String), cwd: options.cwd ? String(options.cwd) : cwd(), env: { ...(options.env ?? env) }, ...(ipc ? { ipc: true } : {}) }, {
      // What the child sent (JSON, as Node's default serialisation), and its end of the channel closing.
      message: (message) => { if (child.connected) child.emit("message", message, undefined); },
      disconnected: closeChannel,
      output: (fd, data) => { const chunk = typeof data === "string" ? data : Buffer.from(data); const mode = modes[fd === 2 ? 2 : 1]; if (mode === "inherit") (fd === 2 ? parent().stderr : parent().stdout).write(chunk); else if (mode !== "ignore") (fd === 2 ? child.stderr : child.stdout).push(chunk); },
      exit: (code) => {
        child.exitCode = code;
        closeChannel();
        child.stdout.push(null); child.stderr.push(null);
        let ends = 0;
        const closed = () => { ends += 1; if (ends === 2) { child.emit("close", code, null); release(); } };
        child.stdout.once("end", closed); child.stderr.once("end", closed);
        child.stdout.resume?.(); child.stderr.resume?.();
        child.emit("exit", code, null);
      },
      error: (error) => { child.emit("error", error); release(); },
    });
    // Bytes go to the child as they are (a binary protocol over stdio, as esbuild's, stays whole).
    child.stdin = new stream.Writable({ write: (chunk, encoding, cb) => { handle.input(typeof chunk === "string" ? new TextEncoder().encode(chunk) : Uint8Array.from(chunk)); cb(); }, final: (cb) => { handle.end(); cb(); } });
    for (const s of [child.stdin, child.stdout, child.stderr]) { s.unref = () => s; s.ref = () => s; }
    child.kill = (signal = "SIGTERM") => { child.killed = true; child.signalCode = signal; handle.kill(); return true; };
    if (ipc) {
      child.connected = true;
      child.send = (message, handle2, options2, cb) => {
        cb = [handle2, options2, cb].find((x) => typeof x === "function");
        if (!child.connected) { const error = Object.assign(new Error("Channel closed"), { code: "ERR_IPC_CHANNEL_CLOSED" }); if (cb) queueMicrotask(() => cb(error)); else queueMicrotask(() => child.emit("error", error)); return false; }
        if (message === undefined) throw Object.assign(new TypeError('The "message" argument must be specified'), { code: "ERR_MISSING_ARGS" });
        handle.send(JSON.parse(JSON.stringify(message)));
        // The callback comes once the message is written, after a 'disconnect' asked for in the same turn, as in Node.
        if (cb) setTimeout(() => cb(null), 0);
        return true;
      };
      child.disconnect = () => { if (!child.connected) return; handle.disconnect(); closeChannel(); };
      child.channel = { ref: () => child.ref(), unref: () => child.unref() };
    }
    child.unref = () => { held?.(); held = null; return child; };
    child.ref = () => { if (!held && !ended) held = keepAlive(); return child; };
    queueMicrotask(() => child.emit("spawn"));
    return child;
  }

  // Collects a child's output, then calls back as Node's exec and execFile do: (error, stdout, stderr).
  const collect = (child, options, cb) => {
    let out = "", err = "";
    child.stdout.on("data", (d) => { out += d; });
    child.stderr.on("data", (d) => { err += d; });
    const done = (code) => {
      const encode = (s) => (options.encoding === "buffer" ? Buffer.from(s) : s);
      const error = code === 0 ? null : Object.assign(new Error(`Command failed: ${child.spawnargs.join(" ")}\n${err}`), { code, killed: child.killed, signal: child.signalCode, cmd: child.spawnargs.join(" ") });
      cb?.(error, encode(out), encode(err));
    };
    child.on("close", done);
    child.on("error", (error) => cb?.(error, "", ""));
    return child;
  };
  function execFile(file, args, options, cb) {
    if (typeof args === "function") [cb, args, options] = [args, [], {}];
    else if (!Array.isArray(args)) [cb, options, args] = [options, args ?? {}, []];
    if (typeof options === "function") [cb, options] = [options, {}];
    return collect(spawn(file, args, options ?? {}), options ?? {}, cb);
  }
  function exec(commandLine, options, cb) {
    if (typeof options === "function") [cb, options] = [options, {}];
    const [command, ...args] = words(commandLine);
    return collect(spawn(command, args, options ?? {}), options ?? {}, cb);
  }
  // fork(): a node child with an IPC channel; its stdout and stderr are this process's unless `silent`, as in Node.
  const fork = (modulePath, args = [], options = {}) => {
    const o = (Array.isArray(args) ? options : args) ?? {};
    const stdio = Array.isArray(o.stdio) ? (o.stdio.includes("ipc") ? o.stdio : [...o.stdio, "ipc"]) : o.silent ? ["pipe", "pipe", "pipe", "ipc"] : ["inherit", "inherit", "inherit", "ipc"];
    return spawn("node", [modulePath, ...(Array.isArray(args) ? args : [])], { ...o, stdio });
  };

  return {
    spawn, exec, execFile, fork, ChildProcess,
    spawnSync: notProvided("spawnSync"), execSync: notProvided("execSync"), execFileSync: notProvided("execFileSync"),
  };
}

/** A command line's words: whitespace separates, single and double quotes hold, a backslash escapes. */
export function words(line) {
  const out = [];
  let word = null, quote = null;
  for (let i = 0; i < line.length; i += 1) {
    const c = line[i];
    if (quote) { if (c === quote) quote = null; else if (c === "\\" && quote === '"' && i + 1 < line.length) word += line[++i]; else word += c; continue; }
    if (c === "'" || c === '"') { quote = c; word ??= ""; continue; }
    if (c === "\\" && i + 1 < line.length) { word = (word ?? "") + line[++i]; continue; }
    if (/\s/.test(c)) { if (word !== null) { out.push(word); word = null; } continue; }
    word = (word ?? "") + c;
  }
  if (word !== null) out.push(word);
  return out;
}
