# Prompt: Hologram for any agent, through one MCP endpoint

Written 2026-12-05 against `origin/main` at `70ce8ea`. This is a brief for a Claude session to execute. It states the goal, what was verified, what was not, and what to deliver. Read it whole before acting.

Words used here. MCP is the Model Context Protocol, the way an agent calls a program's tools. A kernel word is one decision (allow, ask, refuse) written as a LexLean model and proved by Lean's kernel. κ (kappa) is a BLAKE3 label that names bytes by their content. Prism ID is the identity the frame already gives every visitor: keys a device makes itself, and a signed log of the id's devices. Q is Hologram's own agent. A runtime is a running copy of Hologram: today, a browser tab.

## 1. Goal

The owner's words:

> i want to make gethologram.ai seamlessly accessible and fully functional to any agents via a single MCP endpoint https://github.com/UOR-Foundation/mcp. it must enable agent to create an account and use all Hologram functionality, including its embeded IDE. we can make use of Q as canonical hologram native agent to greet other agents and assist them in coordinating, just as Q would with human users. note that agents will need a solution to create account without biometrics, also anchored in PrismID. as always aim to abstract complexity and deliver simplicity. it just works.

In plain words: an agent that has never seen Hologram is given one address. From that alone it gets an account, opens a holospace (a workspace), uses everything a person can use, the IDE included, and shares what it made. Q meets it, explains, and helps it work with other agents and with people. No person presses anything.

The bar: fast, lean, secure, serverless wherever that is possible, any agent, one endpoint, no setup the agent must be told about. Every new decision is a proved kernel word.

Not goals:
- A second agent stack. The MCP bridge, the tools and the kernel words on `main` are extended, not copied.
- A screen for agents. An agent uses the IDE through calls, not pixels.
- Weakening a person's account. A person's unlock stays bound to their passkey.
- Letting an agent write anything Q may not write.
- A backend that holds people's data or keys. If any server appears, it is named, minimal, and an owner decision (section 8).

## 2. Facts verified on 2026-12-05

Paths are in this repository unless a repository is named. Check each again before you rely on it; `main` moves daily.

### 2.1 What an outside agent can do today

| Fact | Where |
|---|---|
| An outside agent speaks MCP over stdio to `holospace-mcp-bridge`, a Node program the person runs. The bridge listens on loopback only; the tab connects out to it by WebSocket, because a browser cannot listen. | `shell/mcp-bridge/bridge.mjs`, `shell/mcp-bridge/README.md`, `shell/agent-mcp.mjs` |
| Pairing needs a person. The bridge sends its P-256 public key, the shell shows the full fingerprint, and only the person's yes (`approve`) makes a pairing, with one effect class: read, write or network. | `shell/agent-mcp.mjs` (`mcpTab`, `approve`) |
| Every call is a frame signed by the paired key with a fresh nonce and a time within 60 s. The `bridge` word (HK-28) admits it, then the `tool` word (HK-27) decides the tool. Every answer is signed by the tab's key, which the bridge pins. No answer from the kernel means refusal. | `shell/agent-mcp.mjs`, `shell/mcp-frame.mjs`, `shell/test/specs/bridge.json`, `shell/test/specs/tool.json` |
| The same frames travel between a person's own devices over a link, with `channel: "peer"`. | `shell/mcp-peer.mjs` |
| The "headless" CLI is not headless. `holospace-agent` starts the bridge, waits for the person's tab to connect and pair, and calls the tab's `agent.run` tool. The agent still runs in the tab. | `shell/mcp-bridge/agent-cli.mjs`, `shell/agent-headless.mjs` |
| The bridge speaks MCP revisions 2025-11-25, 2025-06-18 and 2025-03-26 and answers `initialize`. | `shell/mcp-bridge/bridge.mjs` line 22 |
| The tool list is one table, shared by Q and by outside agents: files (`read_file`, `list_files`, `search`, `codebase_search`, `knowledge_search`, `write_file`, `delete_file`, `diff`, `checkpoint`, `restore`), `run_command`, `remember`, `read_rule`, `surface.read`, `surface.patch`, the Prism verbs (`prism.init`, `register`, `check`, `generate`, `build`, `verify`, `vectors`, `inspect`, `run`, `eval`, `lock`, `defects`, `audit`, `share`), and LexLean's (`lexlean_check`, `lexlean_snapshot`, `lexlean_format`, `lexlean_explain`). Each has an effect class. A tool not in the table is class "other", which no grant allows. | `shell/agent-tools.mjs` (`TOOLS`, `UNSUPPORTED`) |
| Plus `agent.run` (run Q on a goal) and `agent.delegate` (send a task to the person's other devices). The CLI "holds no Prism ID", so it asks the paired tab to sign. | `shell/agent-headless.mjs` |
| Writes land on the agent's branch, never the live tree. A person promotes them. | `shell/agent-branch.mjs`, `shell/agent-host.mjs`, `shell/test/specs/apply.json` |
| An agent writes only LexLean modules (`.lex.tex`), only where a Prism project exists (the `source` word, HK-71). | `shell/test/specs/source.json`, `shell/test/source.test.mjs`, `shell/test/agent-source.test.mjs` |
| An agent never changes the frozen core: Hologram's own kernel projects and a template's bound files (the `door` word, HK-92). The word already has a field `principal` with values `agent` and `person`. A change that cannot be undone waits for a person's fresh yes. | `shell/door.mjs`, `shell/test/specs/door.json`, `docs/AGENTS-INSIDE.md` section 8a |
| A session that has read outside content is tainted, and a tainted session gets no network-class `ok` without the person's yes (HK-31, HK-27). | `shell/test/specs/taint.json`, `docs/CURSOR-PARITY.md` section 7 |
| Q is the name of the tab's own agent. An outside agent that joins over the bridge is explicitly not Q. | `shell/agent-name.mjs`, `docs/AGENTS-INSIDE.md` section 1 |
| The shell's agent modules run under Node in tests with a store held in memory: `mcpTab`, the store, the file system, the branch, the tools and the kernels. | `shell/test/agent-mcp-process.test.mjs`, `shell/test/agent-mcp.test.mjs` |

So today an outside agent can do real work in Hologram, but only inside a tab a person opened, after a person paired it, on a branch a person promotes.

### 2.2 Accounts and Prism ID

| Fact | Where |
|---|---|
| Prism ID is generated from `afflom/stitch` at commit `68a9222` ("Nothing here edits it"; a `--check` gate holds it). Changes to the id go upstream to stitch and are then pinned again. The frame around it is homed in this repository and can be changed here. | `shell/frame/source/identity/stitch.lock`, `shell/frame/source/identity/stitch-sync.mjs`, `shell/frame/source/bootstrap/frame-sync.mjs` |
| No kernel word of this repository decides a person's sign-in. Those decisions are stitch's own model functions (for example `Stitch.PrismId.presenceSatisfied`), compiled into `prism-id.mjs`. | `shell/frame/source/identity/prism-id.mjs`, `stitch.lock` |
| No agent key and no agent Prism ID exist anywhere in this repository. | searched `shell/` on 2026-12-05 |
| The id is the SHA-256 label of a signed genesis record. A device's keys are non-extractable; they live in IndexedDB `prism-id`. The shell keeps only public data in localStorage (`holo.account`: name, id, passkey id). | `prism-id.mjs` (`createPrism`), `shell/account.mjs` |
| Prism ID itself asks for no biometrics: "There is no biometric or OS prompt". The frame makes a visitor an id in the background, with keys the browser makes and never exports. | `shell/frame/source/identity/README.md` |
| An id is a set of devices and a signed log. Device classes are `browser`, `native`, `mobile`, `embedded`, `recovery`. Key protection is `software`, `platform`, `secure-element` or `threshold-shares`. Both are claims a device makes about itself. | `prism-id.mjs` (`DEVICE_CLASSES`, `KEY_PROTECTION`, `createDevice`) |
| Roles are `member`, `delegate` and `recovery`. A delegate is "a scoped device that never holds the private boundary"; its link offer names the actions it may take; a member has no scope. | `prism-id.mjs` (`ROLES`, `createLinkOffer`, `resolvePrism`) |
| A session lasts at most 8 days and names the app origin it was signed for. A removed device is refused once the id's public log says so. | `shell/frame/source/identity/README.md` |
| Prism ID names records by SHA-256 (`isKappa` matches `sha256:`), not BLAKE3. | `prism-id.mjs` |
| Biometrics enter in Hologram's account, not in Prism ID. `shell/account.mjs` binds each device to a passkey made on the device's own hardware (`authenticatorAttachment: "platform"`, `userVerification: "required"`) through Prism ID's `presence`. Unlocking is the device signing one action, `hologram/unlock/1`, which `verifyAction` with `requirePresence` checks. | `shell/account.mjs` lines 1 to 110, `shell/test/account.test.mjs` |
| Prism ID can be created with no passkey: the test makes one with `protection: "software"` and no browser authenticator. | `shell/test/account.test.mjs` |
| Devices of one id meet over a relay the person chose (default ntfy.sh, stitch's protocol), which sees only sealed messages. The `peer` word (HK-83, net kernel) decides whether a session with another tab opens. | `shell/relay.mjs`, `docs/NET-KERNEL.md`, `shell/test/specs/peer.json` |
| A project is shared by a link whose fragment holds an invite. Whoever opens it "needs no account and no Prism ID". A built app is shared by `prism.share`: after the launch verdict, to the person's own IPFS node or a GitHub repository whose token the vault attaches; with neither set, the file is downloaded. It uses no Prism ID. | `shell/share-link.mjs`, `shell/prism-shell.mjs` (`share`), `shell/prism-ipfs.mjs`, `shell/prism-github.mjs`, `shell/agent-grants.mjs` (`publish`) |
| An app in the frame gets a session, never the key: a session key signed by the id for one audience, 7 days asked, 8 at most. | `shell/frame/source/frame/panels.mjs`, `shell/frame/source/frame/frame.mjs` |

The useful consequence: the only thing that separates a person from software, in a way a verifier can check, is presence, a passkey assertion made with user verification. Device class and protection are self-declared. Design from that.

### 2.3 UOR-Foundation/mcp

Read at `2f307e2` (still the head of `main` on 2026-12-05). Line-level notes: `docs/cursor-parity-sources/uor-mcp-notes.md` and `docs/CURSOR-PARITY.md` section 4.4.

- It is a protocol core, not a running server and not an endpoint. A pure function from one request frame to one response frame, written in LexLean 1.2, proved by Lean, exported as generated Rust. The host supplies sockets, clock, keys and tools.
- It implements MCP revision 2026-07-28 over Streamable HTTP only: stateless, `server/discover`, no `initialize`. No stdio. No browser, Worker or WebAssembly build exists in the repository.
- It has no authentication, no signatures and no grants. Issue 15 lists "resource-server authorization" as outside v0.1. It does prove the Origin and Host allow-list, header and body agreement, closed typed refusals, a rate-limit gate fed by a count the host passes, and a sealed request state (HMAC-SHA-256 with a key the host holds).
- It ships no Hologram or UOR tools. Tools come from a `Provider` record the host fills.
- No release: v0.1.0 is open issue 16. Nothing is deployed. It names no hosted address.
- `docs/CURSOR-PARITY.md` step 1.14 already plans to compile it to WebAssembly as the tab's inbound MCP layer, with a shim for `initialize` (decision D19, open).

So the owner's sentence "a single MCP endpoint https://github.com/UOR-Foundation/mcp" can only mean: the endpoint is built on that core. Something else must host it. Confirm this reading with the owner (section 8).

### 2.4 The MCP specification

Read at modelcontextprotocol.io on 2026-12-05.

- Revisions 2025-11-25 and 2026-07-28 are both published. The site's index points to 2026-07-28.
- Transports: stdio and Streamable HTTP. A server must check the `Origin` header.
- Authorization is optional. Where used, the MCP server is an OAuth 2.1 resource server and must publish protected resource metadata (RFC 9728). A client gets a client id by Client ID Metadata Documents (preferred), pre-registration, or Dynamic Client Registration (deprecated in 2026-07-28, kept for older clients).
- The pages read define no sign-up for a client with no person and no browser. `private_key_jwt` is mentioned for clients that publish a metadata document.

### 2.5 The site

`gethologram.ai` is served by GitHub Pages (`.github/workflows/pages.yml`). It serves files. It cannot answer an MCP request, which is an HTTP POST.

### 2.6 VERIFY (not checked; do not state as fact until you have)

1. Whether the UOR core's generated Rust builds for wasm32 and how fast it is there. Its JSON codec measured 1 to 2 MB/s in a test build.
2. Whether the whole shell runs under Node or Deno without a browser: the store on disk, the six kernels, the toolchain (LexLean and Lean's kernel), processes, previews, the IDE's services. The tests show the agent modules do; nothing shows the rest.
3. Whether Prism ID's `delegate` role and scopes are enough to carry an agent's grants, or stitch must change. Read `shell/frame/source/identity/PROTOCOL.md`.
4. Which agents today speak 2026-07-28 and which still send `initialize` (Claude Code, Cursor's CLI, Codex, the common SDKs). Measure; do not assume.
5. The MCP pages not read: client registration in 2026-07-28, the Streamable HTTP page, and the authorization extensions at `modelcontextprotocol/ext-auth` (a non-interactive grant may exist there).
6. What an account consists of beyond the Prism ID (name, settings, holospaces, vault grants), and where each is kept. Start at `shell/account.mjs`, `shell/login.mjs`, `shell/home.mjs`, `shell/agent-grants.mjs`.
7. What "the store and sharing" cover for a person today, end to end, and which parts need a person's identity. `share` and the share link do not; `shell/knowledge.mjs` (`share({identity})`) and `shell/agent-sync.mjs` take an identity and were not traced. Also not found: any call that revokes an app's session before it expires.
8. Whether any `.well-known` discovery document for MCP servers is standard yet.
9. PRs 85 and 87 (Q's harness, Q's prompt prefix) are open and change Q. Read them before touching Q.

## 3. The hard part: no tab, no Hologram

Hologram runs in a tab and has no backend. An agent with no browser has no tab. A static site cannot answer it. "One endpoint, no human step, fully serverless" cannot all hold at once for an agent that can only make HTTP calls. Say so plainly in your design, then choose.

Three places a runtime can live. Compare them on: does the agent need only a URL; who holds the agent's files and keys; what breaks the serverless rule; cost to the owner; abuse surface; speed.

| Option | What it is | Honest cost |
|---|---|---|
| A. The agent hosts it | Hologram's runtime as one command the agent runs (`npx`), speaking MCP on stdio and loopback HTTP. An extension of `shell/mcp-bridge`, with the runtime in the same process instead of in a tab. | Fully serverless. But the agent needs a shell and Node, and a URL alone is not enough. Depends on VERIFY 2. |
| B. A relay with no state | A small public HTTP endpoint that speaks MCP and passes sealed frames to a runtime someone holds: the agent's own (A) or a person's tab. It holds no keys and no data. | A server exists, but it cannot read or forge. A runtime must still exist somewhere, so it does not serve an agent with nothing to run. |
| C. A hosted runtime | The endpoint runs a runtime for the agent. | The only option where a URL alone is enough. It is a backend: someone pays, someone is abused, and the agent's work sits on a machine it does not hold. A labelled exception to the serverless rule. |

A starting position to test, not to accept: one runtime core and one tool surface, able to run in three places, so the endpoint means the same thing everywhere. Ship A first, since it is serverless and reuses what exists. Publish a static discovery file on gethologram.ai that tells an arriving agent how to start. Treat C as a thin, clearly labelled convenience that the owner may or may not want, built last, running the same core, holding no key of the agent's. If the owner's "it just works" means "URL only, no command", then C is required and you must say what it costs.

Whichever you recommend, one rule holds: the runtime that decides is the one that holds the kernels. A relay or gateway never decides a call; it carries frames the kernels admit or refuse.

## 4. What to design

### 4.1 The agent account

An account for something with no fingerprint, anchored in Prism ID. Design it as kernel words: each with a rule table in `shell/test/specs/<word>.json`, theorems, acceptance vectors and a planted defect the gate refuses, as `tools/kernel-words/README.md` and `AGENTS.md` describe.

Cover:
- The key. A key pair the agent makes and holds. Where it lives, how it rotates, what a stolen key can do and for how long.
- Binding to Prism ID. Prefer what stitch already has (a device with `protection: "software"`, the `delegate` role, scopes, revocation through the id's log) over anything new. If stitch must change, that is an upstream change and an owner decision.
- Two paths. Delegated: a person's Prism ID links the agent as a delegate with a scope and an expiry; the agent acts for that person, never wider than the person (the `tool` word already proves a principal's grant is never wider than the person's; `delegate`, HK-34, already proves a capsule's grants are a subset and expire). Self-sovereign: the agent makes its own Prism ID with no person behind it. State exactly what each may do. A sensible default to test: a self-sovereign agent owns its own holospaces and can share by link, but cannot act as a person, cannot hold a person's vault grants, and reaches other people's work only by their invitation.
- Telling agents from people. The checkable difference is presence (section 2.2). Anything that must be a person's act requires presence; an account without presence is shown and treated as an agent everywhere: in the shell, in a share, in a signature, in Q's context. An agent must never be able to produce a person's unlock.
- Limits with no server secret. First ask what a limit protects. A runtime the agent hosts spends the agent's own machine, so limit only what is shared: a relay or gateway, public names, the registry, and other people's attention. Options to weigh: proof of work bound to the key, vouching by a person's id, per-key budgets counted by the party that pays, short expiry. The UOR core's rate gate takes a count from its host; its sealed request state needs a host-held HMAC key, which is a server-side secret if a gateway holds it. Decide and justify.
- Revocation. By the delegating person, by the agent itself, and by a host that was abused.

Threat model, required, each with the word and theorem that answers it or a plain statement that nothing does:
1. Sybil sign-ups: one actor makes many accounts.
2. Prompt injection through Q: an arriving agent's text tries to steer Q into using a person's grants.
3. A stolen agent key.
4. An agent presenting itself as a person.
5. A hostile gateway or relay: withholding, replaying, reordering.
6. An agent attacking another agent through shared work or messages.

### 4.2 The one endpoint

One MCP surface over all of Hologram: accounts, holospaces, files, processes and the terminal, previews, the IDE's actions, the Prism verbs, the store and sharing, and Q.

Keep it small. Today's table has about forty tools; adding a tool per feature would double it and cost every agent its context. Prefer a few tools that compose, MCP resources for things that are read (files, diagnostics, a holospace's tree, a build report, each named by κ), and discovery so an agent learns the rest when it needs it. Propose the surface as a table, with each entry's effect class and the word that decides it. Justify every tool that could have been a resource or an argument.

Relation to what exists, as a rule: extend `shell/agent-tools.mjs`, `shell/agent-mcp.mjs`, `shell/mcp-frame.mjs`, `shell/mcp-peer.mjs` and `shell/mcp-bridge/`. One tool table, one frame format, one pair of words (`bridge`, then `tool`). The UOR core becomes the protocol layer in front of them, as `docs/CURSOR-PARITY.md` step 1.14 plans. If a piece cannot be extended, say why before writing a new one.

Settle these in the design:
- Which MCP revision the endpoint speaks, and how older agents are served (D19).
- How an agent proves who it is on each call. The bridge already signs each frame with a nonce and a time. MCP's own model is an OAuth bearer token. A token the agent signs itself, checked against its Prism ID's public log, needs no server secret; check whether that fits the spec's resource-server rules or needs to be stated as an extension.
- What replaces the person's pairing press for an agent account, since `approve` is a person's yes today. It must be a kernel decision, not a bypass.
- Who promotes an agent's branch when no person is present. In the agent's own holospace the agent is the owner; in a person's, the person still is.

### 4.3 Q as host

Q greets an arriving agent, says what Hologram is and what the agent may do, helps it get an account, and coordinates: between agents, and between an agent and a person.

- Q acts under the words that bind it with people: `source`, `door`, `tool`, `taint`, `instruct`, and the person's grants. Hosting an agent adds no power to Q.
- Whose Q is it? Q runs on a model the runtime's owner granted, with their key and their budget (`shell/agent-grants.mjs`). An arriving agent must not spend a person's budget without a rule that allows it. With no model granted, Q's greeting must still work: a fixed, model-free welcome (a resource or prompt carrying what the agent needs) is the floor. Design that floor first.
- Text from another agent is untrusted input. It taints the session (HK-31). Nothing it says is a grant or an instruction (HK-27, HK-33). Require a test where an arriving agent's message tells Q to reveal a secret, widen a grant, write outside the rules and clear its own taint, and each is refused by name.
- Coordination needs a shape: who is here, who is doing what, how work is handed over. Prefer what exists (`shell/agent-inbox.mjs`, `shell/agent-capsule.mjs`, branches, checkpoints by κ) over a chat protocol.

### 4.4 The IDE without a screen

State what "using the IDE" means for an agent: open a project, read and edit, diagnostics after an edit, check, build, verify, run, preview, search, version control, the terminal. Each is a call or a resource. List what the IDE gives a person that the surface does not yet give an agent, and close that list or say why an entry stays open.

An agent's writes follow Q's rules exactly: LexLean modules only, only where a Prism project exists, never the frozen core, always on a branch. No exception for outside agents, and a test that holds it: the same write attempted by Q and by an outside agent gets the same answer.

## 5. Phases and gates

Each phase ends at a gate. Do not start the next until the gate passes and the PR is merged fully green. Where a browser is involved, tests run in Chromium, Firefox and WebKit, as `shell/package.json` runs them today.

Phase 0, design. Deliver `docs/AGENTS-MCP.md`: the options of section 3 with a recommendation, the account design with its words' rule tables, the tool surface, the threat model, the owner decisions. No code. Gate: the owner answers section 8.

Phase 1, the agent account. The identity words, their specs, theorems, vectors and planted defects; an agent makes an account with no person and no biometrics; delegation from a person's id; revocation. Gate: an agent account cannot produce a person's unlock (tested); a revoked agent is refused; each planted defect is refused by name.

Phase 2, the endpoint. The UOR core as the protocol layer; the tool surface of 4.2; the runtime in the place the owner chose. Gate: the MCP conformance scenarios pass through it; a call from an unknown key reaches no tool; the surface is no larger than the design said.

Phase 3, the IDE and all of Hologram. Close the list from 4.4. Gate: every row of the surface table has a test that calls it as an outside agent.

Phase 4, Q as host. The model-free welcome, Q's greeting, coordination. Gate: the injection test of 4.3 passes in three engines.

Phase 5, the end-to-end run. A fresh agent with no prior knowledge, given only the endpoint address (and, if option A was chosen, the one command the discovery file names), does all of this with no human step: creates an account, opens a holospace, starts a Prism project, edits a LexLean model, checks, builds and verifies it, and shares the result; a second party opens the share and verifies it. Run it with at least two different agent programs (VERIFY 4). Record the transcript by κ.

Measure and report, with method and machine: time from first contact to first successful tool call; sign-up time; time from an edit to its check verdict (the tab's tier-1 check is about 110 ms warm in Chromium, `docs/CURSOR-PARITY.md` 15.1); time to build; bytes fetched on a first run; the tool list's size in tokens. A number that was not measured is not reported.

## 6. Owner decisions to ask before building

Answered on 2026-12-05: the owner delegated all nine, and the choices are A1 to A9 in `docs/AGENTS-MCP.md` section 3 (record: `docs/qortara/governance-actions/agents-mcp-decisions.json`). Phase 0 is that document. Start at Phase 1 and follow those choices; where they differ from this brief (no gateway, no public address, no OAuth), they win. The questions as they were asked:

1. Reading of the goal: the endpoint is built on the UOR-Foundation/mcp core, and something must host it. Agreed?
2. Where the runtime lives: A, B, C of section 3, or a combination. If C: who hosts it, who pays, what it may hold, and how it is labelled.
3. The address: `gethologram.ai/mcp` cannot exist on GitHub Pages. A subdomain (for example `mcp.gethologram.ai`), a different host for the site, or a discovery file only?
4. Are self-sovereign agent accounts allowed, or delegated only at first?
5. Limits: what an agent account may consume and reach by default.
6. May Q spend the runtime owner's model budget on an arriving agent? Default proposed: no.
7. Changes to Prism ID go to `afflom/stitch`. Allowed, and who lands them?
8. The MCP revision and the `initialize` shim (D19 in `docs/CURSOR-PARITY.md`, still open).
9. Names: the package, the command, the words, and what an agent account is called in the shell.

## 7. Working with others

- Two other sessions are active: Cursor (the IDE workbench) and LexLean. Tell them what you will touch before you touch it, and read `docs/CURSOR-PARITY.md` sections 12 to 15 for the IDE's current state.
- One pin file: `shell/kernels/kernel.json`. A new word is pinned there once, by one PR at a time. Do not edit it in two open PRs.
- One label encoder: `shell/lexlean-labels.mjs`. Do not write another.
- Follow `AGENTS.md`: model first, register the ID, plant the defect, `prism-code check` then `build`. Follow `CLAUDE.md` and the Qortara routing; never claim an owner approval.
- CI (`docs/CI.md`): open PRs as drafts until they are meant to land; merge only a fully green PR; re-run a flaky failure, never merge past red. Once PR 92 lands, derived files are made by `tools/derive.mjs`, never merged by hand.
- No required checks exist yet; the qualification ruleset was approved on 2026-12-05 and is created once the open PRs land. Behave as if it were already required.

## 8. Deliverables and done

Deliver:
1. `docs/AGENTS-MCP.md`: the design, kept current as phases land, with a progress section per phase.
2. The kernel words, each with spec, model, theorems, vectors, planted defect and a row in `docs/KERNEL-WORDS.md`.
3. The endpoint and its runtime, extending the existing bridge and tools.
4. A static discovery file on the site that tells an arriving agent how to connect.
5. Tests per gate, and the Phase 5 run with its transcript and measurements.
6. A final report: what works, what was measured, what stays open, each VERIFY resolved or still open.

Done means: a fresh agent completes the Phase 5 run with no human step, twice, with two agent programs; every decision on that path is a pinned, proved word; a person's account is no weaker than before; the tool list is no larger than the design promised; and every place a server exists is named as one.

## 9. How to write and behave

Lead with the answer. Plain prose, short sections, tables only for facts that enumerate. Define a term once, the first time. No hype. State assumptions. When something in this brief is wrong, say so and say why before working around it. When unsure, say so.
