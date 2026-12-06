// ES modules for the in-tab Node runtime: each module's imports are found by es-module-lexer (vendored, pinned) and
// pointed at the module the runtime kernel let them resolve to (HK-20, through resolve.mjs), and the module is run
// from memory: a blob: URL in a tab's worker, a data: URL in Node's (which does not import blob: URLs).
//
//   an ES module           its static imports and `export ... from` rewritten to their modules' URLs, its dynamic
//                          import() resolved when it runs, and import.meta its own (url, filename, dirname, resolve)
//   a CommonJS module      a module whose default export is module.exports, with module.exports' own names as named
//                          exports (Node finds those by reading the source; here they are read from the object)
//   a JSON module          its value as the default export
//   a core module          the module, its own names as named exports
//
// An import cycle among ES modules: a module's URL depends on its rewritten source, so a cycle cannot be written down
// as it stands. The module a cycle comes back to is imported, on that edge, through a shell of its own (as
// es-module-shims does): a module exporting a live binding for each of its names, which the module itself fills in
// once its values exist (its hoisted functions as its body starts, everything again as it ends). A cycle back to a
// module that re-exports with `export *` is still refused, ERR_ESM_CYCLE. Not here: require() of an ES module
// (ERR_REQUIRE_ESM).
import { init as lexerInit, parse } from "../vendor/es-module-lexer/lexer.minimal.js";
import { blake3Hex } from "../hash.mjs";

// Outside a browser (a Node worker, under test), a rewritten module is a file named by the BLAKE3 of its text: data:
// URLs would nest each module's imports inside it, without bound, and the same text is written once.
let nodeFiles = null;
const init = async () => {
  await lexerInit();
  if (nodeFiles || (typeof Blob === "function" && typeof URL.createObjectURL === "function" && typeof WorkerGlobalScope !== "undefined")) return;
  const [fs, os, path, url] = await Promise.all([import(/* @vite-ignore */ "node:fs"), import(/* @vite-ignore */ "node:os"), import(/* @vite-ignore */ "node:path"), import(/* @vite-ignore */ "node:url")]);
  const dir = path.join(os.tmpdir(), "holospace-esm");
  fs.mkdirSync(dir, { recursive: true });
  nodeFiles = (text) => { const bytes = new TextEncoder().encode(text); const file = path.join(dir, `${blake3Hex(bytes)}.mjs`); if (!fs.existsSync(file)) fs.writeFileSync(file, bytes); return url.pathToFileURL(file).href; };
};

const IDENTIFIER = /^[A-Za-z_$][\w$]*$/;
const RESERVED = new Set("break case catch class const continue debugger default delete do else enum export extends false finally for function if import in instanceof new null return super switch this throw true try typeof var void while with yield let static implements interface package private protected public await".split(" "));
const exportable = (names) => names.filter((n) => IDENTIFIER.test(n) && !RESERVED.has(n));

/**
 * The loader of one process. `resolver` is its module resolver, `core(name)` gives a core module, `requireFile(path)`
 * runs a CommonJS module and gives its exports, `readFile(path)` its text. Gives { importFile(path), importFrom(from,
 * specifier) }, each a promise of the module's namespace.
 */
export function esmLoader({ resolver, core, requireFile, readFile, keepAlive = () => () => {} }) {
  const urls = new Map(); // path or "node:name" -> URL
  const paths = new Map(); // a module's URL -> its path
  const inBrowser = typeof Blob === "function" && typeof URL.createObjectURL === "function" && typeof WorkerGlobalScope !== "undefined";
  const urlOf = (text) => (inBrowser ? URL.createObjectURL(new Blob([text], { type: "text/javascript" })) : nodeFiles ? nodeFiles(text) : `data:text/javascript;base64,${base64(text)}`);
  const failure = (code, message) => Object.assign(new Error(message), { code });

  const synthetic = (expression, value) => {
    const names = exportable(Object.keys(value ?? {}));
    return `const m = ${expression};\nexport default m;\n${names.length ? `export const { ${names.join(", ")} } = m;\n` : ""}`;
  };
  const coreUrl = (name) => {
    const key = `node:${name}`;
    if (!urls.has(key)) urls.set(key, urlOf(synthetic(`globalThis.__holospaceCore(${JSON.stringify(name)})`, core(name))));
    return urls.get(key);
  };
  const resolved = (specifier, from) => resolver.resolveSync(specifier, { from, mode: "import" });
  const target = (found, stack) => (found.kind === "builtin" ? coreUrl(found.name.replace(/^node:/, "")) : moduleUrl(found.path, found.format, stack));

  // path -> { url, names: [[exported, local]] }: the shell a cycle imports in place of a module still being written.
  const shells = new Map();
  const quote = (name) => (IDENTIFIER.test(name) ? name : JSON.stringify(name));
  function shellOf(path, stack) {
    if (shells.has(path)) return shells.get(path).url;
    const source = readFile(path);
    const [imports, exports] = parse(source, path);
    if (imports.some((i) => i.d === -1 && /^export\s*\*/.test(source.slice(i.ss, i.se)))) throw failure("ERR_ESM_CYCLE", `${path} imports itself through ${[...stack].slice([...stack].indexOf(path)).join(" -> ")}, and re-exports with export *; that cycle is not run here yet`);
    const names = exports.map((x, i) => [x.n, x.ln, `e${i}`]);
    const text = `let ${names.length ? names.map(([, , v]) => v).join(", ") : "_"};\n${names.length ? `export { ${names.map(([n, , v]) => `${v} as ${quote(n)}`).join(", ")} };\n` : ""}export function __holospaceSet(m) { ${names.map(([n, , v]) => `if (${JSON.stringify(n)} in m) ${v} = m[${JSON.stringify(n)}];`).join(" ")} }\n//# sourceURL=${path}?cycle`;
    const shell = { url: urlOf(text), names: names.filter(([, local]) => local) };
    shells.set(path, shell);
    return shell.url;
  }

  function moduleUrl(path, format, stack = new Set()) {
    if (urls.has(path)) return urls.get(path);
    if (stack.has(path)) return shellOf(path, stack);
    let text;
    if (format === "json") text = `export default ${JSON.stringify(JSON.parse(readFile(path)))};\n`;
    else if (format === "commonjs") text = synthetic(`globalThis.__holospaceRequire(${JSON.stringify(path)})`, requireFile(path));
    else {
      const source = readFile(path);
      const [imports] = parse(source, path);
      const edits = [];
      const next = new Set(stack).add(path);
      for (const i of imports) {
        if (i.d === -1) {
          edits.push([i.s, i.e, target(resolved(i.n, path), next)]);
          // An import attribute (with { type: "json" }) goes: what the specifier now names is a JavaScript module.
          if (i.a > -1) { const close = source.indexOf("}", i.a); if (close > i.e) edits.push([i.e + 1, close + 1, ""]); }
        }
        else if (i.d === -2) edits.push([i.s, i.e, `globalThis.__holospaceMeta(${JSON.stringify(path)})`]);
        else edits.push([i.ss, i.d, `globalThis.__holospaceImport.bind(null, ${JSON.stringify(path)})`]);
      }
      text = source;
      for (const [s, e, replacement] of edits.sort((a, b) => b[0] - a[0])) text = text.slice(0, s) + replacement + text.slice(e);
      // A module a cycle came back to fills in its shell: as its body starts (hoisted functions are there; a binding
      // not yet initialised is left), and again as it ends.
      const shell = shells.get(path);
      if (shell) {
        const sync = `function __holospaceSync() { const m = {}; ${shell.names.map(([n, local]) => `try { m[${JSON.stringify(n)}] = ${local}; } catch {}`).join(" ")} __holospaceSet(m); }`;
        const at = text.startsWith("#!") ? text.indexOf("\n") + 1 : 0;
        text = `${text.slice(0, at)}import { __holospaceSet } from ${JSON.stringify(shell.url)}; __holospaceSync();\n${text.slice(at)}\n;__holospaceSync();\n${sync}`;
      }
      text += `\n//# sourceURL=${path}`;
    }
    const url = urlOf(text);
    urls.set(path, url);
    paths.set(url, path);
    return url;
  }

  const meta = new Map();
  // The file a module's URL was made from: a browser names a module run from a blob: URL by that URL in its stack, not
  // by the sourceURL it carries, so code that asks which module called it (the runtime's Function, for an import() a
  // package builds with new Function) reads the path here.
  globalThis.__holospacePathOf = (url) => paths.get(url) ?? null;
  globalThis.__holospaceCore = core;
  globalThis.__holospaceRequire = requireFile;
  globalThis.__holospaceMeta = (path) => {
    if (!meta.has(path)) {
      const dirname = path.slice(0, path.lastIndexOf("/")) || "/";
      meta.set(path, { url: `file://${encodeURI(path)}`, filename: path, dirname, resolve: (specifier) => { const found = resolved(specifier, path); return found.kind === "builtin" ? found.name : `file://${encodeURI(found.path)}`; } });
    }
    return meta.get(path);
  };
  // A module being loaded keeps the process alive until it is (or fails), as it does in Node, where its files are read
  // by handles of the loop: a program that starts an import() and returns still runs what it imports.
  const importFrom = async (from, specifier) => {
    const release = keepAlive();
    try {
      await init();
      const found = resolved(String(specifier), from);
      return await import(/* @vite-ignore */ target(found, new Set()));
    } finally { release(); }
  };
  globalThis.__holospaceImport = importFrom;
  return Object.freeze({
    async importFile(path) { await init(); return import(/* @vite-ignore */ moduleUrl(path, "module")); },
    importFrom,
  });
}

/**
 * A CommonJS module's dynamic import() calls pointed at the loader, so `import("./x.mjs")` in a .js file resolves from
 * that file, as in Node. The lexer must be ready (`await init()`); a source it cannot read is left as it is.
 */
export function rewriteDynamicImports(source, path) {
  if (!/\bimport\s*\(/.test(source)) return source;
  let imports;
  try { [imports] = parse(source, path); } catch { return source; }
  let text = source;
  for (const i of [...imports].filter((x) => x.d > -1).sort((a, b) => b.ss - a.ss)) text = text.slice(0, i.ss) + `globalThis.__holospaceImport.bind(null, ${JSON.stringify(path)})` + text.slice(i.d);
  return text;
}
export { init as lexerReady };

function base64(text) {
  const bytes = new TextEncoder().encode(text);
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
