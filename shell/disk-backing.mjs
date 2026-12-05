// The store on a disk, for Hologram run outside a browser (mcp-bridge/hologram-agent.mjs): the same five calls as the
// browser's backings (backing.mjs), over a folder. The store above it names every object by its BLAKE3 label and checks
// it when read, so this keeps bytes and nothing else. A key is a path inside the folder: one that would leave it (an
// absolute path, a `..`, a backslash, a drive) is refused. A write goes to a temporary file renamed over its target, so
// a file is whole or absent.
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";

const refuse = (code, message) => { throw Object.assign(new Error(message), { code }); };
// No colon: on Windows `a:b` names a stream of the file `a`, and `C:` a drive.
const SAFE = /^(?!\/)(?!.*(?:^|\/)\.\.?(?:\/|$))[A-Za-z0-9._+@=/-]+$/;

/** A backing over `root`, a folder made on first write. */
export function diskBacking(root) {
  const at = (path) => {
    if (typeof path !== "string" || !SAFE.test(path) || path.includes("//")) refuse("store.path", `${JSON.stringify(path)} is not a key of the store`);
    return join(root, ...path.split("/"));
  };
  let made = 0;
  return {
    kind: "disk", durable: true,
    get: async (path) => { try { return new Uint8Array(await readFile(at(path))); } catch (e) { if (e.code === "ENOENT" || e.code === "EISDIR") return null; throw e; } },
    has: async (path) => { try { return (await stat(at(path))).isFile(); } catch { return false; } },
    put: async (path, bytes) => {
      const file = at(path);
      await mkdir(join(file, ".."), { recursive: true });
      const temporary = `${file}.${process.pid}.${made++}.part`;
      await writeFile(temporary, bytes);
      await rename(temporary, file);
    },
    delete: async (path) => { await rm(at(path), { force: true }); },
    keys: async (prefix = "") => {
      const out = [];
      const visit = async (dir) => {
        let entries; try { entries = await readdir(dir, { withFileTypes: true }); } catch { return; }
        for (const e of entries) {
          const full = join(dir, e.name);
          if (e.isDirectory()) await visit(full);
          else if (!e.name.endsWith(".part")) out.push(relative(root, full).split(sep).join("/"));
        }
      };
      await visit(root);
      return out.filter((path) => path.startsWith(prefix)).sort();
    },
  };
}
