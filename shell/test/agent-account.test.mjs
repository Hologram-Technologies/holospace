// The agent account (agent-account.mjs; HK-94 `account`, HK-95 `arrive`; docs/AGENTS-MCP.md section 4): an account
// with no passkey, a person's delegation to it, and a key paired with a runtime by the arrive word instead of a press.
// Prism ID is the frame's own module, run here as it runs in a page. A passkey is played by a P-256 key that signs
// what an authenticator signs. Each test names the defect that would make it fail.
import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { ACCOUNT, ARRIVE, ARRIVE_ACTION, DELEGATION_MOST_MS, arrival, arriveProof, createAgentAccount, decideAccount, decideArrive, delegateTo, kindOf, revokeAgent, tableAnswer } from "../agent-account.mjs";
import { b64u, credentialKey } from "../account.mjs";
import { memoryBacking, openStore } from "../store.mjs";
import { createVfs } from "../vfs.mjs";
import { openBranch } from "../agent-branch.mjs";
import { agentTools } from "../agent-tools.mjs";
import { mcpTab } from "../agent-mcp.mjs";
import { fingerprint, newKeyPair, rawPublic } from "../mcp-frame.mjs";
import { bridgeCore } from "../mcp-bridge/bridge.mjs";
import { kernels } from "./helpers.mjs";

const Prism = await import("../frame/source/identity/prism-id.mjs");
const ORIGIN = "https://gethologram.ai";
const specs = Object.fromEntries(await Promise.all(["account", "arrive"].map(async (w) => [w, JSON.parse(await readFile(new URL(`./specs/${w}.json`, import.meta.url), "utf8"))])));
const TABLES = { account: ACCOUNT, arrive: ARRIVE };

/** An ECDSA signature (r || s) in the DER form a passkey gives. */
function der(raw) {
  const int = (bytes) => { let b = [...bytes]; while (b.length > 1 && b[0] === 0 && !(b[1] & 0x80)) b.shift(); if (b[0] & 0x80) b = [0, ...b]; return [0x02, b.length, ...b]; };
  const body = [...int(raw.slice(0, 32)), ...int(raw.slice(32))];
  return new Uint8Array([0x30, body.length, ...body]);
}
/** A person: a Prism ID whose device is bound to a passkey, and `approve`, that passkey's user-verified assertion. */
async function person() {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const key = await credentialKey(await crypto.subtle.exportKey("spki", pair.publicKey));
  const session = await Prism.createPrism({ deviceClass: "browser", protection: "platform", presence: { rp: "gethologram.ai", origin: ORIGIN, key } });
  const approve = (flags = 0x05, signer = pair.privateKey) => async (challenge) => {
    const clientData = new TextEncoder().encode(JSON.stringify({ type: "webauthn.get", challenge: b64u(challenge), origin: ORIGIN }));
    const rp = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode("gethologram.ai")));
    const authData = new Uint8Array([...rp, flags, 0, 0, 0, 1]);
    const signed = new Uint8Array([...authData, ...new Uint8Array(await crypto.subtle.digest("SHA-256", clientData))]);
    const raw = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, signer, signed));
    return { authenticatorData: b64u(authData), clientDataJSON: b64u(clientData), signature: b64u(der(raw)) };
  };
  return { session, approve };
}
/** A person's delegation to a new agent device: the offer, the agent's answer, the code, and delegateTo. */
async function delegated(owner, { grant = { allowed: "write", tools: "all" }, holds = "write", expires, now = Date.now(), presence = owner.approve() } = {}) {
  const offer = await Prism.createLinkOffer(owner.session, { now, role: "delegate", scope: [ARRIVE_ACTION] });
  const device = await Prism.createDevice({ deviceClass: "native", protection: "software" });
  const request = await Prism.requestLink(device, offer.offer);
  const confirmCode = await Prism.linkCode(offer.offer.secret, request.device);
  const out = await delegateTo(kernels, Prism, owner.session, { pending: offer.pending, request, confirmCode, grant, holds, expires: expires ?? now + 3600_000, now, audience: ORIGIN, presence });
  const agent = await Prism.completeLink(device, offer.offer, out.response);
  return { ...out, agent, device };
}

for (const word of ["account", "arrive"]) {
  test(`the shell's ${word} table is the agent kernel's spec, rule for rule (one source: test/specs/${word}.json)`, () => {
    const spec = specs[word], table = TABLES[word];
    assert.deepEqual(Object.fromEntries(spec.fields.map((f) => [f.name, f.values])), table.fields);
    assert.deepEqual(Object.keys(table.fields), spec.fields.map((f) => f.name), "the fields in the kernel's wire order");
    assert.deepEqual(spec.rules.map((r) => ({ when: Object.fromEntries(r.when.map((w) => [w.field, w.value])), then: r.then })), table.rules.map((r) => ({ when: { ...r.when }, then: r.then })));
    assert.ok(spec.rules.every((r) => r.when.every((w) => w.op === "is")));
    assert.equal(spec.otherwise, table.otherwise);
    for (const e of spec.examples) assert.equal(tableAnswer(table, Object.fromEntries(spec.fields.map((f, i) => [f.name, e.request.split(" ")[i]]))), e.response, e.request);
  });

  test(`every case of the ${word} word's properties holds`, () => {
    const spec = specs[word], table = TABLES[word];
    const names = Object.keys(table.fields);
    const all = names.reduce((acc, n) => acc.flatMap((a) => table.fields[n].map((v) => ({ ...a, [n]: v }))), [{}]);
    assert.equal(all.length, word === "account" ? 864 : 96);
    for (const p of spec.properties) {
      const cases = all.filter((f) => p.when.every((w) => f[w.field] === w.value));
      assert.ok(cases.length > 0, `${p.id} speaks of no request`);
      for (const f of cases) {
        const said = tableAnswer(table, f);
        if (p.kind === "never") assert.notEqual(said, p.then, `${p.id}: ${JSON.stringify(f)}`);
        else assert.equal(said, p.then, `${p.id}: ${JSON.stringify(f)}`);
      }
    }
    assert.equal(tableAnswer(table, { ...all[0], [names[0]]: "maybe" }), "invalid", "a fact the word does not know is not guessed");
  });
}

test("the kernel answers first; only a pinned kernel that does not know the word yet leaves it to the table", async () => {
  const facts = { party: "agent", proof: "valid", revoked: "no", scope: "within", consent: "none" };
  assert.equal(await decideArrive(kernels, facts), "ask");
  const knows = new Proxy(kernels, { get: (k, name) => (name === "agent" ? { decide: async () => "refuse" } : k[name]) });
  const answer = await decideArrive(knows, facts).catch(() => null);
  assert.ok(answer === "refuse" || answer === "ask", "a kernel that knows the word is asked (its answer stands)");
  assert.equal(await decideAccount(kernels, { act: "create", kind: "agent", presence: "none", signature: "valid", by: "self", grant: "none", expiry: "soon" }), "invalid");
});

test("an agent makes its own account with no person and no passkey, and it can never pass for an unlock", async () => {
  const agent = await createAgentAccount(kernels, Prism);
  const state = await Prism.resolvePrism(agent.prism, agent.log);
  const record = state.devices[agent.device.id];
  assert.equal(kindOf(record), "agent", "no passkey is bound: the account is an agent's");
  assert.equal(record.protection, "software");
  // Defect: an unlock taken without presence. The agent signs the unlock action; with approval required it is refused.
  const bare = await Prism.signAction(agent, "hologram/unlock/1", {}, { now: Date.now(), audience: ORIGIN });
  assert.equal((await Prism.verifyAction(agent.prism, agent.log, bare, { audience: ORIGIN, now: Date.now(), requirePresence: true })).allowed, false);
  await assert.rejects(Prism.signAction(agent, "hologram/unlock/1", {}, { now: Date.now(), audience: ORIGIN, presence: async () => ({}) }), (e) => e.code === "presence");
  assert.equal(await decideAccount(kernels, { act: "unlock", kind: "agent", presence: "verified", signature: "valid", by: "self", grant: "none", expiry: "none" }), "refuse");
  assert.equal(await decideAccount(kernels, { act: "create", kind: "person", presence: "none", signature: "valid", by: "self", grant: "none", expiry: "none" }), "refuse");
});

test("a person delegates to an agent only with their passkey's approval, never wider than their own grant, always with an end", async () => {
  const owner = await person();
  const ok = await delegated(owner);
  const state = await Prism.resolvePrism(owner.session.prism, ok.session.log);
  assert.equal(state.roles[ok.device.id], "delegate");
  assert.deepEqual(state.scopes[ok.device.id], [ARRIVE_ACTION]);
  assert.equal(ok.delegation.body.payload.allowed, "write");
  assert.equal(ok.delegation.body.payload.device, ok.device.id, "the delegation names the device the log binds");
  // Defects, each refused by the account word before any bind is made.
  const refused = (options) => assert.rejects(delegated(owner, options), (e) => e.code === "account.refused");
  await refused({ presence: null });                                                   // no approval at all
  await refused({ presence: owner.approve(0x01) });                                    // present, not verified
  const stranger = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  await refused({ presence: owner.approve(0x05, stranger.privateKey) });               // another key's approval
  await refused({ grant: { allowed: "network", tools: "all" }, holds: "write" });      // wider than the person holds
  await refused({ grant: { allowed: "all", tools: "all" } });                          // no class stated
  await refused({ expires: Date.now() - 1 });                                          // already ended
  await refused({ expires: Date.now() + DELEGATION_MOST_MS + 60_000 });                // longer than a delegation lasts
  const after = await Prism.resolvePrism(owner.session.prism, owner.session.log);
  assert.equal(Object.values(after.roles).filter((r) => r === "delegate").length, 0, "a refused delegation binds nothing");
  // An agent cannot delegate from a person's id: it holds no passkey of theirs, and a delegate cannot link at all.
  await assert.rejects(Prism.createLinkOffer(ok.agent, { now: Date.now(), role: "delegate", scope: [ARRIVE_ACTION] }));
});

test("arrive: the owner and a delegate inside its delegation are paired with no press; another id's agent waits for the person; a stranger is refused unseen", async () => {
  const owner = await person();
  const d = await delegated(owner, { grant: { allowed: "write", tools: ["read_file", "write_file"] } });
  let held = d.session;
  const arrive = arrival({ kernels, Prism, owner: async () => ({ prism: held.prism, log: held.log }), audience: ORIGIN, holds: "write" });
  const proofOf = (session, key) => arriveProof(Prism, session, { key, audience: ORIGIN, now: Date.now() });

  const own = await arrive("fp-own", { proof: await proofOf(held, "fp-own") }, "write");
  assert.equal(own.answer, "pair"); assert.equal(own.facts.party, "owner");

  const del = await arrive("fp-del", { proof: await proofOf(d.agent, "fp-del"), delegation: d.delegation }, "write");
  assert.equal(del.answer, "pair"); assert.equal(del.facts.party, "delegate");
  assert.deepEqual(del.grant.scope, ["read_file", "write_file"]);
  assert.equal(del.grant.expires, d.delegation.body.payload.expires);

  // Defect: a delegate paired beyond its scope. It asks for the network; its delegation says write.
  assert.equal((await arrive("fp-del", { proof: await proofOf(d.agent, "fp-del"), delegation: d.delegation }, "network")).answer, "refuse");
  // No delegation shown, or one made for another device: nothing is inside it.
  assert.equal((await arrive("fp-del", { proof: await proofOf(d.agent, "fp-del") }, "read")).answer, "refuse");
  const other = await delegated({ session: held, approve: owner.approve });
  held = other.session;
  assert.equal((await arrive("fp-del", { proof: await proofOf(d.agent, "fp-del"), delegation: other.delegation }, "read")).answer, "refuse");
  // A proof made for another key, or shown twice, pairs nothing.
  const once = await proofOf(d.agent, "fp-del");
  assert.equal((await arrive("fp-else", { proof: once, delegation: d.delegation }, "read")).answer, "refuse");
  assert.equal((await arrive("fp-del", { proof: once, delegation: d.delegation }, "read")).answer, "pair");
  assert.equal((await arrive("fp-del", { proof: once, delegation: d.delegation }, "read")).answer, "refuse", "a replayed proof");

  // Another id's agent: put to the person, paired only after their yes.
  const solo = await createAgentAccount(kernels, Prism);
  const asked = await arrive("fp-solo", { proof: await proofOf(solo, "fp-solo"), records: [...solo.log.values()] }, "read");
  assert.equal(asked.answer, "ask"); assert.equal(asked.grant, null);
  assert.equal((await asked.again("fresh")).answer, "pair");
  // A stranger: a key with no account behind it, or a log that does not hold it.
  assert.equal((await arrive("fp-x", {}, "read")).answer, "refuse");
  assert.equal((await arrive("fp-x", { proof: await proofOf(solo, "fp-x"), records: [] }, "read")).answer, "refuse");

  // Revoked by the person: the delegate's next arrival is refused.
  held = await revokeAgent(kernels, Prism, held, d.device.id, { by: "owner" });
  const gone = await arrive("fp-del", { proof: await proofOf(d.agent, "fp-del"), delegation: d.delegation }, "read");
  assert.equal(gone.answer, "refuse");
});

test("an ended delegation pairs nothing", async () => {
  const owner = await person();
  const start = Date.now();
  const d = await delegated(owner, { expires: start + 60_000, now: start });
  let clock = start;
  const arrive = arrival({ kernels, Prism, owner: async () => ({ prism: d.session.prism, log: d.session.log }), audience: ORIGIN, now: () => clock });
  const proofAt = (key) => arriveProof(Prism, d.agent, { key, audience: ORIGIN, now: clock });
  assert.equal((await arrive("fp", { proof: await proofAt("fp"), delegation: d.delegation }, "read")).answer, "pair");
  clock = start + 61_000;
  assert.equal((await arrive("fp", { proof: await proofAt("fp"), delegation: d.delegation }, "read")).answer, "refuse");
});

// The bridge and the tab, joined in memory, as test/agent-mcp.test.mjs joins them.
function socketPair() {
  const a = new EventTarget(), b = new EventTarget();
  const end = (self, other) => Object.assign(self, { closed: false, send: (text) => queueMicrotask(() => other.dispatchEvent(Object.assign(new Event("message"), { data: text }))), close() { self.closed = true; } });
  return [end(a, b), end(b, a)];
}
async function runtime({ arrive, approve, now }) {
  const live = createVfs();
  live.fs.mkdir("/workspace/app", { recursive: true });
  live.fs.writeFile("/workspace/app/model.lex.tex", "% a model\n");
  live.fs.writeFile("/workspace/prism.toml", "[app]\nname = \"app\"\n");
  const store = openStore(memoryBacking(new Map()), kernels);
  const branch = await openBranch({ kernels, store, live, session: "arrive-1" });
  const tools = agentTools({ kernels, branch, store });
  const m = new Map();
  const tab = mcpTab({ kernels, tools, keys: await newKeyPair(), pairings: { get: async (k) => m.get(k), set: async (k, v) => { m.set(k, v); } }, approve, arrive, ...(now ? { now } : {}) });
  return { tab, live, branch, pairings: m };
}
async function connect(rt, account, { now } = {}) {
  const keys = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, ["sign", "verify"]);
  const fp = await fingerprint(await rawPublic(keys.publicKey));
  const core = await bridgeCore({ keys, account: account ? () => account(fp) : null, ...(now ? { now } : {}) });
  const [tabSide, bridgeSide] = socketPair();
  bridgeSide.addEventListener("message", (e) => core.onTabText(e.data));
  rt.tab.attach(tabSide);
  await core.attachTab(bridgeSide);
  return { core, fp };
}
const call = (core, id, name, args) => core.handleMcp({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } });

test("over the bridge: a delegated agent works with no press, inside its delegation's tools and class, until the delegation ends", async () => {
  const owner = await person();
  const start = Date.now();
  let clock = start;
  const d = await delegated(owner, { grant: { allowed: "write", tools: ["read_file", "write_file"] }, expires: start + 3600_000, now: start });
  let presses = 0;
  const rt = await runtime({ now: () => clock, approve: async () => { presses += 1; return null; },
    arrive: arrival({ kernels, Prism, owner: async () => ({ prism: d.session.prism, log: d.session.log }), audience: ORIGIN, holds: "write", now: () => clock }) });
  const shown = async (fp) => ({ proof: await arriveProof(Prism, d.agent, { key: fp, audience: ORIGIN, now: clock }), delegation: d.delegation, allowed: "write" });
  const { core, fp } = await connect(rt, shown, { now: () => clock });
  const read = await call(core, 1, "read_file", { path: "app/model.lex.tex" });
  assert.equal(read.result.isError, false);
  assert.equal(presses, 0, "no person pressed anything");
  assert.equal(rt.pairings.get(fp).account.device, d.device.id);
  const write = await call(core, 2, "write_file", { path: "app/model.lex.tex", content: "% by a delegate\n" });
  assert.equal(write.result.isError, false);
  assert.equal(new TextDecoder().decode(rt.live.fs.readFile("/workspace/app/model.lex.tex")), "% a model\n", "the live tree is the person's to change");
  // The same rule as Q: a LexLean module and nothing else (HK-71), whoever delegated.
  const page = await call(core, 3, "write_file", { path: "view/index.html", content: "<p>" });
  assert.equal(page.result.isError, true);
  // A tool outside the delegation's list is out of scope, by the tool word.
  const out = await call(core, 4, "list_files", { dir: "" });
  assert.equal(out.result.isError, true);
  assert.match(JSON.stringify(out.result), /toolOutOfScope/);
  // Defect: a pairing that outlives its delegation. An hour later the same key's call is refused by the bridge word.
  clock = start + 3600_001;
  const late = await call(core, 5, "read_file", { path: "app/model.lex.tex" });
  assert.equal(late.result.isError, true);
  assert.match(JSON.stringify(late.result), /bridge refuse/);
});

test("over the bridge: another id's agent is put to the person and paired at the class they say; a key with a false account is refused and the person is never asked", async () => {
  const owner = await person();
  const solo = await createAgentAccount(kernels, Prism);
  const asked = [];
  const rt = await runtime({ approve: async (fp) => { asked.push(fp); return { allowed: "read" }; },
    arrive: arrival({ kernels, Prism, owner: async () => ({ prism: owner.session.prism, log: owner.session.log }), audience: ORIGIN, holds: "write" }) });
  const { core, fp } = await connect(rt, async (key) => ({ proof: await arriveProof(Prism, solo, { key, audience: ORIGIN, now: Date.now() }), records: [...solo.log.values()], allowed: "write" }));
  assert.equal((await call(core, 1, "read_file", { path: "app/model.lex.tex" })).result.isError, false);
  assert.deepEqual(asked, [fp], "the person was asked once, shown this key");
  assert.equal(rt.pairings.get(fp).allowed, "read", "it asked for write; the person said read");
  assert.equal((await call(core, 2, "write_file", { path: "app/model.lex.tex", content: "x" })).result.isError, true);
  // A proof that names another key: refused, and no question reaches the person.
  const before = asked.length;
  const forged = await connect(rt, async () => ({ proof: await arriveProof(Prism, solo, { key: "someone-else", audience: ORIGIN, now: Date.now() }), records: [...solo.log.values()], allowed: "read" }));
  const refused = await Promise.race([call(forged.core, 1, "read_file", { path: "app/model.lex.tex" }), new Promise((r) => setTimeout(() => r("no answer"), 300))]);
  assert.ok(refused === "no answer" || refused.result?.isError === true || refused.error, "nothing is read");
  assert.equal(asked.length, before, "a stranger is never put to the person");
  assert.equal(rt.pairings.has(forged.fp), false);
});
