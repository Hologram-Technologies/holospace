# Hologram for agents, over MCP

2026-12-05. Status: Phase 0 (design). Nothing here is built. The brief is `docs/prompts/HOLOGRAM-AGENTS-MCP-PROMPT.md`; its facts and its VERIFY list are not repeated.

The nine owner decisions were put to the owner (GitHub account `humuhumu33`) on 2026-12-05. The answer, in a Claude Code session: "proceed with optimal solution to below. make sure it aligns with prims and lexlean specs". So each choice below is Claude's, delegated in those words, recorded in `docs/qortara/governance-actions/agents-mcp-decisions.json` as stated and not verified by the Qortara runtime. The owner can overturn any of them.

## 1. Answer

Hologram reaches an agent the way Prism and LexLean already reach one: as one command the agent runs on its own machine, which fetches nothing it has not checked, starts no server of anyone's, and listens on loopback only. That command is a Hologram runtime (a running copy of Hologram) with the UOR MCP core in front of it. The agent's account is a Prism ID whose device key the agent holds, with no passkey. The site publishes a static file that tells an arriving agent the command.

What this does not do: an agent that can only make HTTP calls and cannot run a command is not served. Serving it needs a runtime on someone else's machine, which is a backend. That is left out on purpose (A2) and stays a separate decision.

## 2. Why this is the one that fits Prism and LexLean

Three things already in the specs decide it.

1. prism-code is "one dependency": Node 22 and `npx prism-code`. Every command runs in its own process, starts no server and sends nothing (the Prism skill, "What runs, and where").
2. A PrismPM-generated gateway listens on `127.0.0.1` only (PrismPM's PP2019). `UOR-Foundation/lexlean-mcp`, the one existing host of the UOR MCP core, is built on that rule (its `DEPLOYMENT.md`, DP-02) and has no authorization: the machine's own boundary is the boundary.
3. The UOR MCP core is a pure function. A tool is a function from its arguments and the outcomes of effects already performed to a result, a refusal, or a typed request for an effect (lexlean-mcp `GATEWAY.md`, "The core"). That request is where a kernel word is asked before anything happens.

A public endpoint that holds agents' work would break all three. A local one keeps them.

## 3. The decisions

| # | Question | Decided | Why |
|---|---|---|---|
| A1 | Is the endpoint built on the UOR core, with something hosting it? | Yes. The core is the protocol layer; the Hologram runtime is its host and supplies the tools. | The core has no host, tools or auth of its own (brief 2.3). |
| A2 | Where does the runtime live? | With whoever uses it. An agent runs it by one command; a person's tab stays a runtime as today. No hosted runtime and no public relay are built. | Section 2. It is the only option that is serverless, and it reuses the bridge on `main`. |
| A3 | The address | No public MCP address. `gethologram.ai` serves a static discovery file. The endpoint is stdio, and `http://127.0.0.1:<port>/mcp` for clients that speak HTTP. | The site is GitHub Pages and cannot answer a POST. PP2019. |
| A4 | Self-sovereign agent accounts | Allowed, for the agent's own holospaces. Acting in a person's holospace needs that person's delegation or their yes. | The agent's runtime is its own machine. Forbidding an account there protects nobody. |
| A5 | Default limits | None on the agent's own machine beyond the kernel words. A delegation carries a scope, an effect class (default read) and an expiry of at most 8 days. What is shared keeps the limits it has: the relay's admission budget, a person's yes. | A limit protects a shared thing. With no hosted service there is one shared thing, the relay, and stitch already budgets it. Sybil accounts cost only their maker. |
| A6 | May Q spend the runtime owner's model budget on an arriving agent? | No. In its own runtime an agent grants Q a model with its own key. In a person's tab, Q answers an agent with a model only on the person's yes for that task. The welcome needs no model. | D7 already says no AI before a grant. |
| A7 | Changes to Prism ID in `afflom/stitch` | None planned. A software-protected device, the `delegate` role, scopes and revocation exist. If Phase 1 finds a gap, it is an issue upstream and the owner lands it. | Least dependency. |
| A8 | MCP revision and `initialize` (closes D19) | The core answers 2026-07-28. The host also answers `initialize` for 2025-11-25, 2025-06-18 and 2025-03-26, as `shell/mcp-bridge/bridge.mjs` does today. The shim is the host's, never the core's, and goes when measured clients no longer need it. | The core is pinned byte for byte. Clients in use still send `initialize`. |
| A9 | Names | Command and package: `hologram-agent` (VERIFY: the npm name is free). Words: `account` and `arrive`. In the shell an account without a passkey is shown as "Agent", one with it as "Person". | One name per thing, as `prism-code` is. |

MCP's OAuth authorization is not used. The specification makes it optional, and a loopback endpoint has no remote client to authorize. Between runtimes, calls stay signed frames (section 5).

## 4. The agent account

An agent account is a Prism ID whose first device is made with `deviceClass: "native"`, `protection: "software"` and no `presence`. Its keys are kept in a file only the agent's user can read (as `~/.holospace/mcp-bridge-key.json` is today). Nothing else is new.

Telling it from a person: only presence can be checked, a passkey assertion made with user verification. So the rule is one line: no presence, not a person. An agent cannot make that assertion, so it cannot produce a person's unlock.

Two paths:
- Self-sovereign. The agent makes the id. It owns its holospaces, promotes its own branches there, and shares by link or `prism.share`.
- Delegated. A person links the agent's device to their own id as a `delegate`, with a scope and an expiry, approving with their passkey. The agent then acts in that person's holospaces, never wider than the scope, and its writes still land on a branch the person promotes.

What a stolen key gives: everything that agent account could do, until the id's log carries its removal. A delegation limits that to its scope and expiry. Software keys can be copied by anything running as the same user; this is stated, not solved.

### 4.1 Word `account`: whether an account act goes

Written as a rule table (`shell/test/specs/account.json`, schema `holospace/kernel-spec/1`), in the agent kernel. Draft; Phase 1 checks every guarantee on every request before it is rendered.

Fields: `act` (create, delegate, unlock, revoke); `kind` of the account acted on (person, agent); `presence` of the one who asks (verified, none); `signature` (valid, invalid); `by` (self, owner, other); `grant` (subset, wider, none); `expiry` (live, expired, none). Outcomes: go, refuse. Otherwise refuse.

| Rule | When | Then |
|---|---|---|
| 1 | signature is invalid | refuse |
| 2 | act is unlock and kind is agent | refuse |
| 3 | act is create and kind is person and presence is none | refuse |
| 4 | act is unlock and presence is none | refuse |
| 5 | act is delegate and grant is not subset | refuse |
| 6 | act is delegate and expiry is not live | refuse |
| 7 | act is delegate and by is owner and presence is verified | go |
| 8 | act is create and by is self | go |
| 9 | act is unlock and by is self | go |
| 10 | act is revoke and by is self or owner | go |

Theorems: never go with an invalid signature; never a person's account or unlock without presence; never an unlock for an agent; never a delegation wider than the delegator's grant, or without a live expiry, or without the owner's presence; revoke is never refused to the owner or to the account itself when signed. Planted defect: rule 3 answering go.

### 4.2 Word `arrive`: whether a key is paired with a runtime

Today only a person's press pairs a key (`approve` in `shell/agent-mcp.mjs`). This word decides the cases where no press is needed, and keeps the press where it is.

Fields: `party` (owner: a device of the id that owns the runtime; delegate; agent: a valid account unrelated to the owner; stranger); `proof` (valid, invalid, none: a signature over the runtime's challenge, checked against the id's log); `revoked` (no, yes); `scope` (within, beyond); `consent` (none, fresh). Outcomes: pair, ask, refuse. Otherwise refuse.

| Rule | When | Then |
|---|---|---|
| 1 | proof is not valid | refuse |
| 2 | revoked is yes | refuse |
| 3 | party is stranger | refuse |
| 4 | party is owner | pair |
| 5 | party is delegate and scope is beyond | refuse |
| 6 | party is delegate | pair |
| 7 | party is agent and consent is fresh | pair |
| 8 | party is agent | ask |

Theorems: never pair without valid proof; never pair a revoked key or a stranger; never pair a delegate beyond its scope; never pair an unrelated agent without the person's fresh yes. Planted defect: rule 5 answering pair.

After pairing nothing changes: `bridge` (HK-28) admits each call, then `tool` (HK-27) decides it. The loopback endpoint is the `loopback` channel `bridge` already knows.

Numbers (HK-93 and after) are taken when the words land; PRs 85 and 87 may take some first.

### 4.3 Threats

| Threat | Answer |
|---|---|
| Many accounts by one actor | They spend only their maker's machine. Reaching a person needs that person's yes (`arrive` rule 8, `peer`). The relay's budget is stitch's. |
| An arriving agent's text steers Q | Its text is outside content: the session is tainted (`taint`), nothing it says is a grant (`tool`), a memory needs a yes (`instruct`), a secret is never revealed to it (`secret`). Tested in Phase 4. |
| A stolen agent key | Bounded by scope and expiry when delegated; ended by removal in the id's log. Not prevented. |
| An agent posing as a person | `account` rules 2 to 4. |
| A relay that withholds or replays | Frames are signed, with a nonce and a 60 s window (`bridge`). Withholding is not prevented. |
| An agent attacking another through shared work | Work arrives as a branch and is taken only by `apply` and `delegate`; a tainted session stays tainted. |

## 5. The endpoint

One process, started by `npx hologram-agent`:
- the UOR MCP core, pinned and checked byte for byte as lexlean-mcp checks it, compiled to WebAssembly (VERIFY: it builds for wasm32; if not, the fallback is the hand-written framing of `bridge.mjs`, labelled as such);
- the Hologram runtime the shell's modules already form under Node (store, kernels, branch, tools), with the store on disk;
- stdio and loopback HTTP in front, with the core's Origin and Host allow-list.

The same process can instead attach to a person's tab, as the bridge does now. One tool table (`shell/agent-tools.mjs`), one frame format (`shell/mcp-frame.mjs`), one pair of words.

Tools are not renamed: a skill written for `npx prism-code` or for lexlean-mcp drives them unchanged. Added, and no more:

| Addition | Kind | Effect | Decided by |
|---|---|---|---|
| `hologram://welcome` | resource and prompt | read | none: fixed text, no model |
| `account` (status, create, accept a delegation, revoke) | tool | write | `account` |
| `space` (list, open, new, share) | tool | write; share is network | `start`, `tool`, `peer` |
| `preview` (serve the built app, fetch one request from it) | tool | write | `serve`, `tool` |
| `agent.ask` (a message to Q, or to another agent present) | tool | write | `tool`, `taint` |
| files, diagnostics, the tree, build and check reports | resources, by κ | read | `tool`, `context` |

The terminal is `run_command`; Q on a goal is `agent.run`; handing work over is `agent.delegate`. Budget: at most 48 tools, and the list's size in tokens is measured and reported.

## 6. Q as host

The floor is `hologram://welcome`: what Hologram is, the rules an agent writes under, the five calls that make a first app, and how to get a delegation. It costs no model call, so it always works.

Above the floor, Q answers through `agent.ask` when a model is granted (A6). Q gains nothing by hosting: `source`, `door`, `tool`, `taint`, `instruct` bind it as with a person. Coordination uses what exists: the inbox, capsules, branches and checkpoints by κ.

## 7. The IDE without a screen

For an agent the IDE is: read and search, edit a LexLean module, `lexlean_check` after the edit, `prism.check`, `prism.build`, `prism.verify`, `prism.run`, `preview`, `diff`, `checkpoint`, `restore`, `run_command`. Diagnostics come back with each check and as a resource. An outside agent's write gets the answer Q's would: LexLean modules only, only in a Prism project, never the frozen core, always on a branch. One test makes the same write as both and compares.

Open: version control beyond checkpoints, and a debugger, are not in the table. They are listed, not promised.

## 8. Phases

As the brief's section 5, with these changes from the decisions: Phase 2 builds no gateway; Phase 5's run starts from the site's discovery file and one command, and is run with two agent programs.

Next step: Phase 1, the `account` and `arrive` words and the agent account, as one pull request that moves `shell/kernels/kernel.json` once.

## 9. Not verified

1. The UOR core builds for wasm32, and its speed there.
2. The whole shell runs under Node: the toolchain, processes, previews and the IDE's services. Only the agent modules are shown to.
3. `hologram-agent` is free on npm.
4. stitch's `delegate` role carries an expiry. If it does not, the expiry is the delegation capsule's (`delegate`, HK-34), not the bind's.
5. The `taint` word has an event for another agent's message; if not, one value is added.
6. Which agent programs still send `initialize`.
