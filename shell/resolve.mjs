// Node's module resolution over a holospace's live tree (vfs.mjs), as Node 22 resolves: `require` (CommonJS:
// extensions and directory indexes searched) and `import` (ESM: exact files only), exports and imports maps with
// conditions, subpath patterns, arrays and null targets, self-reference, nested and scoped node_modules, and the
// legacy `main` field. What a lookup finds is the algorithm's; whether it may be taken is the runtime kernel's
// (HK-20, route `resolve`: `<kind> <provided> <inside> <mapped>`), asked for every specifier and acted on as answered.
// Errors carry Node's codes: MODULE_NOT_FOUND / ERR_MODULE_NOT_FOUND, ERR_PACKAGE_PATH_NOT_EXPORTED,
// ERR_PACKAGE_IMPORT_NOT_DEFINED, ERR_UNSUPPORTED_ESM_URL_SCHEME, ERR_UNKNOWN_BUILTIN_MODULE, and
// `resolve.refused` with the kernel's line when the kernel refuses what the algorithm found.
import { normalize } from "./vfs.mjs";

/** Node 22's built-in module names (`require("module").builtinModules`, without the internal and prefix-only ones). */
export const BUILTINS = Object.freeze(["assert", "assert/strict", "async_hooks", "buffer", "child_process", "cluster", "console", "constants", "crypto", "dgram", "diagnostics_channel", "dns", "dns/promises", "domain", "events", "fs", "fs/promises", "http", "http2", "https", "inspector", "inspector/promises", "module", "net", "os", "path", "path/posix", "path/win32", "perf_hooks", "process", "punycode", "querystring", "readline", "readline/promises", "repl", "stream", "stream/consumers", "stream/promises", "stream/web", "string_decoder", "sys", "timers", "timers/promises", "tls", "trace_events", "tty", "url", "util", "util/types", "v8", "vm", "wasi", "worker_threads", "zlib"]);
/** Built-ins that exist only with the `node:` prefix. */
const PREFIX_ONLY = new Set(["sea", "sqlite", "test", "test/reporters"]);

const failure = (code, message, more = {}) => Object.assign(new Error(message), { code, ...more });

/**
 * A resolver over `vfs` (createVfs) for the workspace at `root`, asking `decide` (kernels.resolve.decide).
 * `provided` is the set of built-ins the runtime provides. Gives resolve(specifier, { from, mode }), where
 * `from` is the importing file's path and mode "require" or "import"; it answers { kind: "builtin", name } or
 * { kind: "file", path, format } (format "commonjs", "module" or "json"), or throws with Node's code.
 */
export function moduleResolver({ vfs, root = "/", decide, table: given = null, provided = [...BUILTINS, ...PREFIX_ONLY] }) {
  if (typeof decide !== "function" && !given) throw failure("resolve.decide", "a resolver needs the runtime kernel's resolve word, or its table of answers");
  let table = given;
  let reading = null;
  const answerOf = (line) => { const answer = table.get(line); if (answer === undefined) throw failure("resolve.table", `no answer of the kernel's for "${line}"`); return answer; };
  const fs = vfs.fs;
  const workspace = normalize(root);
  const have = new Set(provided);
  const isFile = (p) => { try { return fs.stat(p).isFile(); } catch { return false; } };
  const isDir = (p) => { try { return fs.stat(p).isDirectory(); } catch { return false; } };
  const real = (p) => { try { return fs.realpath(p); } catch { return p; } };
  const readJson = (p) => { try { return JSON.parse(fs.readFile(p, "utf8")); } catch { return null; } };
  const inside = (p) => p === workspace || p.startsWith(workspace === "/" ? "/" : `${workspace}/`);
  const dirOf = (p) => p.slice(0, p.lastIndexOf("/")) || "/";
  const join = (a, b) => normalize(b, a);

  const ask = (kind, { builtinProvided = true, at = null, mapped = "none" } = {}) => {
    const line = `${kind} ${builtinProvided ? "yes" : "no"} ${at === null || inside(at) ? "yes" : "no"} ${mapped}`;
    return { line, answer: answerOf(line) };
  };
  const refused = (specifier, asked) => failure("resolve.refused", `${specifier} is refused: the kernel answered ${asked.answer} to "${asked.line}"`, { line: asked.line, answer: asked.answer });

  // The package scope of a path: the nearest package.json above it, with its folder.
  const scopeOf = (path) => {
    for (let dir = isDir(path) ? path : dirOf(path); ; dir = dirOf(dir)) {
      if (!dir.endsWith("/node_modules")) {
        const pj = readJson(`${dir === "/" ? "" : dir}/package.json`);
        if (pj) return { dir, json: pj };
      }
      if (dir === "/") return null;
    }
  };
  const formatOf = (path) => {
    if (path.endsWith(".mjs")) return "module";
    if (path.endsWith(".cjs")) return "commonjs";
    if (path.endsWith(".json")) return "json";
    if (path.endsWith(".js")) return scopeOf(path)?.json?.type === "module" ? "module" : "commonjs";
    return "commonjs";
  };

  // ---- exports and imports maps (Node's PACKAGE_*_RESOLVE) ----
  const conditionsFor = (mode) => (mode === "import" ? ["node", "import", "default"] : ["node", "require", "default"]);
  function target(packageDir, value, patternMatch, conditions, isImports) {
    if (typeof value === "string") {
      if (!value.startsWith("./")) {
        if (isImports && !value.startsWith("../") && !value.startsWith("/") && !/^[a-z]+:/i.test(value)) return { bare: patternMatch === null ? value : value.replaceAll("*", patternMatch) };
        return undefined;
      }
      const filled = patternMatch === null ? value : value.replaceAll("*", patternMatch);
      if (filled.split("/").some((seg, i) => i > 0 && (seg === ".." || seg === "node_modules"))) return undefined;
      return { path: join(packageDir, filled) };
    }
    if (Array.isArray(value)) {
      for (const item of value) { const got = target(packageDir, item, patternMatch, conditions, isImports); if (got !== undefined && got !== null) return got; }
      return value.length ? undefined : null;
    }
    if (value && typeof value === "object") {
      for (const [key, inner] of Object.entries(value)) if (conditions.includes(key)) { const got = target(packageDir, inner, patternMatch, conditions, isImports); if (got !== undefined) return got; }
      return undefined;
    }
    return null;
  }
  function mapLookup(packageDir, map, subpath, conditions, isImports) {
    if (Object.hasOwn(map, subpath) && !subpath.includes("*")) return target(packageDir, map[subpath], null, conditions, isImports);
    let best = null;
    for (const key of Object.keys(map)) {
      const star = key.indexOf("*");
      if (star === -1 || key.indexOf("*", star + 1) !== -1) continue;
      const before = key.slice(0, star), after = key.slice(star + 1);
      if (subpath.startsWith(before) && subpath !== before && (after === "" || (subpath.endsWith(after) && subpath.length >= key.length))) {
        if (best === null || before.length > best.before.length || (before.length === best.before.length && key.length > best.key.length)) best = { key, before, after };
      }
    }
    if (!best) return null;
    return target(packageDir, map[best.key], subpath.slice(best.before.length, subpath.length - best.after.length), conditions, isImports);
  }
  const exportsMap = (exports) => {
    if (typeof exports === "string" || Array.isArray(exports)) return { ".": exports };
    if (exports && typeof exports === "object" && !Object.keys(exports).some((k) => k.startsWith("."))) return { ".": exports };
    return exports;
  };

  // ---- files and directories (CommonJS LOAD_AS_FILE / LOAD_AS_DIRECTORY; ESM exact) ----
  const EXTENSIONS = [".js", ".json", ".node"];
  function asFile(p) { if (isFile(p)) return p; for (const e of EXTENSIONS) if (isFile(p + e)) return p + e; return null; }
  function asIndex(p) { for (const e of EXTENSIONS) if (isFile(`${p}/index${e}`)) return `${p}/index${e}`; return null; }
  function asDirectory(p) {
    const pj = readJson(`${p}/package.json`);
    if (pj && typeof pj.main === "string" && pj.main) {
      const m = join(p, pj.main);
      const got = asFile(m) ?? asIndex(m);
      if (got) return got;
    }
    return asIndex(p);
  }
  // ESM's legacy main (Node's legacyMainResolve).
  function legacyMain(p, pj) {
    if (pj && typeof pj.main === "string" && pj.main) {
      const m = join(p, pj.main);
      for (const c of [m, `${m}.js`, `${m}.json`, `${m}.node`, `${m}/index.js`, `${m}/index.json`, `${m}/index.node`]) if (isFile(c)) return c;
    }
    for (const c of [`${p}/index.js`, `${p}/index.json`, `${p}/index.node`]) if (isFile(c)) return c;
    return null;
  }
  const notFound = (specifier, mode, from) => failure(mode === "import" ? "ERR_MODULE_NOT_FOUND" : "MODULE_NOT_FOUND", `Cannot find ${mode === "import" ? "module" : "module"} '${specifier}' imported from ${from}`);

  function asPath(specifier, at, mode, from) {
    const asked = ask(specifier.startsWith("/") ? "absolute" : "relative", { at });
    if (asked.answer !== "file") throw refused(specifier, asked);
    if (mode === "import" && isDir(at)) throw failure("ERR_UNSUPPORTED_DIR_IMPORT", `Directory import '${at}' is not supported resolving ES modules imported from ${from}`);
    const found = mode === "import" ? (isFile(at) ? at : null) : (asFile(at) ?? asDirectory(at));
    if (!found) throw notFound(specifier, mode, from);
    const path = real(found);
    const again = ask(specifier.startsWith("/") ? "absolute" : "relative", { at: path });
    if (again.answer !== "file") throw refused(specifier, again);
    return { kind: "file", path, format: formatOf(path) };
  }

  function asPackage(specifier, from, mode) {
    const conditions = conditionsFor(mode);
    const parts = specifier.split("/");
    const name = specifier.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0];
    if (!name || (specifier.startsWith("@") && parts.length < 2) || /^\.|%|\\/.test(name)) throw failure("ERR_INVALID_MODULE_SPECIFIER", `Invalid module "${specifier}"`);
    const subpath = `.${specifier.slice(name.length)}`;
    const finish = (path, mapped) => {
      if (path === null) {
        if (mapped === "no") { const asked = ask("bare", { mapped: "no" }); throw refused(specifier, asked); }
        throw notFound(specifier, mode, from);
      }
      const resolved = real(path);
      const asked = ask("bare", { at: resolved, mapped });
      if (asked.answer !== "package") throw refused(specifier, asked);
      return { kind: "file", path: resolved, format: formatOf(resolved) };
    };
    const viaExports = (packageDir, pj) => {
      const map = exportsMap(pj.exports);
      const got = mapLookup(packageDir, map, subpath, conditions, false);
      if (!got?.path) {
        const asked = ask("bare", { mapped: "no" });
        if (asked.answer === "refuse") throw Object.assign(failure("ERR_PACKAGE_PATH_NOT_EXPORTED", `Package subpath '${subpath}' is not defined by "exports" in ${packageDir}/package.json`), { line: asked.line });
        throw refused(specifier, asked);
      }
      if (!isFile(got.path)) throw notFound(specifier, mode, from);
      return finish(got.path, "yes");
    };
    // Self-reference: the importing file's own package, by its name, through its exports.
    const self = scopeOf(from);
    if (self?.json?.name === name && self.json.exports !== undefined) return viaExports(self.dir, self.json);
    for (let dir = dirOf(from); ; dir = dirOf(dir)) {
      if (!dir.endsWith("/node_modules")) {
        const packageDir = `${dir === "/" ? "" : dir}/node_modules/${name}`;
        if (isDir(packageDir)) {
          const pj = readJson(`${packageDir}/package.json`);
          if (pj && pj.exports !== undefined && pj.exports !== null) return viaExports(packageDir, pj);
          const at = subpath === "." ? packageDir : join(packageDir, subpath);
          if (mode === "import") return finish(subpath === "." ? legacyMain(packageDir, pj) : (isFile(at) ? at : null), "none");
          return finish(subpath === "." ? asDirectory(packageDir) : (asFile(at) ?? asDirectory(at)), "none");
        }
      }
      if (dir === "/") break;
    }
    throw notFound(specifier, mode, from);
  }

  function asImports(specifier, from, mode) {
    const scope = scopeOf(from);
    const got = scope?.json?.imports ? mapLookup(scope.dir, scope.json.imports, specifier, conditionsFor(mode), true) : null;
    if (!got) {
      const asked = ask("hash", { mapped: "no" });
      throw failure("ERR_PACKAGE_IMPORT_NOT_DEFINED", `Package import specifier "${specifier}" is not defined${scope ? ` in package ${scope.dir}/package.json` : ""} imported from ${from}`, { line: asked.line, answer: asked.answer });
    }
    if (got.bare) return asPackage(got.bare, from, mode);
    if (!isFile(got.path)) throw notFound(specifier, mode, from);
    const resolved = real(got.path);
    const asked = ask("hash", { at: resolved, mapped: "yes" });
    if (asked.answer !== "imports") throw refused(specifier, asked);
    return { kind: "file", path: resolved, format: formatOf(resolved) };
  }

  const api = {
    /** Reads the kernel's answer to every request once; resolveSync may be used after it settles. */
    ready: () => (table ? Promise.resolve(table) : (reading ??= decisionTable(decide).then((t) => (table = t)))),
    /** The answers as read, for a worker that resolves without the kernel at hand. */
    table: () => table,
    async resolve(specifier, options) { await api.ready(); return api.resolveSync(specifier, options); },
    resolveSync(specifier, { from, mode = "require" } = {}) {
      if (!table) throw failure("resolve.table", "the kernel's answers are not read yet: call ready() or use resolve()");
      if (typeof specifier !== "string" || specifier === "") throw failure("ERR_INVALID_ARG_VALUE", "a specifier is non-empty text");
      const importer = normalize(from ?? `${workspace}/index.js`);
      if (/^[a-z][a-z0-9+.-]*:/i.test(specifier) && !specifier.startsWith("node:") && !specifier.startsWith("file:")) {
        const asked = ask("url");
        throw failure("ERR_UNSUPPORTED_ESM_URL_SCHEME", `Only file and node URLs are supported here: ${specifier}`, { line: asked.line, answer: asked.answer });
      }
      const bareName = specifier.startsWith("node:") ? specifier.slice(5) : specifier;
      if (specifier.startsWith("node:") || (BUILTINS.includes(specifier) && !PREFIX_ONLY.has(specifier))) {
        if (specifier.startsWith("node:") && !BUILTINS.includes(bareName) && !PREFIX_ONLY.has(bareName)) throw failure(mode === "import" ? "ERR_UNKNOWN_BUILTIN_MODULE" : "MODULE_NOT_FOUND", `No such built-in module: ${specifier}`);
        const asked = ask("builtin", { builtinProvided: have.has(bareName) });
        if (asked.answer !== "builtin") throw refused(specifier, asked);
        return { kind: "builtin", name: `node:${bareName}` };
      }
      // A file URL's path as a POSIX file system reads it: repeated slashes are one ("file:///" + an absolute path,
      // as packages write for Windows, is file:////home/...; Node opens /home/... from it).
      if (specifier.startsWith("file:")) return asPath(specifier, decodeURIComponent(new URL(specifier).pathname).replace(/\/{2,}/g, "/"), mode, importer);
      if (specifier.startsWith("#")) return asImports(specifier, importer, mode);
      if (specifier.startsWith("/") || specifier.startsWith("./") || specifier.startsWith("../") || specifier === "." || specifier === "..") return asPath(specifier, normalize(specifier, dirOf(importer)), mode, importer);
      return asPackage(specifier, importer, mode);
    },
  };
  return Object.freeze(api);
}

/** Every request HK-20's resolve word takes: kind, whether a built-in is provided, whether it stays inside, whether a map names it. */
export const RESOLVE_REQUESTS = Object.freeze(["builtin", "relative", "absolute", "bare", "hash", "url"].flatMap((kind) => ["yes", "no"].flatMap((provided) => ["yes", "no"].flatMap((inside) => ["yes", "no", "none"].map((mapped) => `${kind} ${provided} ${inside} ${mapped}`)))));
/**
 * The kernel's answer to each of those requests, asked once each: a Map from request to answer. A resolution then
 * takes the kernel's own answers synchronously, as `require` must; nothing is answered that the kernel did not.
 */
export async function decisionTable(decide) {
  const answers = await Promise.all(RESOLVE_REQUESTS.map(async (line) => [line, String(await decide(line)).trim()]));
  return new Map(answers);
}
