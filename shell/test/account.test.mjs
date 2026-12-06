// Accounts (account.mjs): the person's Prism ID, its site persona bound to a passkey on the device's own hardware,
// and an unlock no one can sign without that passkey's approval. The ceremonies themselves need a browser's authenticator.
import assert from "node:assert/strict";
import test from "node:test";
import { b64u, credentialKey, hueOf, initials, nameOfHandle, unb64u, userHandle } from "../account.mjs";
import { reasonOf } from "../login.mjs";

test("a passkey's P-256 key becomes the JWK Prism ID binds, and nothing more", async () => {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const spki = await crypto.subtle.exportKey("spki", pair.publicKey);
  const jwk = await credentialKey(spki);
  assert.deepEqual(Object.keys(jwk).sort(), ["crv", "kty", "x", "y"]);
  assert.equal(jwk.crv, "P-256");
  const direct = await crypto.subtle.exportKey("jwk", pair.publicKey);
  assert.deepEqual([jwk.x, jwk.y], [direct.x, direct.y]);
});

test("Prism ID binds that key to a persona device, and refuses an action not approved by it", async () => {
  const Prism = await import("../frame/source/identity/prism-id.mjs");
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const key = await credentialKey(await crypto.subtle.exportKey("spki", pair.publicKey));
  const origin = "https://gethologram.ai";
  let held = (await Prism.createRecovery(await Prism.createPrism({ deviceClass: "browser", protection: "software" }), { threshold: 1, guardians: [{ paper: true }] })).session;
  held = await Prism.ensurePersona(held, origin, { presence: { rp: "gethologram.ai", origin, key } });
  const { persona, records } = await Prism.personaFor(held, origin);
  const log = await Prism.logFromRecords(records);
  // Signed by the device but approved by no one: refused when approval is required, as unlock requires it.
  const bare = await Prism.signPersonaAction(held, origin, "hologram/unlock/1", {}, { now: Date.now() });
  assert.equal((await Prism.verifyAction(persona, log, bare, { audience: origin, now: Date.now(), requirePresence: true })).allowed, false);
  // Approved with a signature of some other key over the right challenge: refused too.
  const stranger = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const forged = await Prism.signPersonaAction(held, origin, "hologram/unlock/1", {}, { now: Date.now(), presence: async (challenge) => {
    const clientData = new TextEncoder().encode(JSON.stringify({ type: "webauthn.get", challenge: b64u(challenge), origin }));
    const rp = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode("gethologram.ai")));
    const authData = new Uint8Array([...rp, 0x05, 0, 0, 0, 1]);
    const signed = new Uint8Array([...authData, ...new Uint8Array(await crypto.subtle.digest("SHA-256", clientData))]);
    const raw = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, stranger.privateKey, signed));
    return { authenticatorData: b64u(authData), clientDataJSON: b64u(clientData), signature: b64u(der(raw)) };
  } });
  assert.equal((await Prism.verifyAction(persona, log, forged, { audience: origin, now: Date.now(), requirePresence: true })).allowed, false);
  // Approved by the bound key, user verified: allowed. Without the user-verified flag: refused.
  const approved = (flags) => Prism.signPersonaAction(held, origin, "hologram/unlock/1", {}, { now: Date.now(), presence: async (challenge) => {
    const clientData = new TextEncoder().encode(JSON.stringify({ type: "webauthn.get", challenge: b64u(challenge), origin }));
    const rp = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode("gethologram.ai")));
    const authData = new Uint8Array([...rp, flags, 0, 0, 0, 1]);
    const signed = new Uint8Array([...authData, ...new Uint8Array(await crypto.subtle.digest("SHA-256", clientData))]);
    const raw = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, pair.privateKey, signed));
    return { authenticatorData: b64u(authData), clientDataJSON: b64u(clientData), signature: b64u(der(raw)) };
  } });
  assert.equal((await Prism.verifyAction(persona, log, await approved(0x05), { audience: origin, now: Date.now(), requirePresence: true })).allowed, true);
  assert.equal((await Prism.verifyAction(persona, log, await approved(0x01), { audience: origin, now: Date.now(), requirePresence: true })).allowed, false);
});

/** An ECDSA signature (r || s) in the DER form a passkey gives. */
function der(raw) {
  const int = (bytes) => { let b = [...bytes]; while (b.length > 1 && b[0] === 0 && !(b[1] & 0x80)) b.shift(); if (b[0] & 0x80) b = [0, ...b]; return [0x02, b.length, ...b]; };
  const body = [...int(raw.slice(0, 32)), ...int(raw.slice(32))];
  return new Uint8Array([0x30, body.length, ...body]);
}

test("a new passkey opens the account only when its own authenticator data says the person was verified here", async () => {
  const { verifiedFor } = await import("../account.mjs");
  const rp = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode("gethologram.ai")));
  const data = (hash, flags) => new Uint8Array([...hash, flags, 0, 0, 0, 0]).buffer;
  assert.equal(await verifiedFor(data(rp, 0x45), "gethologram.ai"), true); // UP, UV, attested data
  assert.equal(await verifiedFor(data(rp, 0x41), "gethologram.ai"), false); // present but not verified
  assert.equal(await verifiedFor(data(rp, 0x04), "gethologram.ai"), false); // verified but not present
  assert.equal(await verifiedFor(data(new Uint8Array(32), 0x45), "gethologram.ai"), false); // another site's
  assert.equal(await verifiedFor(new Uint8Array(36).buffer, "gethologram.ai"), false); // too short to read
});

test("both ceremonies ask for this device's own verified authenticator, never a phone's QR code first", async () => {
  const { assertionOptions, creationOptions, b64u: enc64 } = await import("../account.mjs");
  const made = creationOptions("Ada", "gethologram.ai");
  assert.deepEqual(made.hints, ["client-device"]);
  assert.equal(made.authenticatorSelection.authenticatorAttachment, "platform");
  assert.equal(made.authenticatorSelection.userVerification, "required");
  const id = enc64(new Uint8Array([1, 2, 3]));
  const asked = assertionOptions(new Uint8Array(32), id, "gethologram.ai");
  assert.deepEqual(asked.hints, ["client-device"]);
  assert.equal(asked.userVerification, "required");
  assert.deepEqual([...asked.allowCredentials[0].id], [1, 2, 3]);
});

test("a kit sealed under the passkey's PRF secret opens only with that secret, unchanged, as its own id's", async () => {
  const { kitKey, sealKit, openKit } = await import("../account.mjs");
  const kit = { kind: "prism/recovery-kit/1", prism: "sha256:" + "ab".repeat(32), share: { threshold: 1, x: "secret share" }, records: [] };
  const key = await kitKey(crypto.getRandomValues(new Uint8Array(32)));
  const sealed = await sealKit(kit, key);
  assert.equal(JSON.stringify(sealed).includes("secret share"), false, "the share is not readable at rest");
  assert.deepEqual(await openKit(sealed, key), kit);
  // Another passkey's secret, a flipped byte, or the sealed kit relabelled as another id's: all refused.
  await assert.rejects(openKit(sealed, await kitKey(crypto.getRandomValues(new Uint8Array(32)))));
  const data = Uint8Array.from(Buffer.from(sealed.data, "base64url")); data[0] ^= 1;
  await assert.rejects(openKit({ ...sealed, data: Buffer.from(data).toString("base64url") }, key));
  await assert.rejects(openKit({ ...sealed, prism: "sha256:" + "cd".repeat(32) }, key));
});

test("every ceremony asks the authenticator for the PRF secret, so the kit seals without a prompt of its own", async () => {
  const { assertionOptions, creationOptions } = await import("../account.mjs");
  for (const options of [creationOptions("Ada", "gethologram.ai"), assertionOptions(new Uint8Array(32), null, "gethologram.ai")]) {
    assert.equal(options.extensions.prf.eval.first.length, 32);
  }
});

test("a name travels in the passkey's user handle, cut whole, within 64 bytes", () => {
  const random = new Uint8Array(16).fill(1);
  assert.equal(nameOfHandle(userHandle("Ada Lovelace", random)), "Ada Lovelace");
  const long = "Ж".repeat(40); // 80 bytes: cut to whole characters
  const handle = userHandle(long, random);
  assert.ok(handle.length <= 64);
  assert.equal(nameOfHandle(handle), "Ж".repeat(24));
  assert.equal(nameOfHandle(new Uint8Array(16)), "Account");
});

test("a failed ceremony is said in words a person can act on", () => {
  assert.match(reasonOf(Object.assign(new Error("x"), { name: "NotAllowedError" })), /Try again/);
  assert.match(reasonOf(Object.assign(new Error("x"), { name: "InvalidStateError" })), /already has an account/);
  assert.match(reasonOf(Object.assign(new Error("Type your name."), { code: "account.name" })), /Type your name/);
  assert.match(reasonOf(new Error("odd")), /guest/);
});

test("avatars and encodings", () => {
  assert.equal(initials("ada  lovelace"), "AL");
  assert.equal(initials(""), "·");
  assert.equal(hueOf("sha256:80" + "0".repeat(62)), 180);
  const bytes = crypto.getRandomValues(new Uint8Array(33));
  assert.deepEqual(unb64u(b64u(bytes)), bytes);
});

test("the QR code's address opens this site's join, and a pasted address gives back its link", async () => {
  const { joinAddress, joinOf, linkOf } = await import("../account.mjs");
  const link = "prism-link:eyJhIjoiYiJ9_-x";
  const address = joinAddress(link, "https://gethologram.ai");
  assert.equal(address, `https://gethologram.ai/#join=${encodeURIComponent(link)}`);
  // The one-time secret is in the fragment only: what a browser sends the server (path and query) never holds it.
  const sent = new URL(address);
  assert.equal(sent.pathname + sent.search, "/");
  assert.equal(joinOf(sent.hash), link);
  assert.equal(linkOf(address), link);
  assert.equal(linkOf(`https://gethologram.ai/?join=${encodeURIComponent(link)}`), link, "an older page's code still opens");
  assert.equal(linkOf(`  ${link} `), link);
  assert.equal(linkOf("https://gethologram.ai/"), "https://gethologram.ai/");
});
