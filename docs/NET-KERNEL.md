# The net kernel and the link: what Phase 1 built

2026-12-03. Phase 1 of `holo-build-verdant-networking-prompt.md`, in part. The study behind it is `docs/VERDANT-NETWORKING-STUDY.md`. This page says what exists, what was measured, and what Phase 1 still owes.

## Answer

One session between two of a person's tabs now carries objects asked for by BLAKE3 label and byte streams to a named port, every frame held to its label before use, and every decision about it is a word of a proved kernel. A project offered on one device opens on another by its label, each file fetched when first read. Two IDE commands reach it. Adding a device is still the frame's own link and QR code.

## Decisions taken (the owner's, 2026-12-03)

Given by the owner in the session that built this, recorded as stated, not through the Qortara runtime.

| | Decision |
|---|---|
| Q1 | A STUN server is used only when a path on the same network did not open, with a line saying so. |
| Q3 | The words live in a new on-demand kernel, `net/`. |
| Q4 | ntfy.sh stays the default meeting point. Superseded 2026-12-06, below. |

2026-12-06, the owner, in a Claude Code session ("Host our own relay", aiming at "100% vendor free"), recorded as stated, not through the Qortara runtime: Hologram hosts its own relay and STUN server, `relay.gethologram.ai` (`deploy/relay`: open-source ntfy, coturn STUN-only, Caddy). `PRISM_RELAY`, `RELAY_DEFAULT` and `STUN_DEFAULT` name it; `index.html` and `space.html` admit it in place of `https://ntfy.sh`. A person who chose ntfy.sh by hand must choose again, since the page policy no longer admits it.

## What is proved

`net/` is a fifth template-contract workspace: four words, 38 theorems, 63 acceptance vectors, built by `prism-code@0.11.14`. Its holo is 1,238,034 bytes (94,891 gzipped), pinned in `shell/kernels/kernel.json` as an on-demand kernel and opened when one of its words is first asked.

| ID | Word | Decides | Theorems |
|---|---|---|---|
| HK-83 | `peer` | whether a session with another tab is opened | 12 |
| HK-84 | `carry` | whether frames go directly, through the relay labelled relayed, or nowhere; the only control on STUN | 10 |
| HK-85 | `serve` | what a request over a session is given | 7 |
| HK-86 | `flow` | whether an arriving frame of a stream is used, held or refused | 9 |

The rule tables are `shell/test/specs/{peer,carry,serve,flow}.json`, written by `tools/kernel-words/net_specs.py` (which checks every guarantee on every request before writing) and assembled by `net_kernel.py`. `shell/test/kernels.test.mjs` holds the built holo to each table on every request (576, 192, 144 and 64).

`flow` was not in the study. It was added for the owner's aim of streams that verify themselves: it is the word asked for every frame. `reach`, the study's HK-86, moves to HK-87 and is Phase 3's.

Two changes from the study's tables: `carry` gained the field `tried`, so "only when needed" is a theorem (`never when path is reflexive and tried is no then direct`), and `peer` gained `never when party is stranger then ask`.

### Planted defects

Each word's named rule was made to give the forbidden answer, the model rendered again with its proofs untouched, and `prism-code check` run in `net/`. All four were refused with exit 1, then restored to 38 of 38.

| Word | Rule made wrong | Refused as |
|---|---|---|
| `peer` | "when proof is none then refuse" answers `open` | `contract.theorem-unproved`, `proof.rejected`: `peerInv003Holds` and seven more |
| `carry` | "when sealed is no then refuse" answers `relayed` | `carryInv004Holds`, `carryInv005Holds` |
| `serve` | "when within is no then refuse" answers `give` | `serveInv003Holds` to `006` |
| `flow` | "when body is differs then refuse" answers `use` | `flowInv001Holds`, `005` to `008` |

For `peer`, `serve` and `flow` the prover also refused theorems the defect leaves true. Its search is incomplete, as `TEMPLATE-VERIFICATION.md` already records; the defect is still caught by the theorem it breaks.

## What runs

| File | What it is |
|---|---|
| `shell/net-kernel.mjs` | Puts facts in the kernel's order and reads its answer. An answer once given is kept, since the judge is pure, so a stream's frames cost a lookup, not a call. A kernel that cannot be asked answers `invalid`, which is a refusal. |
| `shell/kappa-stream.mjs` | A self-verifying stream, `holospace/stream/1`: frames of an 80-byte head and a body. The head names the BLAKE3 of its body and of the head before it, back to the stream's opening record. The reader computes five facts per frame and asks `flow`. |
| `shell/link.mjs` | The link: `want(label)` and `open(port)` over a pipe. Everything that crosses is a frame of a stream. It asks `serve` before answering and `flow` for every frame, and the admission kernel for every whole object. |
| `shell/device-sync.mjs` | Now asks `peer` for every signal (with what the check found as its facts), `carry` before a direct path, before a STUN server and before the relay, and `serve` before answering. It opens a second data channel for the link, and gains `want(label)` and `linkTo(device)`. With no kernel, nothing opens. |
| `shell/open-elsewhere.mjs` | Open on another device, as a library: one signed object is pushed; the file list and each file come when asked for. |

What a stream's chain does not prove is who sent a frame: anyone who saw head n can write head n+1. That is the session's to give (a data channel whose DTLS fingerprint the device signed), and it reaches the kernel as the `origin` fact.

## What was measured

One Windows desktop, 2026-12-03. Each figure is one run unless it says otherwise.

| What | Figure | Where |
|---|---|---|
| A kernel decision by `flow`, after the first | 0 new kernel asks over 1,120 frames | Node, `test/link.test.mjs` |
| Stream written | 656 MB/s | Node, 64 MB, memory |
| Stream verified by the reader | 957 MB/s | Node, 64 MB, memory |
| BLAKE3 of the same bytes in one call | 1,381 MB/s | Node |
| 4 MiB asked for by label between two tabs | 1.7 MB/s for the first object in an earlier run, which includes the first asks of the kernel; 23.4 MB/s for the second | Chromium, real WebRTC on loopback |
| The same | 5.8 then 6.6 MB/s | Firefox, real WebRTC on loopback |
| The same | not run: Playwright's WebKit on Windows has no WebRTC, so both devices use the relay | WebKit |
| Offer of a 41-file project to the first file read on the other device | 31 ms | Node, both ends in one process, stand-in for WebRTC |

So verifying is not the limit: the reader checks about forty times faster than Chromium's data channel carried on loopback. The limit is the channel. No network was involved in any figure, and none is a figure for two machines.

## Tests

- `shell/test/link.test.mjs`, 11: streams (in order, out of order, altered, off the chain, used twice, from elsewhere, over budget, not a frame), objects (given, refused by `serve` for a secret, a local object, a guest beyond the share, a party never admitted), bytes changed on the way, an object that is not its label, a port shared and not shared, a frame forged into a live stream, throughput.
- `shell/test/device-link.test.mjs`, 9: an object asked for over the direct path with nothing on the relay; a setting refused on the link and over the relay; an object over the relay; a STUN server named only on the second try and never when none is set; no kernel, relay off and a local holospace each sending nothing; a project opened by label with one file fetched of forty-one; an offer another person signed not listed.
- `shell/test/devices.browser.test.mjs`, extended: in Chromium and Firefox the second device keeps 4 MiB, the first asks for it by label and gets it over the link with no request to the relay. Passes in Chromium, Firefox and WebKit; in WebKit the link part does not run.
- `shell/test/relay.test.mjs`: one expectation changed. A stranger's signal is now refused with the kernel's answer beside the check's code.

## Cost

- A first visit: the net kernel's holo is among the files the service worker keeps at install, as every kernel's is, so 1.24 MB (95 KB gzipped) is fetched in the background. Nothing opens it until a word is asked.
- The page's own modules grew by about 3.7 KB gzipped (`device-sync.mjs` 6,790 to 9,749; `space.mjs`, `relay.mjs`, `kernel.mjs` the rest). The link, its streams and the asker (9.5 KB gzipped together) are loaded when device sync starts and are listed as later files in `precache.json`. So "zero bytes on a first visit" is not met: it is about 3.7 KB in the page and 95 KB in the background.
- The page policy: narrower by one source. `wss://ntfy.sh` left `connect-src`; nothing was added.

## Finished since the first cut (2026-12-03, later the same day)

| Owed | Now |
|---|---|
| The interface | Two IDE commands, "Holospace: Open on Another Device" and "Holospace: Open from Another Device" (`ide-extension/`, `ide-bridge.mjs` calls `ai.devices`, `ai.openElsewhere`, `ai.projects`, `ai.openProject`). A device is named "direct" or "relayed". A project opens in a folder of its own on the agent's branch, never over one that is there. The devices panel has a checkbox for asking a STUN server and says which one. Adding a device is still the frame's own link and QR code. |
| Trickle | A description is sent as soon as it is made and each candidate after it, signed as every signal is (a fourth signal type, `candidate`). Nothing waits for gathering. |
| The fallback | 4 s (was 10 s). With a STUN server allowed, the same network gets 1.5 s first. |
| Budgets in the page | Measured in `test/devices.browser.test.mjs`, below. |
| Agents' transfers | The agent inbox pulls by label what a task, result or session names and this device lacks. What is sent is still pushed too, on purpose: a device closed when it was sent must find it on the relay. |
| One constructor | `test/device-link.test.mjs` scans the shell: only `device-sync.mjs` names `RTCPeerConnection`, in one place. |

Measured in the page, same machine, loopback, median of five (one run of the test):

| | Chromium | Firefox | WebKit | Target |
|---|---|---|---|---|
| Connect to a linked device, from sync started again to the direct path open (a second run, after the relay moved to server-sent events: 344 and 732 ms) | 253 ms | 664 ms | no WebRTC in Playwright's build | 1,000 ms |
| A 4 KiB object asked for by label, asked to kept | 14 ms | 69 ms | not run | 1,000 ms for a first file |
| No route: both devices say "relayed", from sync started again on both, one after the other | 4,869 ms | 1,090 ms | 1,651 ms | 4,000 ms from one device's start |
| 4 MiB by label, second object | 17.5 MB/s | 5.4 MB/s | not run | none set |

The fallback figure is not the budget's measure: it starts when the first of two devices is restarted, and Chromium's 4.9 s holds the second device's restart inside it. It is not shown to be under 4 s.

## What Phase 1 still owes

1. Done on the owner's word (2026-12-03, "Yes, allow it", given in the session, not through the Qortara runtime): the relay is listened to by server-sent events. `frame/source/frame/panels.mjs` hands stitch's `createRelayBus` a `RelayEvents` in place of a WebSocket; the vendored identity is untouched and still matches its lock; `frame.lock` was rewritten by `frame-sync.mjs --lock` and checks. `space.html`'s `connect-src` lost `wss://ntfy.sh` and gained nothing, so the policy is narrower, and any https address the person names can now be a relay. Held in Chromium, Firefox and WebKit by `test/devices.browser.test.mjs`, whose relay stub now serves `/sse`; not tried against ntfy.sh itself.
2. The first file of a project, measured in a page. It is measured in Node only (31 ms); the page figure above is one object, not a project's list and first file.
3. A fallback figure measured from one device's start.
4. The project opened on another device is fetched whole into its folder, since a workspace's files are read synchronously. The library fetches on first read; the IDE does not yet.
5. Capsules still push every blob as well as being pulled.
6. Objects larger than 4 MiB over the relay, and a piece table so a large object can come from several devices.
7. Safari, and any phone. Untested. Playwright's WebKit on Windows has no WebRTC, so no link figure exists for WebKit at all.
8. The full browser suite was not run here, only `devices.browser.test.mjs` and `csp.browser.test.mjs`.

Phase 3 follows Phase 2 below.

## Phase 2: streams (2026-12-03)

A server running in one tab is usable from the person's other device. No new word was needed: `serve` (HK-85) decides whether a stream to a port is answered, `flow` (HK-86) every frame of it, and `bridge` (HK-28) an outside agent's call, as before.

Q5 (one click, or a yes per device) was not put to the owner. It is built as the act itself: a port is shared while it is in the page's map of shared ports and not a moment longer, with every device of the person's. A yes per device would be one more fact for `serve`'s `within`.

| File | What it is |
|---|---|
| `shell/port-share.mjs` | `sharePort(ports, port, access)` puts a port's two faces among the streams a tab answers: `http.<port>`, one stream per request, and `tcp.<port>`, a connection (a page's WebSocket, so hot reload). `remotePorts(link)` gives another tab the same `fetchPort` and `connectPort` a preview host takes, each call a stream. `preview-host.mjs`, the preview site and its service worker are unchanged; only who answers changed. |
| `shell/api.mjs` | `container.shareWith(ports)` shares every port the container listens on, now and as each opens, and stops when its server ends. `portAccess()` is what it shares. |
| `shell/mcp-peer.mjs` | An outside agent beside one device drives the work held on another: the tab with the work shares the port `mcp`, the tab beside the bridge program passes its signed frames through. The bridge word is asked with `channel` peer, a value it has had since it was written and nothing used. |
| `shell/agent-net.mjs` | The agent's network tools, three words it asks: `net.devices` (class read), `net.preview` and `net.share` (class network). The peer word is asked with `asker` agent and answers `ask`, so the last two leave a proposal and do nothing; only the person's accept runs the act. |
| `shell/space.mjs` | The page keeps the map of shared ports and gives it to device sync; `window.holospace.devices.ports` and `linkTo(device)`. |

Not the same origin on both devices, as the prompt had it: each device's preview host makes its own origin on the zone (`<its id>--<port>.<zone>`). The site and the service worker are the same pinned files.

### Measured

One Windows desktop, loopback, one run; medians are of five. The two pages are joined by a real WebRTC data channel in Chromium and Firefox, and by a BroadcastChannel in WebKit, since Playwright's WebKit on Windows has no WebRTC. So the WebKit column holds the streams, the preview and the kernel to their behaviour, not to a network path.

| | Chromium | Firefox | WebKit | Target |
|---|---|---|---|---|
| First page of a preview on the second device (HTML, stylesheet, script), from the frame's address set to its load | 383 ms | 158 ms | 619 ms | 500 ms |
| One request over the link alone | 2.4 ms | 5.0 ms | 47.0 ms | |
| A later request from the preview's page, through its service worker, the tab and the link | 2.0 ms | 11.0 ms | 63.0 ms | 30 ms over the same request made locally |
| A WebSocket message's round trip, page on the second device to the server on the first and back | 1 ms | 2 ms | 31 ms | 50 ms over local |

The local figures to compare against were not taken in the same run, so "over local" is not shown; `test/preview.browser.test.mjs` measured a local round trip of 1 to 19 ms earlier. WebKit misses the first-page target by 119 ms.

### Tests

- `test/port-share.test.mjs`, 6: a page, a POST, a status with no body, a 500 KB body, a server that fails (502 with the reason); a response's first part before its end; a port reached only while shared (503 with `net.serve` before, after, and for another port); a guest refused a port that takes writes; a connection both ways that closes when the server does; a request altered on the way never reaching the server.
- `test/preview-remote.browser.test.mjs`, 3 engines: the cases of `test/preview.browser.test.mjs` across two pages, plus a WebSocket, plus the share ending.
- `test/mcp-peer.test.mjs`, 3: list, read and write on the branch from the other device with the live tree untouched and every call asked as `peer`; an endpoint not shared, ended, or unpaired; a channel the word does not know.
- `test/agent-net.test.mjs`, 4: the tools listed; proposals left and nothing shared; accept runs the act and a dismissed proposal never runs; a grant short of network refused; a local holospace refused.
- `test/agent-injection.test.mjs` still passes.

### What Phase 2 still owes

1. An IDE command for "Open preview on another device". The library does it; the IDE page does not run containers with preview zones, and the default zone is empty until D2's domain is named. Until then it is reached through `@holospace/api` and the page's `devices`.
2. The two devices in the browser test are joined by the test, not by device sync: the kernel's `peer` and `carry` are not in that path. The stream, the preview and `serve` are. A test that pairs two Prism ID devices and previews across them is not written.
3. The agent's tools are not yet given to the page's agent, and its proposals have no place in the interface; `withNetTools`, `proposals.list()` and `accept` are the calls it would use.
4. The limits on streams per session and bytes per stream are the link's defaults (256 channels, no byte limit on a port's stream). A slow reader is held by the channel's own buffering; no test shows memory stays bounded.
5. "Over local" budgets, measured in one run beside the local figure.
6. Safari and phones.

## Phase 3: other people, and where a guest's connection goes (2026-12-03)

Decisions the owner gave in the session (recorded as stated, not through the Qortara runtime): Q8, a guest needs no Prism ID and no account; Q9, only open projects are shared; Q7, no way out to the internet for a guest for now.

### Share

`shell/share-link.mjs`. A link's fragment holds an invite: the tree's label, a name, a one-time secret, an expiry, and nothing else. An invite with any other field is refused before anything is contacted (`share.steer`), so a link never says where to go. From the secret both ends derive the relay topic (the relay sees a hash), the key that seals every message there, and the key that marks a session key as an invite holder's. The guest's key is made in its browser for the one session; its private half cannot be read out. The session is `device-sync.mjs`'s and the link's, unchanged, with the other end named a guest, so the kernel decides everything a guest gets:

- `peer` refuses a spent or expired invite, and any private or local holospace: no link is made for one.
- `serve` gives a guest only labels reachable from the shared tree, read only. An object a guest pushes is refused.
- `flow` judges every frame; admission keeps only what is its label.
- A request over the relay from anyone but the person's own devices is signed by the session's key and put to `peer`, so a second holder of the link cannot ask.

`update(live)` tells guests the tree's new head over a stream and they ask for what changed; `revoke()` ends it.

What the invite is and is not: it is the authority. Anyone it is passed to can use it, once, until it expires or is revoked. It does not say who they are, and the link carries no key of the sharer's (the prompt had one): the secret is what both ends prove. While a guest is relayed and not direct, a second holder of the same link who listens on the relay can read what the first is given, since both hold the key that seals the relay; they can open no session and ask for nothing. Only open projects are shared, so that is the link's own reach and no more. The guest's key is a non-extractable WebCrypto key in the page, not in the secret worker.

### Reach (HK-87)

The fifth word of the net kernel, 10 theorems; the kernel is now 48 theorems, 81 vectors, 1,501,758 bytes (111,132 gzipped). Planted defect: "when host is ungranted then refuse" made to answer `exit`; refused, `reachInv001Holds` to `003` and `010`; restored.

`shell/net-reach.mjs` gathers its five facts for a connection and acts: the container itself and the pinned mirror are answered here; `<name>.device.holospace` is carried as a stream to a port that device shared; any public host is refused with one registered sentence. The module names no exit, and a test reads its source to hold it to that. It is not yet wired into the Linux machine's network card (`machine-net.mjs`) or a container's sockets (`network.mjs`): what exists is the decision and the stream, tested with a listener behind a shared port.

### Tests

- `test/share-link.test.mjs`, 8: the invite's one form and the four fields that would steer; a guest opening it with one file fetched of thirty-one and the relay seeing only sealed text; nothing outside the tree, and a push refused; a second holder refused; a private or local holospace making no link and an expired link contacting no one; revoke; a change followed; the relayed path.
- `test/net-reach.test.mjs`, 4: a listener on another device reached by name; an unshared port and an absent device refused; itself and the mirror answered here; a public host refused with the registered words and no frame sent.
- `test/share.browser.test.mjs`, three engines, passing: two pages, the relay a BroadcastChannel between them carrying only sealed text, the direct path the engine's own WebRTC on loopback (none in Playwright's WebKit, which shows "relayed").

| One run, loopback, both pages on one machine | Chromium | Firefox | WebKit | Target |
|---|---|---|---|---|
| Link opened to the first file shown (41 files, one fetched) | 73 ms | 97 ms | 371 ms, relayed | 2,000 ms |
| A change at the sharer to the guest's view | 3 ms | 14 ms | not followed when relayed | 500 ms |

The kernels were already open on both pages when the link was opened, so these leave out opening the net kernel.

### What Phase 3 still owes

1. The interface: a Share button, the guest's read-only window, the list to revoke from. Sent to the session that owns the IDE's layout (the Cursor prompt) rather than chosen here.
2. Granted identities (D13) as a kept, revocable list: `party: granted` exists in the words; the list does not.
3. The guest's and the container's sockets wired to `reach`.
4. A real relay under a share: the tests use a relay in memory or between two pages. `relayTransport` (fetch and server-sent events) is written and has not run against ntfy.sh or a stub.
5. The share link's refusals are typed but not registered as public failures (Q11, with the Cursor prompt's Q18, unanswered).
6. The security review against the threat table, and a capture of what a relay sees.
7. Safari, phones, two real machines, two real networks.

## The interface, as agreed with the session that owns the IDE's layout (2026-12-03)

Cursor has no Share control and no guest window on record (`docs/cursor-parity-sources/cursor-ux.md`, pull request #34), so nothing here is "as Cursor": it is that session's recommendation, built as given. The owner has not decided it.

| What | Where |
|---|---|
| Share | Commands "Holospace: Share Project" and "Holospace: Stop Sharing", no key. The link is copied to the clipboard. One share at a time. Bridge calls `ai.share`, `ai.shareState`, `ai.shareUpdate`, `ai.shareStop`. |
| Status | An item at the status bar's far left, where an editor's remote indicator sits: a device or a share and "direct" or "relayed". Its menu ("Holospace: Devices and Sharing") holds the four acts. Bridge call `ai.network`. |
| An agent's proposal | The IDE's own approval card. `net.share` answers `ask`; the agent's loop asks through the panel (Run / Skip) and calls again with the person's consent for that call, which is the accept: the peer word is asked as the person and only then is it done. No second card. The page's agent is given the tools through `pageAgent({ wrap })`. |
| Open preview on another device | No command, on purpose: the IDE page runs no container with a preview zone and D2's domain is unnamed. `net.preview` is not offered to the page's agent for the same reason: a word that could only be refused is not shown. |
| Opening a project from another device | Put to the source word (HK-71) as the person's write before a file lands on the agent's branch; a project that carries a derived file (under `.prism/`) is refused. |

A fault found and fixed here: `open-elsewhere.mjs`, `share-link.mjs` and `agent-net.mjs` build on modules the site publishes only inside the agent's bundle, so loaded by themselves they would not have loaded on the published site. They are now exported from `agent-page.mjs` and loaded from its bundle. Pull requests #48 and #51 carry the fault for `open-elsewhere.mjs`; this branch is the fix.

### The guest's window

A share link opened by clicking it: `space.html#share=...` is a guest's window and opens no app (`space.mjs`, `guest`). One banner in one sentence, the files, the file chosen as text in a `<pre>`, the word "direct" or "relayed", and Leave. No field anywhere in it. The relay is the guest's own browser's setting, never the link's. What is shown is set as text, never as markup, so the page's Trusted Types hold without a new policy. A link that expired, would steer, was used, or cannot be reached is answered in one plain sentence each. Leaving empties the window and takes the link out of the address.

It is a plain viewer, not the editor: the session that owns the IDE's layout suggested "the same editor, read only", which would mean mounting Prism IDE over a read-only workspace. That is not done.

`test/guest.browser.test.mjs`, passing in Chromium, Firefox and WebKit: two browser contexts with storage of their own, a relay stub on loopback that answers as ntfy does and records what it is handed. So `relayTransport` (fetch and server-sent events) has now run against a relay-shaped server, under `space.html`'s own policy. The stub was handed only a hashed topic and sealed text. A second opening of the same link, and a link carrying a relay, are each refused, the second before anything is asked of any relay.

| One run, loopback | Chromium | Firefox | WebKit | Target |
|---|---|---|---|---|
| Link clicked to the first file shown, the page, frame and kernels loaded cold | 399 ms | 867 ms | 865 ms | |
| From the share being asked for to the file shown | 135 ms | 201 ms | 457 ms, relayed | 2,000 ms |

Still not built: the editor as the guest's window, a Share button in the agent-first home (that file is the other session's, on #52), and a card for a proposal left while the person was away. Not tried against ntfy.sh itself.
