// The agent account (docs/AGENTS-MCP.md section 4; HK-94 `account`, HK-95 `arrive`): an account for something with
// no fingerprint, anchored in Prism ID, and how its key comes to be paired with a runtime without a person's press.
//
// An agent account is a Prism ID whose device holds a software key and is bound to no passkey. Nothing of stitch's
// changes: the id, its log, the `delegate` role and its scope are Prism ID's own (frame/source/identity/prism-id.mjs).
// What is added here is two decisions and one record:
//   - `account` decides whether an account is made, a delegation is bound, an unlock is taken or a revocation lands.
//   - `arrive` decides whether a key that asks to use a runtime is paired at once, put to the person, or refused.
//   - a delegation is Prism ID's delegate bind plus one action the person signs and approves with their passkey,
//     "hologram/delegate/1", which says what stitch's bind does not: the effect class and when it ends.
//
// What is and is not shown. A device with no passkey bound is an agent's: that is read from the id's signed log. A
// particular person's approval cannot be made without that person's passkey: Prism ID's verifyAction checks it. That
// an account with a passkey is a human being is NOT shown: a passkey made with attestation "none" can be software.
//
// The words are the agent kernel's (agent/app/src/HolospaceAccount.lex.tex, HolospaceArrive.lex.tex, rendered by
// tools/kernel-words from test/specs/account.json and arrive.json, their theorems proved by Lean's kernel). Until the
// shell's pinned agent kernel carries them (a pin follows a release), the same rules are read here from ACCOUNT and
// ARRIVE, which test/agent-account.test.mjs holds equal to those specs, as door.mjs holds DOOR: the kernel answers
// first, and a table only where the pinned kernel does not know the word. The facts are checked here, never stated
// by the one who asks.
import { ask } from "./agent-kernel.mjs";

const rule = (when, then) => Object.freeze({ when: Object.freeze(when), then });

/** The rules of the account word, as test/specs/account.json writes them: first match wins; else `otherwise`. */
export const ACCOUNT = Object.freeze({
  fields: Object.freeze({ act: ["create", "delegate", "unlock", "revoke"], kind: ["person", "agent"], presence: ["verified", "none"], signature: ["valid", "invalid"], by: ["self", "owner", "other"], grant: ["subset", "wider", "none"], expiry: ["live", "expired", "none"] }),
  rules: Object.freeze([
    rule({ signature: "invalid" }, "refuse"),
    rule({ act: "revoke", by: "self" }, "go"),
    rule({ act: "revoke", by: "owner" }, "go"),
    rule({ act: "revoke" }, "refuse"),
    rule({ kind: "person", presence: "none" }, "refuse"),
    rule({ act: "unlock", kind: "agent" }, "refuse"),
    rule({ act: "delegate", kind: "person" }, "refuse"),
    rule({ act: "delegate", grant: "wider" }, "refuse"),
    rule({ act: "delegate", grant: "none" }, "refuse"),
    rule({ act: "delegate", expiry: "expired" }, "refuse"),
    rule({ act: "delegate", expiry: "none" }, "refuse"),
    rule({ act: "delegate", by: "owner", presence: "verified" }, "go"),
    rule({ act: "create", by: "self" }, "go"),
    rule({ act: "unlock", by: "self" }, "go"),
  ]),
  otherwise: "refuse",
});

/** The rules of the arrive word, as test/specs/arrive.json writes them. */
export const ARRIVE = Object.freeze({
  fields: Object.freeze({ party: ["owner", "delegate", "agent", "stranger"], proof: ["valid", "invalid", "none"], revoked: ["no", "yes"], scope: ["within", "beyond"], consent: ["none", "fresh"] }),
  rules: Object.freeze([
    rule({ proof: "invalid" }, "refuse"),
    rule({ proof: "none" }, "refuse"),
    rule({ revoked: "yes" }, "refuse"),
    rule({ party: "stranger" }, "refuse"),
    rule({ party: "owner" }, "pair"),
    rule({ party: "delegate", scope: "beyond" }, "refuse"),
    rule({ party: "delegate" }, "pair"),
    rule({ party: "agent", consent: "fresh" }, "pair"),
    rule({ party: "agent" }, "ask"),
  ]),
  otherwise: "refuse",
});

/** A rule table's answer; a fact missing or not one of its values is "invalid", never guessed. */
export function tableAnswer(table, facts) {
  for (const [name, values] of Object.entries(table.fields)) if (!values.includes(facts?.[name])) return "invalid";
  for (const r of table.rules) if (Object.entries(r.when).every(([k, v]) => facts[k] === v)) return r.then;
  return table.otherwise;
}

const decide = (word, table) => async (kernels, facts) => {
  const said = tableAnswer(table, facts);
  if (said === "invalid") return "invalid";
  const kernel = await ask(kernels, word, facts).catch(() => "invalid");
  return kernel === "invalid" ? said : kernel;
};
/** The account word: the pinned agent kernel's, or, where that kernel does not know the word yet, the same rules here. */
export const decideAccount = decide("account", ACCOUNT);
/** The arrive word, likewise. */
export const decideArrive = decide("arrive", ARRIVE);

export const DELEGATE_ACTION = "hologram/delegate/1";
export const ARRIVE_ACTION = "hologram/arrive/1";
/** A delegation ends within 8 days, the longest a Prism ID session lasts (frame/source/identity/README.md). */
export const DELEGATION_MOST_MS = 8 * 24 * 60 * 60 * 1000;
const CLASSES = ["read", "write", "network"];
const refuse = (code, message) => { throw Object.assign(new Error(message), { code }); };
const within = (asked, held) => CLASSES.includes(asked) && CLASSES.includes(held) && CLASSES.indexOf(asked) <= CLASSES.indexOf(held);
const TOOLS = (list) => Array.isArray(list) && list.every((t) => typeof t === "string" && /^[A-Za-z0-9_.-]{1,64}$/.test(t));

/** What a device's signed record says it is: a person's (a passkey is bound) or an agent's (none is). */
export const kindOf = (deviceRecord) => (deviceRecord?.presence ? "person" : "agent");

/**
 * An agent's own account: a Prism ID made here, with a software key and no passkey. `Prism` is prism-id.mjs.
 * Gives the session Prism ID gives (the id is `session.prism`). Nothing is sent anywhere.
 */
export async function createAgentAccount(kernels, Prism) {
  const said = await decideAccount(kernels, { act: "create", kind: "agent", presence: "none", signature: "valid", by: "self", grant: "none", expiry: "none" });
  if (said !== "go") refuse("account.refused", `the account word answered ${said}`);
  return Prism.createPrism({ deviceClass: "native", protection: "software" });
}

/**
 * A person delegates to an agent. `person` is the person's Prism ID session; `pending` their delegate link offer
 * (Prism.createLinkOffer with role "delegate" and scope [ARRIVE_ACTION]); `request` the agent's answer to it
 * (Prism.requestLink); `confirmCode` the six digits the agent's side showed. `grant` is { allowed, tools } (tools
 * "all" or a list of tool names), `holds` the class the person themself holds here, `expires` a time in ms.
 * `presence(challenge)` is the person's passkey approval, as account.mjs gives it; `audience` names the host.
 * The account word decides; only on go is the bind made. Gives { session, response, delegation }: the person's
 * session with the bind, Prism ID's link response for the agent, and the signed delegation the agent keeps and shows.
 */
export async function delegateTo(kernels, Prism, person, { pending, request, confirmCode, grant, holds, expires, now, audience, presence }) {
  const tools = grant?.tools === "all" ? "all" : TOOLS(grant?.tools) ? [...grant.tools].sort() : null;
  const stated = CLASSES.includes(grant?.allowed) && tools !== null;
  // A device is named by the label of its record (Prism ID's kappa), the same name the id's log binds.
  const device = request?.device ? await Prism.kappa(request.device).catch(() => null) : null;
  const payload = { device, allowed: grant?.allowed ?? null, tools, expires };
  let envelope = null, checked = { allowed: false };
  try {
    envelope = await Prism.signAction(person, DELEGATE_ACTION, payload, { now, audience, presence });
    checked = await Prism.verifyAction(person.prism, person.log, envelope, { audience, now, requirePresence: true });
  } catch { /* no passkey bound, or the person did not approve: presence is none */ }
  const signed = envelope !== null && (checked.allowed || (await Prism.verifyAction(person.prism, person.log, envelope, { audience, now })).allowed);
  const said = await decideAccount(kernels, {
    act: "delegate", kind: kindOf(request?.device), presence: checked.allowed ? "verified" : "none", signature: signed ? "valid" : "invalid", by: "owner",
    grant: !stated ? "none" : within(grant.allowed, holds) ? "subset" : "wider",
    expiry: !Number.isSafeInteger(expires) ? "none" : expires > now && expires - now <= DELEGATION_MOST_MS ? "live" : "expired",
  });
  if (said !== "go") refuse("account.refused", `the account word answered ${said}`);
  const linked = await Prism.acceptLinkRequest(person, pending, request, { now, confirmCode });
  return { session: linked.session, response: linked.response, delegation: envelope };
}

/** The proof an account's key signs when it asks to use a runtime: it names the frame key it will sign calls with. */
export const arriveProof = (Prism, session, { key, audience, now }) => Prism.signAction(session, ARRIVE_ACTION, { key }, { now, audience });

/**
 * The runtime's side of arriving. `owner()` gives { prism, log } of the id that owns this runtime, as it is now.
 * `holds` is the class the owner allows agents here at most. Gives arrive(fp, account, asked): `account` is what the
 * key sent, { proof, records?, delegation? } (`records` the log of its own id, when it is not the owner's);
 * `asked` the class it asks for. Answers { answer: "pair" | "ask" | "refuse", grant, again(consent) }: `grant` is
 * { allowed, scope, expires, prism, device } for a pairing, and `again("fresh")` asks once more after the person's yes.
 */
export function arrival({ kernels, Prism, owner, audience, holds = "write", now = () => Date.now() }) {
  const seen = new Set();
  return async function arrive(fp, account, asked = "read") {
    const mine = await owner();
    const proof = account?.proof ?? null;
    const body = proof?.body ?? null;
    const facts = { party: "stranger", proof: proof ? "invalid" : "none", revoked: "no", scope: "beyond", consent: "none" };
    let grant = null;
    if (body && body.action === ARRIVE_ACTION && body.payload?.key === fp) {
      const own = body.prism === mine.prism;
      let log = null;
      try { log = own ? mine.log : await Prism.logFromRecords(account.records ?? []); } catch { log = null; }
      const state = log ? await Prism.resolvePrism(body.prism, log).catch(() => null) : null;
      if (state?.revoked.includes(proof.signer)) facts.revoked = "yes";
      // A delegate may sign only the actions its bind names, so a delegate whose bind does not name arriving fails here.
      const checked = log ? await Prism.verifyAction(body.prism, log, proof, { audience, now: now(), seen }).catch(() => ({ allowed: false })) : { allowed: false };
      if (checked.allowed) {
        facts.proof = "valid";
        const device = { prism: body.prism, device: proof.signer };
        if (own && checked.role === "member") { facts.party = "owner"; facts.scope = "within"; grant = { ...device, allowed: holds, scope: "all", expires: null }; }
        else if (own && checked.role === "delegate") {
          facts.party = "delegate";
          const d = account.delegation, p = d?.body?.payload;
          // The delegation is a credential, shown again at each arrival: checked for its signer, its approval and its
          // end, with a replay set of its own, since showing it twice is what it is for.
          const held = d?.body?.action === DELEGATE_ACTION && p?.device === proof.signer && Number.isSafeInteger(p.expires) && Number.isSafeInteger(d.body.at) && p.expires - d.body.at <= DELEGATION_MOST_MS
            ? await Prism.verifyAction(mine.prism, mine.log, d, { audience, now: d.body.at, requirePresence: true }).catch(() => ({ allowed: false })) : { allowed: false };
          if (held.allowed && held.role === "member" && now() < p.expires && within(asked, p.allowed) && within(p.allowed, holds)) {
            facts.scope = "within";
            grant = { ...device, allowed: asked, scope: p.tools === "all" ? "all" : TOOLS(p.tools) ? p.tools : [], expires: p.expires };
          }
        } else if (!own) {
          // Another id's key, whatever it says it is: it is put to the person, and what they allow is theirs to say.
          facts.party = "agent"; facts.scope = within(asked, holds) ? "within" : "beyond"; grant = { ...device, allowed: asked, scope: "all", expires: now() + DELEGATION_MOST_MS }; }
      }
    }
    const decideWith = async (consent) => {
      const answer = await decideArrive(kernels, { ...facts, consent });
      return { answer: answer === "pair" && grant ? "pair" : answer === "ask" ? "ask" : "refuse", grant: answer === "pair" ? grant : null, facts: { ...facts, consent } };
    };
    return { ...(await decideWith("none")), again: (consent) => decideWith(consent === "fresh" ? "fresh" : "none") };
  };
}

/**
 * Revoke an agent's device, by the person who delegated (`by` "owner") or by the account itself ("self"). The account
 * word decides; Prism ID's own revocation then removes the device in the id's log, which every verifier reads.
 */
export async function revokeAgent(kernels, Prism, session, deviceId, { by = "owner" } = {}) {
  const state = await Prism.resolvePrism(session.prism, session.log);
  const signed = await Prism.canSign(session.prism, session.log, session.device.id).catch(() => false);
  const said = await decideAccount(kernels, { act: "revoke", kind: kindOf(state.devices[deviceId]), presence: "none", signature: signed ? "valid" : "invalid", by: by === "self" ? "self" : by === "owner" ? "owner" : "other", grant: "none", expiry: "none" });
  if (said !== "go") refuse("account.refused", `the account word answered ${said}`);
  return Prism.revokeDevice(session, deviceId, { rotate: false });
}
