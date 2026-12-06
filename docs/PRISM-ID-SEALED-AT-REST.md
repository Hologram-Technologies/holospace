# Proposal to stitch: Prism ID keys sealed at rest by the passkey's PRF secret

2026-12-06. Status: proposed, for afflom/stitch. Holospace cannot make this change: `shell/frame/source/identity/prism-id.mjs` is stitch's, pinned by `stitch.lock`.

## Problem

A browser member device keeps its Prism ID in IndexedDB: non-extractable signing, agreement, KEM and PQ keys, and on a sharing device the boundary keyring's raw 32 bytes in the clear. Two attackers get the whole id without the person:

- Origin script while the account is locked (stitch threat model A5): it can sign as the device and read the raw boundary bytes. Holospace's unlock is a passkey check the page asks of itself; it gates the interface, not the keys.
- Anyone holding a copy of the browser profile (malware, a backup, a shared machine): IndexedDB is not encrypted, and non-extractable WebCrypto keys are stored in it.

Holospace binds a passkey to each device (`presence`), and verifyAction can require its assertion. That proves approval to a verifier; it does not stop the key's holder from using the key.

## Proposal

Add a protection level, `platform-sealed`: every private key and raw boundary key of the device is kept at rest only wrapped by a key derived from the bound passkey's PRF output (WebAuthn `prf` extension, CTAP2 `hmac-secret`), which the authenticator computes inside the device's secure hardware and releases only on a verified ceremony.

1. **Creation.** `createDevice({ ..., sealWith })` generates keys extractable, exports them (pkcs8, raw boundary bytes), wraps them with AES-GCM under `sealWith`, then imports them again non-extractable for the in-memory session. The extractable copies never reach storage. The same applies wherever keys are made: `createRecovery`, `ensurePersona`, persona recovery, `completeLink`, `recoverPrism`.
2. **Storage.** `sealSession(session)` gives a structured-clone value with public parts (record, log, keyring ids) in the clear and every secret wrapped. `openSession(sealed, sealWith)` gives a working session with non-extractable keys. Associated data: the prism, the device id and a format version.
3. **Unlock.** One passkey ceremony gives both the presence assertion (as today) and the PRF output (the same `get`, with `extensions.prf.eval`). So unlocking stays one prompt and now opens the keys, not only the page.
4. **Model.** `KEY_PROTECTION` gains `platform-sealed`. The record's claim is checkable only by attestation, as `platform` is today, and `attestationBinds` stays the only way a host may rely on it.
5. **Fallback.** No PRF on the authenticator means `platform` as today, said in the record. Nothing silently downgrades.

## What it does not fix

- Script running while the account is unlocked can still use the keys (non-extractable, as today) for the session's lifetime. Short sessions and re-prompting for high-risk actions (`requirePresence` lists) bound this.
- A synced passkey (iCloud Keychain, Google Password Manager) carries the PRF secret to the person's other devices of that vendor. Device-bound authenticators (Windows Hello, security keys) do not.
- PRF support: Chrome and Edge on Windows Hello, Android and iCloud Keychain, and Safari 18+, vary by version. Measure before claiming coverage.

## What Holospace already does

The recovery kit waiting to be saved is sealed this way in `shell/account.mjs` (`kitKey`, `sealKit`, `openKit`), with no prompt of its own: the PRF output comes with the ceremonies that already happen. Once stitch has `openSession`, `account.mjs` passes the same secret to it and the kit and the keys share one unlock.
