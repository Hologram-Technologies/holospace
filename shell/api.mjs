// @holospace/api: WebContainers' public API (@webcontainer/api 1.6.4, read from its published types on 2026-11-30)
// over a holospace, so a page written for WebContainers runs by changing its import. The file system, mount
// and export are whole; spawn runs WebAssembly (WASI 0.2) programs from the holospace's command table, `node` in the
// in-tab Node runtime (node-host.mjs), and `npm` and `npx` (npm.mjs). Its processes share one loopback network
// (network.mjs): a port one opens is announced (port, server-ready) and reached by the others and by the page
// (holospace.fetch). `pnpm` and `yarn` are their common verbs over npm.mjs's installer and runner; `jsh` is the shell
// (jsh.mjs). Any other name is a command not found, never a fake.
//
// It decides nothing. Processes are the process kernel's (HK-11) and their imports the imports kernel's (HK-10),
// asked through the pinned kernels; the file system is vfs.mjs's live tree; nothing here needs cross-origin
// isolation, a server, an account or an API key.
import { createVfs, fsError, glob, normalize, vfsProvider } from "./vfs.mjs";
import { createNetwork } from "./network.mjs";
import { DEFAULT_ZONES } from "./preview/zones.mjs";

const failure = (code, message) => Object.assign(new Error(message), { code });
const enc = new TextEncoder();
const dec = new TextDecoder();

let booted = null;
let apiKey = null;

/** Accepted for compatibility: Holospace needs no key. Throws after a boot, as WebContainers does. */
export function configureAPIKey(key) {
  if (booted) throw failure("api.key", "configureAPIKey must be called before WebContainer.boot");
  apiKey = String(key);
}
/** Accepted for compatibility: Holospace needs no account, so every visitor is authorized. */
export const auth = Object.freeze({
  init: () => { if (booted) throw failure("api.auth", "auth.init must be called before WebContainer.boot"); return { status: "authorized" }; },
  startAuthFlow: () => {},
  loggedIn: () => Promise.resolve(),
  logout: () => Promise.resolve(),
  on: () => () => {},
});
export const PreviewMessageType = Object.freeze({ UncaughtException: "PREVIEW_UNCAUGHT_EXCEPTION", UnhandledRejection: "PREVIEW_UNHANDLED_REJECTION", ConsoleError: "PREVIEW_CONSOLE_ERROR" });

// What a Node process may load from (HK-20's root): the container's whole tree, its own and no one else's, as a
// WebContainer's file system is its program's (/tmp, the npx cache and the workdir alike).
const CONTAINER_ROOT = "/";
// Where Node, npm and the shell are, as a program names them (process.execPath is /usr/local/bin/node): the command
// itself, unless the container holds a file of its own at that path.
const SYSTEM_PATH = /^\/(?:usr\/(?:local\/)?)?bin\/(node|npm|npx|jsh|sh)$/;
const systemCommand = (command, vfs) => { const m = SYSTEM_PATH.exec(String(command)); if (!m) return command; try { vfs.fs.lstat(command); return command; } catch { return m[1]; } };

// The page's package cache: one durable store (backing.mjs's best) for every container on the page, opened when first needed.
let PACKAGE_CACHE = null;
const packageCache = (kernels) => (PACKAGE_CACHE ??= import("./store.mjs").then(async ({ openStore, bestBacking }) => openStore(await bestBacking(), kernels)).catch(() => { PACKAGE_CACHE = null; return null; }));

/**
 * Reloads a preview frame (WebContainers' reloadPreview): the preview's page is asked to reload itself (the preview
 * script answers, preview-host.mjs); one that does not answer within `hardRefreshTimeout` ms is loaded again. Settles
 * once the page has loaded again.
 */
export async function reloadPreview(preview, hardRefreshTimeout = 200) {
  const src = preview.src;
  await new Promise((done) => {
    const settle = () => { clearTimeout(timer); window.removeEventListener("message", heard); done(); };
    // Asked and answered: done once the page has loaded again.
    const heard = (event) => {
      if (event.source !== preview.contentWindow || event.data?.protocol !== "holospace-preview/1" || event.data.type !== "reloading") return;
      clearTimeout(timer);
      window.removeEventListener("message", heard);
      preview.addEventListener("load", () => done(), { once: true });
    };
    const timer = setTimeout(() => { preview.src = src; settle(); }, hardRefreshTimeout);
    window.addEventListener("message", heard);
    try { preview.contentWindow?.postMessage({ protocol: "holospace-preview/1", type: "reload" }, "*"); } catch { preview.src = src; settle(); }
  });
}

/**
 * Opens the kernels the shell pins (kernels/kernel.json beside this module), once. On a page, in a worker of their own
 * (kernel-worker.mjs), so the page's policy need not allow WebAssembly to compile; a page that cannot start that
 * worker opens them itself. Elsewhere (Node, a worker), here.
 */
let pinnedKernels = null;
export async function openPinnedKernels() {
  pinnedKernels ??= (async () => {
    if (typeof window === "object" && typeof Worker === "function") {
      try { return await kernelsInWorker(); } catch (error) { if (error?.code !== "kernel.worker") throw error; }
    }
    const { openKernels, onDemandOf } = await import("./kernel.mjs");
    const base = new URL("./", import.meta.url);
    const bytes = async (path) => new Uint8Array(await (await fetch(new URL(path, base))).arrayBuffer());
    const pinned = await (await fetch(new URL("kernels/kernel.json", base))).json();
    return openKernels({ holoBytes: await bytes(pinned.holo), pin: pinned.blake3, sha256: pinned.sha256, onDemand: onDemandOf(pinned, bytes) });
  })();
  // A failed open is not kept: the next spawn tries again.
  pinnedKernels.catch(() => { pinnedKernels = null; });
  return pinnedKernels;
}

/** The kernels as kernel.mjs gives them, each `decide(line)` answered by the kernel worker. */
async function kernelsInWorker() {
  const { scriptURL } = await import("./trusted-types.mjs");
  let worker;
  try { worker = new Worker(scriptURL(new URL("./kernel-worker.bundle.mjs", import.meta.url)), { type: "module" }); } catch (error) { throw Object.assign(new Error(`the kernel worker did not start: ${error?.message ?? error}`), { code: "kernel.worker" }); }
  const waiting = new Map();
  let next = 0;
  const opened = await new Promise((resolve, reject) => {
    worker.onerror = (event) => { event.preventDefault?.(); reject(Object.assign(new Error(`the kernel worker failed: ${event.message ?? "it did not load"}`), { code: "kernel.worker" })); };
    worker.onmessage = ({ data }) => {
      if (data.opened) return resolve(data.opened);
      if (data.failed) return reject(Object.assign(new Error(data.failed.message), { code: data.failed.code }));
      const pending = waiting.get(data.id);
      if (!pending) return;
      waiting.delete(data.id);
      if (data.error) pending.reject(Object.assign(new Error(data.error.message), { code: data.error.code })); else pending.resolve(data.answer);
    };
  }).catch((error) => { worker.terminate(); throw error; });
  // The worker's kernels are the pinned holos, named by their BLAKE3 labels: a word's answer to a line is fixed by those
  // bytes, so an answer is kept here and a line asked again costs no crossing to the worker (a crossing is 15 ms in
  // some engines' workers). An asking that fails is not kept. Bounded, oldest first.
  const answers = new Map();
  const askWorker = (kernel, line) => new Promise((resolve, reject) => { const id = (next += 1); waiting.set(id, { resolve, reject }); worker.postMessage({ id, kernel, line }); });
  const ask = (kernel, line) => {
    const key = `${kernel}
${line = String(line)}`;
    const known = answers.get(key);
    if (known) return known;
    const asking = askWorker(kernel, line);
    answers.set(key, asking);
    asking.catch(() => { if (answers.get(key) === asking) answers.delete(key); });
    if (answers.size > 4096) answers.delete(answers.keys().next().value);
    return asking;
  };
  const words = Object.fromEntries(opened.names.map((name) => [name, Object.freeze({ name, source: "kernel worker", decide: (line) => ask(name, line) })]));
  return Object.freeze({ address: opened.address, sha256: opened.sha256, vectors: opened.vectors, ...words });
}

export class WebContainer {
  #listening = new Set(); #portWatchers = new Set();
  #vfs; #workdir; #events = new Map(); #torn = false; #kernels; #commands = new Map(); #previewScript = null; #options; #keeper = null; #resolveTable = null; #network; #installFrom; #githubFrom; #previews = null; #previewsReady = null; #onPreviewMessage = null;

  /**
   * One instance at a time, as WebContainers. Holospace options beside WebContainers' own: `kernels` (an opened set,
   * as kernel.mjs's openKernels gives) and `persist: { name, store? }`, which restores the tree kept under `name` and
   * keeps every change from then on (persist.mjs), in `store` or else the best durable store this browser has.
   */
  static async boot(options = {}) {
    if (booted) throw failure("api.boot", "Only a single WebContainer instance can be booted");
    const name = options.workdirName;
    if (name !== undefined && (typeof name !== "string" || name === "" || name.includes("/") || name === ".." || name === ".")) throw failure("api.boot", "workdirName should be a valid folder name");
    const container = new WebContainer(options);
    booted = container;
    if (options.persist) {
      try { await container.#keep(options.persist); } catch (error) { booted = null; container.#torn = true; throw error; }
    }
    return container;
  }

  async #keep({ name, store }) {
    const { persistTree } = await import("./persist.mjs");
    const kernels = await (this.#kernels ??= openPinnedKernels());
    if (!store) {
      const { openStore, bestBacking } = await import("./store.mjs");
      store = openStore(await bestBacking(), kernels);
    }
    this.#keeper = persistTree(this.#vfs, store, String(name), { tree: (line) => kernels.tree.decide(line), onError: (error) => this.#emit("error", { message: `the tree was not kept: ${error?.message ?? error}` }) });
    await this.#keeper.open();
    // A kept tree from an earlier visit may predate this workdir.
    this.#vfs.fs.mkdir(this.#workdir, { recursive: true });
    // The last changes before a tab goes are written if the browser gives the time.
    globalThis.addEventListener?.("pagehide", () => { this.#keeper?.flush().catch(() => {}); });
  }

  constructor(options = {}) {
    if (booted) throw failure("api.boot", "use WebContainer.boot()");
    this.#options = { coep: options.coep ?? "require-corp", forwardPreviewErrors: options.forwardPreviewErrors ?? false, apiKey, nodeVersion: options.nodeVersion };
    // Where npm install fetches from (Holospace's own option): { registry, fetch, platform }; the npm registry by default.
    this.#installFrom = options.install ?? {};
    // Where GitHub import reads from (Holospace's own option): { fetch, api, raw }; GitHub itself by default.
    this.#githubFrom = options.github ?? {};
    this.#vfs = createVfs();
    // As on Linux: a /tmp for programs to write to (os.tmpdir() names it).
    this.#vfs.fs.mkdir("/tmp", { recursive: true, mode: 0o1777 });
    this.#workdir = `/home/${options.workdirName ?? "project"}`;
    this.#vfs.fs.mkdir(this.#workdir, { recursive: true });
    // The container's loopback network (network.mjs): a port opened by any of its processes is announced, as
    // WebContainers announces it. With preview zones (Holospace's own option, `preview: { zones }`), each port is
    // given an origin of its own on the first zone that holds to the pinned files (preview-host.mjs), and announced
    // once that origin answers; without them, or when no zone can, its URL is the loopback's.
    const zones = options.preview?.zones ?? DEFAULT_ZONES;
    if (zones.length && typeof document !== "undefined") {
      const errors = () => ({ true: "all", "exceptions-only": "exceptions" })[String(this.#options.forwardPreviewErrors)] ?? "none";
      this.#previewsReady = import("./preview-host.mjs").then(({ createPreviewHost }) => {
        this.#previews = createPreviewHost({ zones, fetchPort: (port, path, init) => this.holospace.fetch(port, path, init), connectPort: (port, h) => { const peer = this.#network.connect(port, h); return peer ? { write: (b) => peer.data(b), end: () => peer.end(), destroy: () => peer.close() } : null; }, script: () => this.#previewScript, errors, onPassedOver: (zone, error) => this.#emit("error", { message: `preview zone ${zone.zone} passed over: ${error.message}` }) });
        // What a preview's page says went wrong, from its own origin only.
        this.#onPreviewMessage = (event) => { if (this.#previews?.isPreviewOrigin(event.origin) && isPreviewMessage(event.data)) this.#emit("preview-message", event.data); };
        globalThis.addEventListener?.("message", this.#onPreviewMessage);
        return this.#previews;
      });
      this.#previewsReady.catch(() => {});
    }
    const local = (port) => `http://localhost:${port}`;
    this.#network = createNetwork({ onPort: (port, type) => {
      if (type === "open") this.#listening.add(port); else if (type === "close") this.#listening.delete(port);
      for (const told of this.#portWatchers) { try { told(port, type); } catch { /* the watcher's own */ } }
      if (!this.#previewsReady) { this.#emit("port", port, type, local(port)); if (type === "open") this.#emit("server-ready", port, local(port)); return; }
      if (type === "close") { const url = this.#previews?.urlOf(port) ?? local(port); this.#previews?.close(port); this.#emit("port", port, "close", url); return; }
      this.#previewsReady.then((host) => host.open(port)).then(
        (url) => { this.#emit("port", port, "open", url); this.#emit("server-ready", port, url); },
        (error) => { this.#emit("error", { message: error.message }); this.#emit("port", port, "open", local(port)); this.#emit("server-ready", port, local(port)); },
      );
    } });
    // Opening the kernels and transpiling a command do not depend on each other, so both start as early as they
    // can and run at once: the kernels now, in the background (nothing waits on boot for them), and a command's
    // transpile when it is added. The first spawn then waits on the slower of the two, not their sum.
    this.#kernels = options.kernels ? Promise.resolve(options.kernels) : null;
    if (!this.#kernels && options.warm !== false) { this.#kernels = openPinnedKernels(); this.#kernels.catch(() => {}); }
    this.fs = this.#fileSystem();
    /** What Holospace adds, beside WebContainers' surface. */
    this.holospace = Object.freeze({
      vfs: this.#vfs,
      commands: Object.freeze({
        add: (name, bytes) => {
          if (!/^[A-Za-z0-9._+-]{1,64}$/.test(name)) throw failure("api.command", `${name} is not a command name`);
          const program = new Uint8Array(bytes);
          this.#commands.set(name, program);
          if (options.warm !== false) import("./wasi.mjs").then((wasi) => wasi.transpileComponent(program)).catch(() => {});
        },
        remove: (name) => this.#commands.delete(name),
        list: () => [...this.#commands.keys()].sort(),
      }),
      /** The kept tree, when booted with `persist`: flush() writes every change so far and gives the manifest's label. */
      persist: Object.freeze({
        flush: () => (this.#keeper ? this.#keeper.flush() : Promise.reject(failure("api.persist", "this container was not booted with persist"))),
        label: () => this.#keeper?.label() ?? null,
      }),
      /**
       * Installs package.json's dependencies under the workdir (or `cwd` in it) from the npm registry (install.mjs):
       * versions by the kernel's semver word, every tarball verified, kept in the store when booted with `persist`.
       * Not `npm`: no package's scripts are run. Gives the installer's report.
       */
      install: async ({ cwd = ".", registry, platform } = {}) => { this.#alive(); return this.#install(this.#at(cwd), { registry, platform }); },
      /**
       * A request to whatever listens on `port` in this container, as fetch takes it (`input` a path or a URL whose
       * path is used): it goes over the container's network as HTTP/1.1, as a browser's would. Gives the Response.
       */
      fetch: async (port, input = "/", init) => {
        this.#alive();
        const { wireFetch } = await import("./node/http-wire.mjs");
        const path = input instanceof Request ? new URL(input.url).pathname + new URL(input.url).search : String(input).replace(/^[a-z]+:\/\/[^/]*/i, "");
        const request = new Request(new URL(path.startsWith("/") ? path : `/${path}`, `http://localhost:${Number(port)}`), input instanceof Request ? input : init);
        return wireFetch((h) => {
          const peer = this.#network.connect(port, { data: h.data, end: h.end, close: h.close });
          if (!peer) { queueMicrotask(() => h.refused("ECONNREFUSED")); return { write() {}, end() {}, destroy() {} }; }
          return { write: (bytes) => peer.data(bytes), end: () => peer.end(), destroy: () => peer.close() };
        }, request);
      },
      /**
       * Imports a GitHub repository's files at one commit (github.mjs) into the workdir, or `into` in it: "owner/repo",
       * a github.com URL (with /tree/<ref>/<path>), `ref` and `path` (a folder of it) to choose. Every file is held to its
       * git blob id and the tree is admitted by the runtime kernel's tree word (HK-21) as mount admits one; booted
       * with persist, each file is kept by BLAKE3, so a second import fetches only what changed. `token` is sent to
       * GitHub and never kept. Gives { owner, repo, ref, commit, files, fetched, fromStore, skipped, bytes, ms }.
       */
      importGitHub: async (source, { ref, path, into = ".", token } = {}) => {
        this.#alive();
        const { readRepository, toFileSystemTree } = await import("./github.mjs");
        const read = await readRepository(source, { ref, path, token, store: this.#keeper?.store ?? null, ...this.#githubFrom });
        const base = this.#at(into);
        const tree = toFileSystemTree(read);
        // The tree word admits it before the folder it goes in is made: a refused import leaves nothing behind.
        const [{ admitEntries, fileSystemTreeEntries }, kernels] = await Promise.all([import("./tree.mjs"), this.#kernels ??= openPinnedKernels()]);
        await admitEntries(fileSystemTreeEntries(tree, base), (line) => kernels.tree.decide(line));
        this.#vfs.fs.mkdir(base, { recursive: true });
        await this.mount(tree, { mountPoint: into });
        for (const [file, , mode] of read.files) if (mode === 0o755) { try { this.#vfs.fs.chmod(`${base}/${file}`, 0o755); } catch { /* left as written */ } }
        const { owner, repo, ref: named, commit, fetched, fromStore, skipped, bytes, ms } = read;
        return { owner, repo, ref: named, commit, files: read.files.length + read.links.length, fetched, fromStore, skipped, bytes, ms };
      },
      /** The ports listened on in this container now. */
      ports: () => this.#network.ports(),
      snapshot: () => this.#vfs.snapshot(),
      restore: (data) => this.#vfs.restore(data),
      options: Object.freeze({ ...this.#options }),
    });
  }

  async #install(at, { registry, platform } = {}) {
    const [{ install }, { semverResolver }] = await Promise.all([import("./install.mjs"), import("./semver.mjs")]);
    const kernels = await (this.#kernels ??= openPinnedKernels());
    const from = { ...this.#installFrom, ...(registry ? { registry } : {}), ...(platform ? { platform } : {}) };
    // Every tarball and file is kept by BLAKE3 (install.mjs): in the kept tree's store when booted with persist, else in
    // the page's package cache, a durable store shared by every container on the page, as npm's own cache is
    // (`install: { cache: false }` keeps none). A package installed once is installed again with no network.
    const store = this.#keeper?.store ?? (from.cache === false ? null : await packageCache(kernels));
    const { cache: _cache, ...rest } = from;
    return install({ fs: this.#vfs.fs, cwd: at, semver: semverResolver((line) => kernels.semver.decide(line)), decide: (line) => kernels.install.decide(line), substitute: (line) => kernels.substitute.decide(line), tree: (line) => kernels.tree.decide(line), store, ...rest });
  }

  get workdir() { this.#alive(); return this.#workdir; }
  /**
   * This container's ports, as a preview host reaches them: `fetchPort(port, path, init)` answers a request and
   * `connectPort(port, handlers)` opens a connection. Holospace's own: what port-share.mjs shares with another of the
   * person's devices over the link, so a preview there is answered from here.
   */
  /**
   * Share every port this container listens on with the person's other devices, now and as each opens, and stop
   * sharing one when its server ends: `ports` is the map a link answers streams from (device-sync.mjs's `ports`).
   * A preview on another device is then answered from here (port-share.mjs `remotePorts`). Whether each stream is
   * answered is still the net kernel's serve word's. Gives a function that ends every share.
   */
  async shareWith(ports) {
    this.#alive();
    const { sharePort } = await import("./port-share.mjs");
    const access = this.portAccess();
    const stops = new Map();
    const told = (port, type) => {
      if (type === "open" && !stops.has(port)) stops.set(port, sharePort(ports, port, access));
      else if (type === "close") { stops.get(port)?.(); stops.delete(port); }
    };
    for (const port of this.#listening) told(port, "open");
    this.#portWatchers.add(told);
    return () => { this.#portWatchers.delete(told); for (const stop of stops.values()) stop(); stops.clear(); };
  }
  portAccess() {
    this.#alive();
    return {
      fetchPort: (port, path, init) => this.holospace.fetch(port, path, init),
      connectPort: (port, h) => { const peer = this.#network.connect(port, h); return peer ? { write: (b) => peer.data(b), end: () => peer.end(), destroy: () => peer.close() } : null; },
    };
  }
  get path() { this.#alive(); return "/bin:/usr/bin:/usr/local/bin"; }

  #alive() { if (this.#torn) throw failure("api.torn", "this WebContainer was torn down"); }
  // As WebContainers' fs: a path is the workdir's, absolute or not ('/index.js' is the workdir's index.js), and no
  // path reaches above the workdir.
  #at(path) { const inside = normalize(String(path), "/"); return inside === "/" ? this.#workdir : `${this.#workdir}${inside}`; }
  #emit(event, ...args) { for (const listener of this.#events.get(event) ?? []) { try { listener(...args); } catch {} } }

  #fileSystem() {
    const vfs = this.#vfs;
    const at = (path) => { this.#alive(); return this.#at(path); };
    const encodingOf = (options) => (typeof options === "string" ? options : options?.encoding ?? null);
    const wrap = (run) => (...args) => { try { return Promise.resolve(run(...args)); } catch (error) { return Promise.reject(error); } };
    return Object.freeze({
      readFile: wrap((path, encoding = null) => vfs.fs.readFile(at(path), encoding)),
      writeFile: wrap((path, data, options) => vfs.fs.writeFile(at(path), data, { encoding: encodingOf(options) ?? undefined })),
      readdir: wrap((path, options) => {
        const buffer = options === "buffer" || options?.encoding === "buffer";
        const entries = vfs.fs.readdir(at(path), { withFileTypes: Boolean(options?.withFileTypes) });
        if (!buffer) return entries;
        return options?.withFileTypes ? entries.map((d) => ({ ...d, name: enc.encode(d.name) })) : entries.map((name) => enc.encode(name));
      }),
      mkdir: wrap((path, options) => vfs.fs.mkdir(at(path), { recursive: Boolean(options?.recursive) })),
      rm: wrap((path, options) => vfs.fs.rm(at(path), { recursive: Boolean(options?.recursive), force: Boolean(options?.force) })),
      rename: wrap((from, to) => vfs.fs.rename(at(from), at(to))),
      watch: (path, options, listener) => {
        if (typeof options === "function") [options, listener] = [{}, options];
        const buffer = options?.encoding === "buffer";
        return vfs.fs.watch(at(path), { recursive: Boolean(options?.recursive) }, (event, name) => listener?.(event, buffer ? enc.encode(name) : name));
      },
    });
  }

  /** Writes a FileSystemTree, or bytes from export(…, { format: "binary" }), under the workdir or `mountPoint`. */
  async mount(tree, { mountPoint } = {}) {
    this.#alive();
    const at = mountPoint === undefined ? this.#workdir : this.#at(mountPoint);
    if (tree instanceof ArrayBuffer || ArrayBuffer.isView(tree)) {
      const bytes = tree instanceof ArrayBuffer ? new Uint8Array(tree) : new Uint8Array(tree.buffer, tree.byteOffset, tree.byteLength);
      // Bytes are either what @webcontainer/snapshot writes, or this API's own binary export.
      const snapshot = await import("./wc-snapshot.mjs");
      tree = snapshot.isWebContainerSnapshot(bytes) ? snapshot.readWebContainerSnapshot(bytes) : fromBinary(bytes);
    }
    // Every entry is the runtime kernel's to admit (HK-21) before any of the tree is taken in.
    const [{ admitEntries, fileSystemTreeEntries }, kernels] = await Promise.all([import("./tree.mjs"), this.#kernels ??= openPinnedKernels()]);
    await admitEntries(fileSystemTreeEntries(tree, at), (line) => kernels.tree.decide(line));
    this.#vfs.mount(tree, at);
  }

  /** The tree under `path`: 'json' (the default), 'binary' (mount takes it back), or 'zip'. */
  async export(path, { format = "json", includes, excludes } = {}) {
    this.#alive();
    const tree = this.#vfs.tree(this.#at(path), { includes, excludes });
    if (format === "json") return tree;
    if (format === "binary") return toBinary(tree);
    if (format === "zip") return zip(tree);
    throw failure("api.export", `no export format ${format}`);
  }

  on(event, listener) {
    this.#alive();
    if (!["port", "server-ready", "error", "preview-message", "xdg-open", "code"].includes(event)) throw failure("api.event", `no event ${event}`);
    const set = this.#events.get(event) ?? new Set();
    this.#events.set(event, set.add(listener));
    return () => set.delete(listener);
  }

  async setPreviewScript(scriptSrc, options = {}) { this.#alive(); this.#previewScript = { scriptSrc: String(scriptSrc), ...options }; }

  /** Runs a command. `spawn(command, args?, options?)` or `spawn(command, options?)`. */
  async spawn(command, args = [], options = {}) {
    this.#alive();
    if (!Array.isArray(args)) [args, options] = [[], args ?? {}];
    command = systemCommand(command, this.#vfs);
    const program = this.#commands.get(command);
    if (!program && command === "node") return this.#node(args, options);
    if (!program && ["npm", "npx", "pnpm", "yarn"].includes(command)) return this.#npm(command, args, options);
    // sh is jsh: a program that runs `sh -c <line>` (nodemon, npm-run-all and the like) gets the shell that reads it.
    if (!program && (command === "jsh" || command === "sh")) return this.#jsh(args, options);
    if (!program) return finished(`jsh: command not found: ${command}\r\n`, 127, options);
    const kernels = await (this.#kernels ??= openPinnedKernels());
    const { spawnProcess } = await import("./process.mjs");
    const { labelOf } = await import("./store.mjs");
    const cwd = this.#at(options.cwd ?? ".");
    const relative = cwd === this.#workdir ? "" : cwd.startsWith(`${this.#workdir}/`) ? cwd.slice(this.#workdir.length + 1) : null;
    if (relative === null) throw fsError("ENOENT", "spawn", cwd);
    const env = Object.fromEntries(Object.entries(options.env ?? {}).map(([k, v]) => [k, String(v)]));
    let spawned;
    try {
      spawned = await spawnProcess(program, {
        expected: await labelOf(program), decide: (line) => kernels.process.decide(line), imports: (line) => kernels.programImports.decide(line),
        args, env: { PATH: this.path, HOME: this.#workdir, SHELL: "/bin/jsh", PWD: cwd, ...env }, cwd: relative, workspace: await vfsProvider(this.#vfs, this.#workdir), name: command,
        terminal: options.terminal ?? null,
      });
    } catch (error) {
      this.#emit("error", { message: String(error?.message ?? error) });
      return finished(`jsh: ${command}: ${error?.message ?? error}\r\n`, 126, options);
    }
    const output = options.output === false ? new ReadableStream({ start() {} }) : spawned.output.pipeThrough(new TransformStream({ transform: (chunk, out) => out.enqueue(typeof chunk === "string" ? chunk : dec.decode(chunk, { stream: true })) }));
    const writer = spawned.input.getWriter();
    return {
      output,
      input: new WritableStream({ write: (text) => writer.write(enc.encode(String(text))), close: () => writer.close() }),
      exit: spawned.exit.then((ended) => (ended.code ?? 1)),
      kill: () => { spawned.kill(); },
      resize: ({ cols, rows }) => { spawned.resize(cols, rows); },
    };
  }

  /**
   * `node`: the in-tab Node runtime (node-host.mjs), in a worker of its own over the live tree. Which path runs
   * JavaScript is the runtime kernel's (HK-18, `builtin`), asked before anything starts; where each module resolves is
   * its resolve word's (HK-20), from the table of its answers read once for this container.
   */
  async #node(args, options) {
    let table;
    try { table = await this.#nodeTable(); } catch (error) { return finished(`jsh: node: ${error.message}\r\n`, 126, options); }
    const { spawnNode } = await import("./node-host.mjs");
    const cwd = this.#at(options.cwd ?? ".");
    const env = Object.fromEntries(Object.entries(options.env ?? {}).map(([k, v]) => [k, String(v)]));
    const spawned = await spawnNode({ vfs: this.#vfs, argv: args.map(String), env: { PATH: this.path, HOME: this.#workdir, SHELL: "/bin/jsh", PWD: cwd, ...env }, cwd, root: CONTAINER_ROOT, table, version: this.#options.nodeVersion, network: this.#network, onSpawn: (spec, sink) => this.#child(spec, sink) });
    const output = options.output === false ? new ReadableStream({ start() {} }) : spawned.output;
    return { output, input: spawned.input, exit: spawned.exit, kill: spawned.kill, resize: spawned.resize };
  }

  /**
   * Before any Node process starts: the runtime kernel's word on which path runs JavaScript (HK-18, `builtin js yes no
   * no`, which must answer runtime), then its resolve answers (HK-20), read once for this container.
   */
  async #nodeTable() {
    const kernels = await (this.#kernels ??= openPinnedKernels());
    const path = String(await kernels.builtin.decide("js yes no no")).trim();
    if (path !== "runtime") throw failure("api.node", `the runtime kernel answered ${path} to "builtin js yes no no"`);
    const { decisionTable } = await import("./resolve.mjs");
    this.#resolveTable ??= decisionTable((line) => kernels.resolve.decide(line));
    return this.#resolveTable;
  }

  /**
   * `npm` and `npx` (npm.mjs): an install by install.mjs, a script's commands each started here, by spawn.
   */
  async #npm(name, args, options) {
    const cwd = this.#at(options.cwd ?? ".");
    const env = { PATH: this.path, HOME: this.#workdir, SHELL: "/bin/jsh", PWD: cwd, ...Object.fromEntries(Object.entries(options.env ?? {}).map(([k, v]) => [k, String(v)])) };
    const { npmProcess } = await import("./npm.mjs");
    const inside = (path) => (path === this.#workdir ? "." : path.startsWith(`${this.#workdir}/`) ? path.slice(this.#workdir.length + 1) : null);
    const kernels = await (this.#kernels ??= openPinnedKernels());
    const spawned = npmProcess(name, args.map(String), {
      fs: this.#vfs.fs, cwd, env,
      install: (at) => this.#install(at),
      read: (line) => kernels.commandLine.decide(line),
      launch: (spec, sink) => this.#child(spec, sink),
      has: (command) => this.#has(command),
      start: (command, argv, o) => {
        const relative = inside(o.cwd);
        if (relative === null) return finished(`jsh: ${command}: ${o.cwd} is outside the workdir\r\n`, 126, {});
        return this.spawn(command, argv, { cwd: relative, env: o.env });
      },
    });
    const output = options.output === false ? new ReadableStream({ start() {} }) : spawned.output;
    return { output, input: spawned.input, exit: spawned.exit, kill: spawned.kill, resize: spawned.resize };
  }

  /**
   * `jsh` (jsh.mjs): the shell, its every line read by the kernel's line word (HK-14, HK-15), its commands started
   * as a Node process's children are. Interactive when given a terminal; `jsh -c <line>` runs one line.
   */
  async #jsh(args, options) {
    const cwd = this.#at(options.cwd ?? ".");
    const env = { PATH: this.path, HOME: this.#workdir, SHELL: "/bin/jsh", PWD: cwd, ...Object.fromEntries(Object.entries(options.env ?? {}).map(([k, v]) => [k, String(v)])) };
    const [{ jshProcess }, kernels] = await Promise.all([import("./jsh.mjs"), this.#kernels ??= openPinnedKernels()]);
    const spawned = jshProcess(args.map(String), {
      fs: this.#vfs.fs, cwd, env, home: this.#workdir, terminal: options.terminal ?? null,
      read: (line) => kernels.commandLine.decide(line),
      launch: (spec, sink) => this.#child(spec, sink),
      has: (command) => this.#has(command),
    });
    const output = options.output === false ? new ReadableStream({ start() {} }) : spawned.output;
    return { output, input: spawned.input, exit: spawned.exit, kill: spawned.kill, resize: spawned.resize };
  }

  /** Whether spawn starts `command`: the runtime's own, or a program of the command table. */
  #has(command) { return ["node", "npm", "npx", "pnpm", "yarn", "jsh", "sh"].includes(command) || this.#commands.has(command); }

  /**
   * A child a Node process asked for (child_process): `node` in a worker of its own, any other command by spawn, its
   * output and exit given back to the process that asked. Its cwd is a path in the live tree.
   */
  async #child(spec, sink) {
    const { args, cwd, env } = spec;
    const command = systemCommand(spec.command, this.#vfs);
    if (command === "node") {
      let table;
      try { table = await this.#nodeTable(); } catch (error) { sink.error(error); return null; }
      const { spawnNode } = await import("./node-host.mjs");
      const p = await spawnNode({ vfs: this.#vfs, argv: args, env, cwd, root: CONTAINER_ROOT, table, worker: spec.worker ?? null, version: this.#options.nodeVersion, network: this.#network, ipc: Boolean(spec.ipc), onMessage: (m) => sink.message?.(m), onDisconnect: () => sink.disconnected?.(), onData: (fd, data) => sink.output(fd, data), onSpawn: (spec, inner) => this.#child(spec, inner) });
      p.exit.then((code) => sink.exit(code));
      const writer = p.input.getWriter();
      return { input: (text) => writer.write(text).catch(() => {}), end: () => writer.close().catch(() => {}), kill: () => p.kill(), send: (m) => p.send(m), disconnect: () => p.disconnect() };
    }
    const relative = cwd === this.#workdir ? "." : cwd.startsWith(`${this.#workdir}/`) ? cwd.slice(this.#workdir.length + 1) : null;
    if (relative === null) { sink.error(Object.assign(new Error(`spawn ${command} ENOENT: ${cwd} is outside the workdir`), { code: "ENOENT" })); return null; }
    const p = await this.spawn(command, args, { cwd: relative, env });
    p.output.pipeTo(new WritableStream({ write: (text) => sink.output(1, text.replace(/\r\n/g, "\n")) })).catch(() => {});
    p.exit.then((code) => sink.exit(code));
    const writer = p.input.getWriter();
    return { input: (text) => writer.write(text).catch(() => {}), end: () => writer.close().catch(() => {}), kill: () => p.kill() };
  }

  teardown() {
    if (this.#torn) return;
    this.#torn = true;
    this.#events.clear();
    this.#keeper?.close().catch(() => {});
    this.#previews?.closeAll();
    if (this.#onPreviewMessage) globalThis.removeEventListener?.("message", this.#onPreviewMessage);
    if (booted === this) booted = null;
  }
}

/** A process that has already ended: `text` on its output, then `code`. */
function finished(text, code, options) {
  return {
    output: new ReadableStream({ start(controller) { if (options?.output !== false) controller.enqueue(text); controller.close(); } }),
    input: new WritableStream(),
    exit: Promise.resolve(code),
    kill() {},
    resize() {},
  };
}

// The binary form of a tree this API exports: "HSFT", a version byte, then JSON whose file contents are base64.
// Holospace's own, as it keeps symbolic links; mount also takes what @webcontainer/snapshot writes (wc-snapshot.mjs).
const MAGIC = [0x48, 0x53, 0x46, 0x54, 1];
const b64 = (bytes) => { let s = ""; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); };
function toBinary(tree) {
  const walk = (t) => Object.fromEntries(Object.entries(t).map(([name, e]) => [name, e.directory ? { directory: walk(e.directory) } : typeof e.file.symlink === "string" ? e : { file: { base64: b64(e.file.contents instanceof Uint8Array ? e.file.contents : enc.encode(e.file.contents)) } }]));
  const body = enc.encode(JSON.stringify(walk(tree)));
  const out = new Uint8Array(MAGIC.length + body.length); out.set(MAGIC); out.set(body, MAGIC.length);
  return out;
}
function fromBinary(bytes) {
  if (!MAGIC.every((b, i) => bytes[i] === b)) throw failure("api.mount", "these bytes are not a tree this API exported");
  const walk = (t) => Object.fromEntries(Object.entries(t).map(([name, e]) => [name, e.directory ? { directory: walk(e.directory) } : e.file.base64 !== undefined ? { file: { contents: Uint8Array.from(atob(e.file.base64), (c) => c.charCodeAt(0)) } } : e]));
  return walk(JSON.parse(dec.decode(bytes.subarray(MAGIC.length))));
}

// A zip of the tree, stored (no compression), with CRC-32: every unzip tool reads it.
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n += 1) { let c = n; for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (bytes) => { let c = 0xffffffff; for (const b of bytes) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function zip(tree) {
  const files = [];
  const walk = (t, at) => { for (const [name, e] of Object.entries(t)) { const path = at ? `${at}/${name}` : name; if (e.directory) { files.push([`${path}/`, new Uint8Array(0)]); walk(e.directory, path); } else if (typeof e.file.symlink !== "string") files.push([path, e.file.contents instanceof Uint8Array ? e.file.contents : enc.encode(e.file.contents)]); } };
  walk(tree, "");
  const parts = [], central = [];
  let offset = 0;
  for (const [path, data] of files) {
    const name = enc.encode(path), crc = crc32(data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true); local.setUint16(4, 20, true); local.setUint16(6, 0x0800, true); local.setUint32(14, crc, true); local.setUint32(18, data.length, true); local.setUint32(22, data.length, true); local.setUint16(26, name.length, true);
    const entry = new DataView(new ArrayBuffer(46));
    entry.setUint32(0, 0x02014b50, true); entry.setUint16(4, 20, true); entry.setUint16(6, 20, true); entry.setUint16(8, 0x0800, true); entry.setUint32(16, crc, true); entry.setUint32(20, data.length, true); entry.setUint32(24, data.length, true); entry.setUint16(28, name.length, true); entry.setUint32(42, offset, true);
    parts.push(new Uint8Array(local.buffer), name, data); central.push(new Uint8Array(entry.buffer), name);
    offset += 30 + name.length + data.length;
  }
  const size = central.reduce((n, p) => n + p.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true); end.setUint32(12, size, true); end.setUint32(16, offset, true);
  const all = [...parts, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((n, p) => n + p.length, 0));
  let at = 0; for (const p of all) { out.set(p, at); at += p.length; }
  return out;
}

/** Whether `data` is a message a preview sent (WebContainers' isPreviewMessage). */
export function isPreviewMessage(data) {
  return data !== null && typeof data === "object" && Object.values(PreviewMessageType).includes(data.type) && typeof data.previewId === "string";
}

export { glob };
