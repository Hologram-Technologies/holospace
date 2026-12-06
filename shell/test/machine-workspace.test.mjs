// A machine's /workspace kept as the holospace's workspace (machine-workspace.mjs): three-way, file by file.
import assert from "node:assert/strict";
import test from "node:test";
import { linkWorkspace } from "../machine-workspace.mjs";

const enc = new TextEncoder();
const dec = new TextDecoder();

/** A folder of files by path, listed as a provider lists one ({ name, dir, size } in name order). */
function folder(files = {}) {
  const held = new Map(Object.entries(files).map(([p, t]) => [p, enc.encode(t)]));
  const list = (path) => {
    const prefix = path ? `${path}/` : "";
    const names = new Map();
    for (const [p, b] of held) {
      if (!p.startsWith(prefix)) continue;
      const rest = p.slice(prefix.length);
      const [name, ...more] = rest.split("/");
      names.set(name, more.length ? { name, dir: true, size: 0 } : { name, dir: false, size: b.length });
    }
    if (path && names.size === 0) return null;
    return [...names.values()].sort((a, b) => a.name.localeCompare(b.name));
  };
  const text = () => Object.fromEntries([...held].map(([p, b]) => [p, dec.decode(b)]).sort());
  return { held, list, text };
}

function sides(guestFiles, hostFiles) {
  const g = folder(guestFiles);
  const h = folder(hostFiles);
  const guest = { list: async (p) => g.list(p), read: async (p) => g.held.get(p), write: async (p, b) => { g.held.set(p, new Uint8Array(b)); }, remove: async (p) => g.held.delete(p) };
  const absent = () => Object.assign(new Error("absent"), { code: "fs.absent" });
  const host = {
    readDirectory: async (p) => { const l = h.list(p); if (l === null) throw absent(); return l; },
    readFile: async (p) => { if (!h.held.has(p)) throw absent(); return h.held.get(p); },
    writeFiles: async (files) => { for (const [p, b] of files) h.held.set(p, new Uint8Array(b)); },
    delete: async (p) => { if (!h.held.delete(p)) throw absent(); },
  };
  return { g, h, guest, host };
}

test("a machine's /workspace and the holospace's workspace become one folder, and each side's changes reach the other", async () => {
  const { g, h, guest, host } = sides({ "made-in-linux.txt": "hello" }, { "src/App.lex.tex": "model", "README.md": "read me" });
  const link = linkWorkspace({ guest, host, every: 1e9 });
  await link.pass();
  const both = { "README.md": "read me", "made-in-linux.txt": "hello", "src/App.lex.tex": "model" };
  assert.deepEqual(g.text(), both, "the holospace's files are in /workspace");
  assert.deepEqual(h.text(), both, "what Linux made is kept in the holospace");

  // Linux edits one file and deletes another; the IDE edits a third.
  g.held.set("made-in-linux.txt", enc.encode("hello again"));
  g.held.delete("README.md");
  h.held.set("src/App.lex.tex", enc.encode("model, edited in the IDE"));
  await link.pass();
  const after = { "made-in-linux.txt": "hello again", "src/App.lex.tex": "model, edited in the IDE" };
  assert.deepEqual(g.text(), after);
  assert.deepEqual(h.text(), after);

  // The same file changed on both sides between passes: the guest's is kept, on both.
  g.held.set("src/App.lex.tex", enc.encode("from linux"));
  h.held.set("src/App.lex.tex", enc.encode("from the IDE"));
  await link.pass();
  assert.equal(dec.decode(h.held.get("src/App.lex.tex")), "from linux");
  assert.equal(dec.decode(g.held.get("src/App.lex.tex")), "from linux");
  link.stop();
  assert.equal(link.status().files, 2);
});

test("a file past the limit is left where it is, and said so", async () => {
  const { g, h, guest, host } = sides({ "big.bin": "x".repeat(64) }, {});
  const link = linkWorkspace({ guest, host, every: 1e9, fileLimit: 16 });
  await link.pass();
  link.stop();
  assert.equal(h.held.has("big.bin"), false);
  assert.deepEqual(link.status().skipped, ["big.bin"]);
  assert.equal(g.held.has("big.bin"), true);
});

test("a file the machine writes into a Prism project stays in the machine, refused by the word, and the task channel never syncs", async () => {
  const { g, h, guest, host } = sides({ "notes.txt": "mine", "app/model/ids.toml": "from linux", ".hs-tasks/t1.out": "q's output" }, { "app/prism.toml": "[application]" });
  const asked = [];
  // The page asks the source word (principal machine) for a path inside a project; here its answer is given as the word gives it.
  const admit = async (path) => { asked.push(path); return path.startsWith("app/") ? "outside" : true; };
  const link = linkWorkspace({ guest, host, admit, every: 1e9 });
  await link.pass();
  link.stop();
  assert.equal(h.text()["notes.txt"], "mine", "outside a project, the machine's folder is copied out");
  assert.equal(h.text()["app/model/ids.toml"], undefined, "inside a project, nothing the machine wrote lands");
  assert.equal(h.text()[".hs-tasks/t1.out"], undefined, "Q's task channel is the machine's own");
  assert.deepEqual(link.status().outside, [{ path: "app/model/ids.toml", said: "outside" }]);
  assert.ok(!asked.includes(".hs-tasks/t1.out"));
  assert.equal(dec.decode(g.held.get("app/prism.toml")), "[application]", "the project's own files still reach the machine");
});

test("between full passes a guest file of the same size is not read again, and an edit on either side still crosses", async () => {
  const files = Object.fromEntries(Array.from({ length: 50 }, (_, i) => [`f${i}.txt`, `file ${i}`]));
  const { g, h, guest, host } = sides(files, {});
  let reads = 0;
  const counted = { ...guest, read: async (p) => { reads++; return guest.read(p); } };
  const link = linkWorkspace({ guest: counted, host, every: 2000 });
  link.stop();
  await link.pass(); // the first pass is a full one: all 50 read and copied out
  assert.equal(reads, 50);
  reads = 0;
  await link.pass(); // nothing changed: no guest file is read
  assert.equal(reads, 0);
  g.held.set("f1.txt", new TextEncoder().encode("grown in the guest"));
  h.held.set("f2.txt", new TextEncoder().encode("edited host"));
  await link.pass();
  assert.equal(reads, 1, "only the file whose size changed");
  assert.equal(h.text()["f1.txt"], "grown in the guest");
  assert.equal(dec.decode(g.held.get("f2.txt")), "edited host", "a host edit crosses without reading the guest's copy");
});
