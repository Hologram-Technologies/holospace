// Q's computer is the machine Holo Linux names (decision B8): the catalog Q wakes `debian` from is the one Holo Linux's
// own app answers `holospace.machine` with, as the app's verified code says it, not a label kept beside it.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { memoryBacking, openHolospace } from "../holospace.mjs";
import { machineOf } from "../machine-app.mjs";
import { folderOf, MACHINE_NETWORK } from "../agent-machine.mjs";

test("the release's catalog is the one Holo Linux's verified app names", async () => {
  const h = await openHolospace({ base: new URL("../", import.meta.url), fetchBytes: async (url) => new Uint8Array(await readFile(fileURLToPath(url))), backing: memoryBacking(), locks: null });
  const opened = await h.open(new Uint8Array(await readFile(new URL("../fixtures/holo-linux.holo", import.meta.url))));
  assert.equal(opened.verdict, "verified");
  const sources = JSON.parse(await readFile(new URL("../machine/sources.json", import.meta.url), "utf8"));
  assert.equal(await machineOf(opened), sources.release.catalog);
});

test("each agent's folder under /workspace is a plain name; Q works in /workspace itself", () => {
  assert.equal(folderOf(null), "");
  assert.equal(folderOf("Scout"), "scout");
  assert.equal(folderOf("../../etc"), "etc");
  assert.equal(folderOf("Data Bot 2"), "data-bot-2");
});

test("a command that reaches the network is told apart, so the exec word and taint see it", () => {
  for (const line of ["apt-get update", "pip install requests", "cd x && git clone https://example.org/r", "curl -s https://example.org"]) assert.ok(MACHINE_NETWORK.test(line), line);
  for (const line of ["uname -a", "make test", "python3 script.py", "git status"]) assert.ok(!MACHINE_NETWORK.test(line), line);
});
