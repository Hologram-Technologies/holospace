// Hologram's own interface, projected from its LexLean model (docs/AGENTS-INSIDE.md section 8; the helpers' roles,
// docs/Q-HARNESS.md): every surface module
// of ui/app/src (a module whose definition is `surface`) is read (surface.mjs readSurface: the writer's form, or
// refused) and written into ui-surfaces.mjs as its elements, so every page and bundle of the shell draws Hologram's
// screens from the model, as plain JavaScript data. ui-surfaces.mjs is derived: never edit it; change the model
// (by hand, or Q by surface.patch) and run this again.
//
//   node ui-sync.mjs           write ui-surfaces.mjs
//   node ui-sync.mjs --check   exit 1 when ui-surfaces.mjs is not the projection of the model as it is
import { readFile, readdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { isSurface, readSurface } from "./surface.mjs";
import { isRoles, readRoles } from "./helper-roles.mjs";
import { isDesk, readDesk } from "./desk-words.mjs";

const model = new URL("../ui/app/src/", import.meta.url);
const out = new URL("./ui-surfaces.mjs", import.meta.url);

/** The projection's text, from the model's surface modules, in the order of their names. */
export async function projection() {
  const surfaces = [];
  let roles = [];
  let desk = [];
  for (const name of (await readdir(model)).filter((n) => n.endsWith(".lex.tex")).sort()) {
    const text = await readFile(new URL(name, model), "utf8");
    // The roles Q may start helpers in (HelperRoles.lex.tex), read in the writer's form only.
    if (isRoles(text)) { roles = readRoles(text); continue; }
    // The words of Q's desk (AgentDesk.lex.tex), read the same way.
    if (isDesk(text)) { desk = readDesk(text); continue; }
    if (!isSurface(text)) continue;
    const { module, elements } = readSurface(text);
    if (`${module}.lex.tex` !== name) throw new Error(`${name} declares ${module}`);
    surfaces.push([module, elements]);
  }
  const body = surfaces.map(([module, elements]) => `  ${module}: Object.freeze([\n${elements.map((e) => `    Object.freeze(${JSON.stringify(e)}),`).join("\n")}\n  ]),`).join("\n");
  return `// Derived from ui/app/src (Hologram's interface model, LexLean) by ui-sync.mjs. Never edit this file: change the
// model and run \`node ui-sync.mjs\` again. test/ui-surfaces.test.mjs holds it equal to the model.
export const SURFACES = Object.freeze({
${body}
});
export const ROLES = Object.freeze([
${roles.map((r) => `  Object.freeze(${JSON.stringify(r)}),`).join("\n")}
]);
export const DESK = Object.freeze({
${desk.map((w) => `  ${JSON.stringify(w.key)}: ${JSON.stringify(w.text)},`).join("\n")}
});
`;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const want = await projection();
  if (process.argv.includes("--check")) {
    const have = await readFile(out, "utf8").catch(() => "");
    if (have !== want) { console.error("ui-surfaces.mjs is not the projection of ui/app/src: run node ui-sync.mjs"); process.exit(1); }
    console.log("ui-surfaces.mjs is the projection of ui/app/src");
  } else {
    await writeFile(out, want);
    console.log(`ui-surfaces.mjs written from ui/app/src`);
  }
}
