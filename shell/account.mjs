// A person's account on this computer: their Prism ID, unlocked by the device's own fingerprint, face or PIN. No
// email, no password, no server, and no company's cloud in between.
//
// The account is the Prism ID this site's pages share (the frame's, in this origin's IndexedDB `prism-id`): keys the
// browser makes and never exports, a signed log of the id's devices, and a recovery kit. Each device of it that this
// page makes (a new account, a device joining, a recovery) is bound to a passkey made on that device's own secure
// hardware (Prism ID's `presence`). An id the frame made earlier, without one, gets this site's persona bound instead
// (ensurePersona). Unlocking is the bound device signing one action, "hologram/unlock/1", which only the person's
// verified fingerprint, face or PIN approves: the passkey's assertion covers exactly that action, and Prism ID's
// verifyAction with requirePresence checks it, as anyone shown the action could.
//
// Nothing about the account depends on a passkey being synced anywhere: the id lives in the person's own devices,
// joins another device by Prism ID's link (a link and six digits) over the relay the person chose (relay.mjs), with
// the net kernel's `peer` word deciding whether that session opens, and comes back from its recovery kit.
// What this page keeps in localStorage is public: the account's name, its Prism ID and its passkey's id.

const RECORD = "holo.account";
const SESSION = "holo.unlocked";
const ACTION = "hologram/unlock/1";
const ONE_PAPER_SHARE = { threshold: 1, guardians: [{ paper: true }] };
const enc = new TextEncoder();
const dec = new TextDecoder();

let module = null;
/** Prism ID itself, the module the frame pins (frame/source/identity/prism-id.mjs, from stitch, stitch.lock). */
import { desktopLocks } from "./polite-locks.mjs";
export const prismId = () => (module ??= import("./frame/source/identity/prism-id.mjs").catch((error) => { module = null; throw error; }));

export const b64u = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
export const unb64u = (text) => Uint8Array.from(atob(String(text).replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

/** A person's name as kept in the passkey's user handle: 16 random bytes, then the name (at most 48 bytes of it). */
export function userHandle(name, random = crypto.getRandomValues(new Uint8Array(16))) {
  const text = enc.encode(name);
  let cut = Math.min(text.length, 48);
  while (cut > 0 && (text[cut] & 0xc0) === 0x80) cut -= 1; // never split a character
  const out = new Uint8Array(16 + cut);
  out.set(random.slice(0, 16));
  out.set(text.slice(0, cut), 16);
  return out;
}
export const nameOfHandle = (handle) => dec.decode(new Uint8Array(handle).slice(16)) || "Account";

/** A soft colour for the account's avatar, from its Prism ID. */
export const hueOf = (prism) => (Number.parseInt(String(prism).replace(/^sha256:/, "").slice(0, 2), 16) * 360 / 256) | 0;
export const initials = (name) => (String(name).trim().split(/\s+/).map((w) => [...w][0] ?? "").slice(0, 2).join("") || "·").toUpperCase();

// This origin's Prism ID store, shared with the frame: "self" is the device and its view of the id, "kit" the
// recovery kit until it is saved. IndexedDB keeps CryptoKeys as they are, so a non-extractable key stays one.
const store = (mode, work) => new Promise((done, fail) => {
  const open = indexedDB.open("prism-id", 1);
  open.onupgradeneeded = () => open.result.createObjectStore("prism");
  open.onerror = () => fail(open.error);
  open.onsuccess = () => {
    const tx = open.result.transaction("prism", mode);
    const request = work(tx.objectStore("prism"));
    tx.oncomplete = () => (open.result.close(), done(request?.result));
    tx.onerror = () => (open.result.close(), fail(tx.error));
  };
});
const loadDevice = () => store("readonly", (s) => s.get("self")).catch(() => null);
const saveDevice = (held) => store("readwrite", (s) => s.put(held, "self"));
// The kit waiting to be saved is kept sealed ("kit-sealed") whenever the passkey gives a PRF secret, so script on this
// origin, or anyone holding a copy of the browser's storage, cannot read it and take the account over; only the
// person's verified fingerprint, face or PIN on this device opens it. Where the authenticator has no PRF it is kept as
// the frame keeps it ("kit"), and sealed at the next unlock that gives one.
const SEALED = "kit-sealed";
const loadOpenKit = () => store("readonly", (s) => s.get("kit")).catch(() => null);
/** The kit waiting to be saved, sealed or not; only whether there is one is read from it here. */
export const loadKit = () => store("readonly", (s) => s.get(SEALED)).catch(() => null).then((sealed) => sealed ?? loadOpenKit());
export const forgetKit = () => store("readwrite", (s) => { s.delete(SEALED); return s.delete("kit"); });

// The PRF secret: the passkey's own HMAC over a fixed salt, computed inside the authenticator (the device's secure
// hardware) and given only with a verified ceremony. It never leaves this module: an AES-GCM key derived from it by
// HKDF, non-extractable, held in memory for this page only.
const PRF_SALT = enc.encode("hologram/kit/1".padEnd(32, "\0"));
let sealKey = null;
/** The AES-GCM key a PRF secret gives. A sealed kit names its Prism ID as associated data, so it opens only as that id's. */
export async function kitKey(secret) {
  const base = await crypto.subtle.importKey("raw", secret, "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt: enc.encode("hologram/kit-seal/1"), info: new Uint8Array() },
    base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}
/** A kit sealed under `key`: its Prism ID in the clear (and as associated data), the rest AES-GCM. */
export async function sealKit(kit, key) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: enc.encode(kit.prism) }, key, enc.encode(JSON.stringify(kit)));
  return { kind: "hologram/sealed-kit/1", prism: kit.prism, iv: b64u(iv), data: b64u(data) };
}
/** The kit inside a sealed one; refused if it was changed, or sealed under another key or for another id. */
export async function openKit(sealed, key) {
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64u(sealed.iv), additionalData: enc.encode(sealed.prism) }, key, unb64u(sealed.data));
  const kit = JSON.parse(dec.decode(plain));
  if (kit?.prism !== sealed.prism) throw err("account.kit", "That isn't this account's recovery kit.");
  return kit;
}
/** Keep the secret from a ceremony's extension results, when the authenticator gave one. */
async function remember(credential) {
  const first = credential?.getClientExtensionResults?.()?.prf?.results?.first;
  if (first) sealKey = await kitKey(first);
}
/** Keep `kit`: sealed when this page holds the secret, else as before. */
async function putKit(kit) {
  if (!sealKey) return store("readwrite", (s) => s.put(kit, "kit"));
  const sealed = await sealKit(kit, sealKey);
  return store("readwrite", (s) => { s.put(sealed, SEALED); return s.delete("kit"); });
}
/** A kit still kept open, for the account `prism`, sealed now that this page holds the secret. */
async function sealWaiting(prism) {
  if (!sealKey) return;
  const open = await loadOpenKit();
  if (open?.kind === "prism/recovery-kit/1" && open.prism === prism) await putKit(open);
}

export const saved = (storage = globalThis.localStorage) => { try { return JSON.parse(storage.getItem(RECORD) ?? "null"); } catch { return null; } };
const keep = (record) => { try { localStorage.setItem(RECORD, JSON.stringify(record)); } catch { /* shown, not kept */ } };

/** Whether this device can unlock an account with its own fingerprint, face or PIN. */
export async function support() {
  const webauthn = typeof globalThis.PublicKeyCredential === "function" && globalThis.isSecureContext && location.protocol === "https:";
  const platform = webauthn ? await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable().catch(() => false) : false;
  return { webauthn, platform };
}

/** A passkey's P-256 public key as the JWK Prism ID binds ({kty, crv, x, y}). */
export async function credentialKey(spki) {
  const key = await crypto.subtle.importKey("spki", spki, { name: "ECDSA", namedCurve: "P-256" }, true, ["verify"]);
  const { kty, crv, x, y } = await crypto.subtle.exportKey("jwk", key);
  return { kty, crv, x, y };
}

// "client-device" asks the browser for this device's own fingerprint, face or PIN first, so it does not offer a phone
// or security key (a QR code, a second dialog) the person never meant to use. Browsers without hints ignore it.
const HINTS = ["client-device"];

/** What navigator.credentials.get is asked, to approve one action with the passkey `credential`. */
export const assertionOptions = (challenge, credential, rpId = location.hostname) => ({
  challenge, rpId, userVerification: "required", timeout: 120_000, hints: HINTS,
  extensions: { prf: { eval: { first: PRF_SALT } } },
  allowCredentials: credential ? [{ type: "public-key", id: unb64u(credential) }] : [],
});

/** What navigator.credentials.create is asked, for a passkey for `name` on this device's own hardware. */
export const creationOptions = (name, rpId = location.hostname) => ({
  challenge: crypto.getRandomValues(new Uint8Array(32)),
  rp: { name: "Hologram", id: rpId },
  user: { id: userHandle(name), name, displayName: name },
  // Prism ID binds a P-256 credential key.
  pubKeyCredParams: [{ type: "public-key", alg: -7 }],
  authenticatorSelection: { authenticatorAttachment: "platform", residentKey: "preferred", userVerification: "required" },
  attestation: "none",
  hints: HINTS,
  // Asked at creation too: authenticators that answer here seal the new account's kit at once, with no second prompt.
  extensions: { prf: { eval: { first: PRF_SALT } } },
  timeout: 120_000,
});

/** Whether authenticator data is for `rpId` and says the person was present (UP, bit 0) and verified (UV, bit 2). */
export async function verifiedFor(authenticatorData, rpId) {
  const data = new Uint8Array(authenticatorData);
  if (data.length < 37) return false;
  const rp = new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(rpId)));
  return rp.every((byte, i) => byte === data[i]) && (data[32] & 0x05) === 0x05;
}

/** The person's approval of one action: the passkey's assertion over the challenge Prism ID gives. */
const approve = (credential) => async (challenge) => {
  const answer = await navigator.credentials.get({ publicKey: assertionOptions(challenge, credential) });
  await remember(answer);
  return { authenticatorData: b64u(answer.response.authenticatorData), clientDataJSON: b64u(answer.response.clientDataJSON), signature: b64u(answer.response.signature) };
};

const err = (code, message) => Object.assign(new Error(message), { code });
const presenceOf = (key) => ({ rp: location.hostname, origin: location.origin, key });

/**
 * A passkey for `name` on this device's own hardware: its id and the P-256 key Prism ID binds. Making it is itself
 * the person's verified fingerprint, face or PIN; a passkey whose authenticator data does not say so is refused, so
 * the account it starts may open without asking a second time (opened).
 */
async function newPasskey(name) {
  if (location.protocol !== "https:") throw err("account.insecure", "Accounts need a secure page (https).");
  const credential = await navigator.credentials.create({ publicKey: creationOptions(name) });
  // A browser that cannot show the new passkey's authenticator data leaves it unconfirmed: the account then opens by a
  // signed unlock (signIn), a second prompt, rather than on trust.
  const data = typeof credential.response.getAuthenticatorData === "function" ? credential.response.getAuthenticatorData() : null;
  if (data && !(await verifiedFor(data, location.hostname))) throw err("account.refused", "Your device didn't confirm it's you. Try again.");
  await remember(credential);
  return { credential: b64u(credential.rawId), key: await credentialKey(credential.response.getPublicKey()), verified: Boolean(data) };
}

/**
 * Open the account in this tab straight after its passkey was made here: that ceremony was the person's verified
 * approval, so asking again at once would only show a second dialog. Every later unlock signs and checks (signIn).
 */
function opened(record) {
  try { sessionStorage.setItem(SESSION, record.prism); } catch { /* this tab asks again */ }
  return { account: record, envelope: null };
}

const cleanName = (name) => {
  const clean = String(name ?? "").trim().replace(/\s+/g, " ").slice(0, 60);
  if (!clean) throw err("account.name", "Type your name.");
  return clean;
};
const recordOf = (held, name, credential) => ({ v: 2, prism: held.prism, name, credential, hue: hueOf(held.prism), created: Date.now() });
const holdKit = (held, share) => putKit({ kind: "prism/recovery-kit/1", prism: held.prism, share, records: [...held.log.values()] });

/**
 * Sign the unlock action, approved by the person, and check it as anyone would. The signer is this browser's device
 * of the id when it is bound to the passkey (an id this page made, joined or recovered), else this site's persona of
 * an id the frame made first.
 */
async function signIn(Prism, held, record) {
  const audience = location.origin;
  const own = Boolean(held.device.record.presence);
  const presence = approve(record.credential);
  const envelope = own
    ? await Prism.signAction(held, ACTION, { name: record.name }, { now: Date.now(), audience, presence })
    : await Prism.signPersonaAction(held, audience, ACTION, { name: record.name }, { now: Date.now(), presence });
  const { prism, log } = own ? { prism: held.prism, log: held.log } : await Prism.personaFor(held, audience).then(async ({ persona, records }) => ({ prism: persona, log: await Prism.logFromRecords(records) }));
  const verdict = await Prism.verifyAction(prism, log, envelope, { audience, now: Date.now(), requirePresence: true });
  if (!verdict.allowed) throw err("account.refused", "Your device didn't confirm it's you. Try again.");
  try { sessionStorage.setItem(SESSION, record.prism); } catch { /* this tab asks again */ }
  await sealWaiting(record.prism).catch(() => { /* kept as it was; sealed at a later unlock */ });
  return { account: record, envelope };
}

/**
 * Make an account: a passkey on this device's own hardware, and a new Prism ID whose device here is bound to it. A
 * browser that already holds an id (the editor made one) keeps it, and this site's persona of it is bound instead.
 */
export async function create(name) {
  const clean = cleanName(name);
  const Prism = await prismId();
  const existing = await loadDevice();
  // Already bound here: this is an unlock, not a new account.
  if (existing && (existing.device.record.presence || existing.personaDevices?.has?.(location.origin))) {
    const record = saved()?.prism === existing.prism ? saved() : recordOf(existing, clean, null);
    keep(record);
    return signIn(Prism, existing, record);
  }
  const { credential, key, verified } = await newPasskey(clean);
  let held;
  if (existing) {
    held = await Prism.ensurePersona(existing, location.origin, { presence: presenceOf(key) });
  } else {
    const made = await Prism.createRecovery(await Prism.createPrism({ deviceClass: "browser", protection: "platform", presence: presenceOf(key) }), ONE_PAPER_SHARE);
    held = made.session;
    await holdKit(held, made.shares[0]);
  }
  await saveDevice(held);
  const record = recordOf(held, clean, credential);
  keep(record);
  return verified ? opened(record) : signIn(Prism, held, record);
}

/** Unlock the account this browser holds: the person approves, the bound device signs, Prism ID checks. */
export async function unlock() {
  const record = saved();
  if (!record) throw err("account.none", "There's no account on this device yet.");
  const Prism = await prismId();
  const held = await loadDevice();
  if (!held || held.prism !== record.prism) throw err("account.lost", "This browser no longer holds your account. Restore it from your recovery kit, or add this device from another one.");
  return signIn(Prism, held, record);
}

// ------------------------------------------------------------------ the person's other devices, over the network
//
// Linking and recovery travel over the relay the person chose for this browser (relay.mjs: the default, another, or
// none), as the rest of Hologram's networking does; only sealed or public Prism ID messages go to it. Whether the link
// session opens is the net kernel's `peer` word (HK-83): the joining device is a guest holding a live invite, asked
// for by the person, and it is accepted only when its six digits check (Prism ID's acceptLinkRequest) and the kernel,
// told that proof is valid, answers `open`. Before the digits check the kernel refuses a guest, so nothing opens.

// What stitch's bus takes as its WebSocket: the same topic's server-sent events, as the frame reads them (RelayEvents
// in frame/source/frame/panels.mjs), so the page's policy needs no socket source.
class RelayEvents {
  constructor(address) {
    this.onmessage = null;
    this.source = new EventSource(address.replace(/^ws/, "http").replace(/\/ws$/, "/sse"));
    this.source.onmessage = (event) => this.onmessage?.(event);
  }
  close() { this.source.close(); }
}

let shared = null;
/** The Holospace runtime, opened once per page (home.mjs's verifyBoot opens it after first paint with the same call). */
export const holospace = (open) => (shared ??= open().catch((error) => { shared = null; throw error; }));

const json = (value) => new TextEncoder().encode(JSON.stringify(value));
const parse = (bytes) => { try { return JSON.parse(new TextDecoder().decode(bytes)); } catch { return null; } };
export const LINK_PEER = Object.freeze({ party: "guest", invite: "live", fresh: "yes", privacy: "open", asker: "person" });

/** The network a link travels: the person's relay and the net kernel. Refused when the person turned relaying off. */
export async function network({ open = () => import("./holospace.bundle.mjs").then((m) => m.openHolospace({ reprove: "pinned", locks: desktopLocks })) } = {}) {
  const [Prism, h, { readRelay }, { netKernel }] = await Promise.all([prismId(), holospace(open), import("./relay.mjs"), import("./net-kernel.mjs")]);
  const { relay } = await readRelay(h.store);
  if (!relay) throw err("account.offline", "Device linking is off in this browser's network settings.");
  const base = relay.replace(/\/+$/, "");
  // Prism ID's bus reads a refused or failed request as "nothing there"; the count lets a check that must not pass on
  // missing news (restore) see that the relay did not answer.
  const failures = { count: 0 };
  const counted = async (...args) => {
    try {
      const answer = await fetch(...args);
      if (!answer.ok) failures.count += 1;
      return answer;
    } catch (error) { failures.count += 1; throw error; }
  };
  return { Prism, relay: base, failures, bus: Prism.createRelayBus({ relay: base, fetch: counted, WebSocket: RelayEvents }), net: netKernel(h.kernels) };
}

/** Share this device's view of the id with its other devices, and the id's public log, as the frame does. */
async function share(Prism, bus, held) {
  for (const keyId of held.keyring.keys()) await Prism.publishSync(held, bus, { keyId }).catch(() => {});
  await Prism.publishLog(held, bus).catch(() => {});
}
/** Take in what the id's other devices shared; anything that does not open or resolve is skipped. */
async function pull(Prism, bus, held) {
  for (const keyId of [...held.keyring.keys()]) {
    const topic = await Prism.syncTopic(held, keyId).catch(() => null);
    if (!topic) continue;
    for (const bytes of await bus.retained(topic).catch(() => [])) {
      try { held = await Prism.receiveSync(held, bytes); } catch { /* someone else's or stale */ }
    }
  }
  return held;
}

/**
 * The address a phone's camera opens for a link offer: this site, which starts "Add this device" with it. The link
 * holds a one-time secret, so it rides in the fragment, which a browser never sends: the site's host, its CDN and
 * their logs see only the page asked for (as VerdantUI carries every invite).
 */
export const joinAddress = (link, origin = location.origin) => `${origin}/#join=${encodeURIComponent(link)}`;
/** The `join` value of an address's fragment, or null. */
export const joinOf = (hash) => new URLSearchParams(String(hash ?? "").replace(/^#/, "")).get("join");
/** The link inside whatever was pasted: the link itself, or the address the QR code holds. */
export function linkOf(text) {
  const value = String(text ?? "").trim();
  if (/^https?:\/\//.test(value)) { try { const url = new URL(value); return joinOf(url.hash) ?? url.searchParams.get("join") ?? value; } catch { return value; } }
  return value;
}

/**
 * On a signed-in device: offer to add another. Gives { link, expires, accept(code), stop() }; `onRequest()` is called
 * when a device asks to join. `accept(code)` takes the six digits the new device shows, and opens the session only
 * when they check and the net kernel answers `open`.
 */
export async function offerDevice({ onRequest = () => {}, network: given } = {}) {
  const { Prism, bus, net } = given ?? (await network());
  let held = await pull(Prism, bus, await loadDevice());
  const { uri, pending } = await Prism.createLinkOffer(held, { now: Date.now() });
  const topic = await Prism.rendezvousTopic(pending.offer.secret);
  let request = null;
  const heard = (bytes) => {
    const asked = parse(bytes);
    if (asked?.kind !== Prism.KIND.request || request) return;
    request = asked;
    onRequest();
  };
  // The live stream, and what the relay holds every ten seconds, so a dropped stream never loses the request.
  const live = bus.subscribe(topic, heard);
  const poll = setInterval(() => { if (!request) bus.retained(topic).then((list) => list.forEach(heard), () => {}); }, 10_000);
  const stop = () => { live(); clearInterval(poll); };
  return {
    link: uri,
    expires: pending.offer.expires,
    async accept(code) {
      if (!request) throw err("account.waiting", "No device has asked to join yet.");
      let accepted;
      try { accepted = await Prism.acceptLinkRequest(held, pending, request, { now: Date.now(), confirmCode: String(code).replace(/\D/g, "") }); }
      catch (error) {
        if (error instanceof Prism.PrismIdError) throw err("account.digits", "Those digits don't match. Check your other device and try again.");
        throw error;
      }
      await net.demand("peer", { ...LINK_PEER, proof: "valid" });
      await bus.publish(topic, json(accepted.response));
      held = accepted.session;
      await saveDevice(held);
      await share(Prism, bus, held);
      stop();
    },
    stop,
  };
}

/**
 * On a new device: join the account another device offered. A passkey is made here first and the joining device is
 * bound to it, so this device unlocks with its own fingerprint, face or PIN. `onCode(digits)` shows the six digits
 * to type on the other device. Gives the account.
 */
export async function join(link, name, { onCode = () => {}, network: given } = {}) {
  const clean = cleanName(name);
  const { Prism, bus } = given ?? (await network());
  let offer;
  try { offer = Prism.parseLinkUri(linkOf(link)); } catch { throw err("account.link", "That isn't a link from your other device."); }
  if (offer.expires <= Date.now()) throw err("account.link", "That link has expired. Make a new one on your other device.");
  const { credential, key, verified } = await newPasskey(clean);
  const device = await Prism.createDevice({ deviceClass: "browser", protection: "platform", presence: presenceOf(key) });
  const topic = await Prism.rendezvousTopic(offer.secret);
  let stop = () => {};
  const joined = new Promise((done, failed) => {
    let settled = false;
    const heard = (bytes) => {
      const response = parse(bytes);
      if (settled || response?.kind !== Prism.KIND.response) return;
      settled = true;
      Prism.completeLink(device, offer, response).then(done, failed);
    };
    // The live stream, and what the relay holds every ten seconds: a dropped stream never loses the answer.
    const live = bus.subscribe(topic, heard);
    const poll = setInterval(() => bus.retained(topic).then((list) => list.forEach(heard), () => {}), 10_000);
    const late = setTimeout(() => failed(err("account.link", "Your other device didn't answer in time. Make a new link and try again.")), Math.max(0, offer.expires - Date.now()));
    stop = () => { live(); clearInterval(poll); clearTimeout(late); };
  });
  try {
    await bus.publish(topic, json(await Prism.requestLink(device, offer)));
    onCode(await Prism.linkCode(offer.secret, device.record));
    const held = await pull(Prism, bus, await joined);
    await saveDevice(held);
    await forgetKit();
    await share(Prism, bus, held);
    const record = recordOf(held, clean, credential);
    keep(record);
    return verified ? opened(record) : signIn(Prism, held, record);
  } finally { stop(); }
}

/**
 * Bring an account back from its recovery kit on this browser: a passkey here, a device bound to it, and Prism ID's
 * recovery, which removes every other device and makes a new kit (the old one is retired). A kit already used is
 * refused before anything is kept. Gives the account.
 */
export async function restore(kitText, name, { network: given, onHelp = () => {} } = {}) {
  const clean = cleanName(name);
  let kit;
  try { kit = JSON.parse(kitText); } catch { throw err("account.kit", "That isn't a recovery kit."); }
  if (kit?.kind !== "prism/recovery-kit/1" || !Array.isArray(kit.records)) throw err("account.kit", "That isn't a recovery kit.");
  if (![1, 2].includes(kit.share?.threshold)) throw err("account.kit", "That isn't a recovery kit.");
  const { Prism, bus, relay, failures } = given ?? (await network());
  // A kit is checked against what the id's devices shared since it was made: with the relay out of reach, a kit
  // already used would pass for a new one (Prism ID's PROTOCOL.md, "Not yet"), so nothing is restored offline, and
  // nothing is kept when any request of the check went unanswered.
  const offline = () => { throw err("account.offline", "Restoring needs the network, to check this kit wasn't used already. Try again when you're online."); };
  if (!(await fetch(`${relay}/v1/health`, { cache: "no-store" }).then((r) => r.ok, () => false))) offline();
  const { credential, key, verified } = await newPasskey(clean);
  const device = await Prism.createDevice({ deviceClass: "browser", protection: "platform", presence: presenceOf(key) });
  const shares = [kit.share];
  // A kit with a guardian: they release their share to this device, after hearing the code this device shows from
  // the person (Prism ID's guardian recovery, as the frame does it). The relay sees neither the secret nor the share.
  if (kit.share.threshold === 2) shares.push(await guardianShare(Prism, bus, kit, device, onHelp));
  const recovered = await Prism.recoverPrism({ prism: kit.prism, records: kit.records, shares, device, rotateRecovery: ONE_PAPER_SHARE });
  // A kit older than the id: what the other devices shared since shows it was used, and nothing is kept.
  const before = failures?.count ?? 0;
  const synced = await pull(Prism, bus, recovered.session);
  const log = await Prism.heardLog(synced.prism, synced.log, bus, { own: false }).catch(() => offline());
  if ((failures?.count ?? 0) !== before) offline();
  const used = () => { throw err("account.kit", "That recovery kit was already used, and replaced by a newer one."); };
  const state = await Prism.resolvePrism(synced.prism, log).catch((error) => (error?.code === "fork" ? used() : Promise.reject(error)));
  if (state.active.some((id) => state.roles[id] === "recovery" && id !== recovered.shares[0].recovery) || !(await Prism.canSign(synced.prism, log, synced.device.id))) used();
  await saveDevice(synced);
  await holdKit(synced, recovered.shares[0]);
  await share(Prism, bus, synced);
  const record = recordOf(synced, clean, credential);
  keep(record);
  return verified ? opened(record) : signIn(Prism, synced, record);
}

/** Whether this tab already unlocked the account (a new tab asks again, as a computer does after it starts). */
export const unlockedHere = () => { try { return Boolean(saved()) && sessionStorage.getItem(SESSION) === saved()?.prism; } catch { return false; } };
export const lock = () => { try { sessionStorage.removeItem(SESSION); } catch { /* nothing kept */ } };

// Prism ID's guardian messages, as the frame names them (frame/source/frame/panels.mjs, MSG and HELP).
const GUARDIAN_HELP = "prism/guardian-help/1";
const GUARDIAN_RELEASE = "prism/guardian-release/1";
const HELP = "prism-help:";
const HELP_WAIT = 30 * 60_000;

/** Ask the guardian for their share: a link to send them and a code to read to them; their share, released to `device`. */
async function guardianShare(Prism, bus, kit, device, onHelp) {
  const secret = b64u(crypto.getRandomValues(new Uint8Array(32)));
  const topic = await Prism.rendezvousTopic(secret);
  let stop = () => {};
  const released = new Promise((done, failed) => {
    const heard = (bytes) => {
      const message = parse(bytes);
      if (message?.kind === GUARDIAN_RELEASE && message.share?.guardian === device.id && message.share?.recovery === kit.share.recovery) done(message.share);
    };
    const live = bus.subscribe(topic, heard);
    const poll = setInterval(() => bus.retained(topic).then((list) => list.forEach(heard), () => {}), 10_000);
    const late = setTimeout(() => failed(err("account.guardian", "Your guardian didn't answer in time. Try again when they're ready.")), HELP_WAIT);
    stop = () => { live(); clearInterval(poll); clearTimeout(late); };
  });
  try {
    await bus.publish(topic, json({ kind: GUARDIAN_HELP, prism: kit.prism, recovery: kit.share.recovery, device: device.record }));
    onHelp({ link: HELP + secret, code: await Prism.recoveryCode(kit.prism, device.record) });
    return await released;
  } finally { stop(); }
}

/**
 * The recovery kit, as a file to keep somewhere safe, while this browser still holds it. A sealed one opens with the
 * secret this page already holds from its unlock; a page that has none (reloaded since) asks the person once.
 */
export async function recoveryKit() {
  const sealed = await store("readonly", (s) => s.get(SEALED)).catch(() => null);
  let kit = sealed ? null : await loadOpenKit();
  if (sealed) {
    if (!sealKey) {
      const record = saved();
      if (!record?.credential) throw err("account.kit", "Unlock your account first.");
      const answer = await approve(record.credential)(crypto.getRandomValues(new Uint8Array(32)));
      if (!(await verifiedFor(unb64u(answer.authenticatorData), location.hostname))) { sealKey = null; throw err("account.refused", "Your device didn't confirm it's you. Try again."); }
    }
    if (!sealKey) throw err("account.kit", "Your device couldn't open the recovery kit. Try again.");
    kit = await openKit(sealed, sealKey);
  }
  if (!kit) return null;
  return new Blob([JSON.stringify(kit, null, 1)], { type: "application/json" });
}
