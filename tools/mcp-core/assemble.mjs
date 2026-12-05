// Puts Hologram's provider (mcp/src/*.lex.tex) into a copy of UOR-Foundation/mcp's core, for LexLean to check and
// export (mcp/README.md, "Build"). The core's own modules are not touched: the provider's two modules are added beside
// them, the project's entrypoints keep LexLean's order, and two limits are raised, because Hologram's root brings the
// core's whole program and the catalogue into one certificate. Usage: node tools/mcp-core/assemble.mjs <core folder>
import { copyFile, readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const core = process.argv[2];
if (!core) { process.stderr.write("usage: assemble.mjs <core folder>\n"); process.exit(64); }
const here = fileURLToPath(new URL("../../mcp/src/", import.meta.url));
const modules = (await readdir(here)).filter((n) => n.endsWith(".lex.tex")).sort();
for (const name of modules) await copyFile(join(here, name), join(core, "src", name));
const path = join(core, "lexlean.toml");
let toml = await readFile(path, "utf8");
const m = /entrypoints = \[(.*?)\]/s.exec(toml);
const entries = [...new Set([...m[1].split(",").map((s) => s.trim()).filter(Boolean), ...modules.map((n) => `"src/${n}"`)])].sort();
toml = toml.slice(0, m.index) + `entrypoints = [${entries.join(", ")}]` + toml.slice(m.index + m[0].length);
const limit = (key, value) => { const re = new RegExp(`^${key} = \\d+$`, "m"); if (!re.test(toml)) throw new Error(`lexlean.toml has no ${key}`); toml = toml.replace(re, `${key} = ${value}`); };
limit("max_total_source_bytes", 536870912);
limit("child_timeout_ms", 3600000);
limit("max_child_output_bytes", 67108864);
await writeFile(path, toml);
process.stdout.write(`assembled ${modules.join(", ")} into ${core}\n`);
