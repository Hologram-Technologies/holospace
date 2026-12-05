// Renders what Hologram's MCP provider lists (mcp/src/HologramCatalogue.lex.tex) from its one source: the tool table
// (shell/agent-tools.mjs, plus Q's agent.run and hologram-agent's promote, space and account), the welcome (shell/mcp-serve.mjs WELCOME) and the Prism
// skill of the pinned release (its prompt names). The UOR MCP core lists tools, resources and prompts from LexLean data
// (its Provider's listTools returns a list; it cannot ask the host), so the table is written here as LexLean, and
// shell/test/mcp-core.test.mjs holds the rendered module to the table: one source, as tools/kernel-words renders the
// kernel words from their specs. This decides nothing; LexLean checks the module and the core serves it.
//
//   node tools/mcp-core/render.mjs [--prompts <file.json>] [--check]
//
// --prompts names a JSON list of { name, description } (the pinned skill's prompts, written by the runtime); without
// it the prompts are read from mcp/prompts.json. --check exits 1 when the module on disk differs.
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const ROOT = new URL("../../", import.meta.url);
const OUT = new URL("mcp/src/HologramCatalogue.lex.tex", ROOT);

/** A LexLean string literal. LexLean's strings hold what a JSON string holds; a quote or backslash is refused here. */
export function str(text) {
  const s = String(text);
  if (/["\\%\u0000-\u001f]/.test(s)) throw Object.assign(new Error(`a string LexLean cannot hold as a literal: ${JSON.stringify(s.slice(0, 60))}`), { code: "render.string" });
  return `"${s}"`;
}
const members = (entries) => entries.reduceRight((rest, [k, v]) => `(cons (${str(k)}, ${json(v)}) ${rest})`, "(nil (String * Json::Json))");
/** A JSON value as the core's Json::Json. */
export function json(v) {
  if (v === null) return "(ctor Json::Json.null)";
  if (typeof v === "string") return `(ctor Json::Json.text ${str(v)})`;
  if (typeof v === "boolean") return `(ctor Json::Json.bool ${v})`;
  if (typeof v === "number") { if (!Number.isSafeInteger(v) || v < 0) throw Object.assign(new Error(`a number the catalogue cannot hold: ${v}`), { code: "render.number" }); return `(ResultJson::natJson ${v})`; }
  if (Array.isArray(v)) return `(ctor Json::Json.array ${v.reduceRight((rest, x) => `(cons ${json(x)} ${rest})`, "(nil Json::Json)")})`;
  return `(ctor Json::Json.object ${members(Object.entries(v))})`;
}
const object = (v) => `(record Json::JsonObject {members := ${members(Object.entries(v))}})`;
const list = (items, type) => items.reduceRight((rest, x) => `(cons ${x} ${rest})`, `(nil ${type})`);
const def = (name, result, body, axioms = null) => `definition{\n  name: ${name},\n  parameters: [],\n  result: ${result},\n  body: ${body},\n${axioms ? `  axioms: [${axioms}],\n` : ""}  executable: true\n}\n`;

/**
 * The text of a tool's description in the catalogue: the table's own, with each character LexLean's literals cannot
 * hold written as JSON would escape it. The host's table keeps the original; the client reads the description only.
 */
export const plain = (text) => String(text).replace(/\\/g, "/").replace(/"/g, "'").replace(/%/g, " percent");

/** The module's text from the tools ({ name, description, inputSchema }), the welcome and the prompts. */
export function render({ tools, welcome, prompts }) {
  const toolItems = tools.map((t) => `(Fixture::plainTool ${str(t.name)} ${str(plain(t.description))} ${object(JSON.parse(JSON.stringify(t.inputSchema).replace(/\\\\/g, "/").replace(/\\"/g, "'")))})`);
  const promptItems = prompts.map((p) => `(record Content::Prompt {name := ${str(p.name)}, title := (ctor Option.none [String]), icons := (ctor Option.none [(List Common::Icon)]), description := (ctor Option.some [String] ${str(plain(p.description))}), arguments := (ctor Option.none [(List Content::PromptArgument)]), meta := (ctor Option.none [Json::JsonObject])})`);
  const lines = welcome.text.split("\n").map((l) => str(plain(l)));
  return [
    "\\begin{lexlean}{HologramCatalogue}",
    "\\useglossary{lexlean.std.bool@1.2.0}",
    "\\useglossary{lexlean.std.nat@1.2.0}",
    "\\useglossary{mcp.core@1.0.0}",
    "\\importmodule{Common}",
    "\\importmodule{Content}",
    "\\importmodule{Fixture}",
    "\\importmodule{Json}",
    "\\importmodule{ResultJson}",
    // A title is words of the project's closed lexicon (LLL1004), so it is one of the core's own.
    "\\title{MCP stress catalog}",
    "\\begin{semanticmodule}",
    def("hologramTools", "(List Content::Tool)", list(toolItems, "Content::Tool")),
    def("hologramPrompts", "(List Content::Prompt)", list(promptItems, "Content::Prompt")),
    def("welcomeUri", "String", str(welcome.uri)),
    def("welcomeName", "String", str(welcome.name)),
    def("welcomeDescription", "String", str(plain(welcome.description))),
    def("welcomeMime", "String", str(welcome.mimeType)),
    // A line break is not a literal LexLean writes, so the lines are joined by the one byte 0x0a, read as text.
    def("welcomeText", "String", `(match (prim utf8_decode 0x0a : (Option String)) | Option.some newline => (prim join ${list(lines, "String")} newline : String) | Option.none => "")`, "Classical.choice, Quot.sound, propext"),
    "\\end{semanticmodule}",
    "\\end{lexlean}",
    "",
  ].join("\n");
}

async function main() {
  const argv = process.argv.slice(2);
  const at = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : null; };
  const { mcpToolList } = await import(new URL("shell/agent-tools.mjs", ROOT));
  const { WELCOME } = await import(new URL("shell/mcp-serve.mjs", ROOT));
  const { PROMOTE, SPACE, ACCOUNT } = await import(new URL("shell/mcp-bridge/hologram-agent.mjs", ROOT));
  const { RUN } = await import(new URL("shell/agent-headless.mjs", ROOT));
  const prompts = JSON.parse(await readFile(at("--prompts") ?? fileURLToPath(new URL("mcp/prompts.json", ROOT)), "utf8"));
  const text = render({ tools: [...mcpToolList(), RUN, PROMOTE, SPACE, ACCOUNT], welcome: WELCOME, prompts });
  if (argv.includes("--check")) {
    const disk = await readFile(OUT, "utf8").catch(() => null);
    if (disk !== text) { process.stderr.write("mcp/src/HologramCatalogue.lex.tex differs from the table: run node tools/mcp-core/render.mjs\n"); process.exit(1); }
    return;
  }
  await writeFile(OUT, text);
  process.stdout.write(`wrote ${fileURLToPath(OUT)}\n`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
