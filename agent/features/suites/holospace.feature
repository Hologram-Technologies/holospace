Feature: holospace

  The Prism application in app/ of this folder: the Holospace agent kernel, loaded only when a holospace first
  asks one of its words. One request is a kernel word followed by that kernel's fields, and one LexLean module decides
  each word. Each claim is every theorem of one module, named in model/ids.toml. The Holospace kernel, the work
  kernel and the runtime kernel decide the rest; this kernel answers their words invalid.

  @HK-23 @build
  Scenario: A request from the tab's agent surface goes directly only to a host the person granted, over HTTPS, that answers browsers, or to loopback; through a relay only when the person enabled one for that host; never to an ungranted host, never without HTTPS to a remote host, and never carrying local-only content off this machine
    Given the model in app/src/HolospaceEgressProofs.lex.tex
    When prism-code check proves its 9 theorems with Lean's kernel
    Then model/ids.toml names each of them for this claim, and none is unproved
    And requests that begin with egress are answered by the agent kernel, by HolospaceEgress

  @HK-24 @build
  Scenario: A sealed secret is attached to a request only by the secret worker and only to the host its grant names, and revealed only to the person on a fresh yes; the page, the IDE, an extension, a View, a model reply, a tool's output and an MCP client never attach or see one
    Given the model in app/src/HolospaceSecretProofs.lex.tex
    When prism-code check proves its 11 theorems with Lean's kernel
    Then model/ids.toml names each of them for this claim, and none is unproved
    And requests that begin with secret are answered by the agent kernel, by HolospaceSecret

  @HK-25 @build
  Scenario: A model is called only when the person granted it for this holospace, every item of the pack was admitted, the call is within budget, the pack's class is within the provider's (local content only in the tab, private content only where nothing is kept), and a model in the tab runs only pinned weights
    Given the model in app/src/HolospaceModelProofs.lex.tex
    When prism-code check proves its 9 theorems with Lean's kernel
    Then model/ids.toml names each of them for this claim, and none is unproved
    And requests that begin with model are answered by the agent kernel, by HolospaceModel

  @HK-26 @build
  Scenario: An item enters a context pack only from inside the workspace, never when an ignore file names it, never over the cap, a secret-bearing item only by the person's grant, and remote content only after its fetch was allowed and always marked untrusted
    Given the model in app/src/HolospaceContextProofs.lex.tex
    When prism-code check proves its 9 theorems with Lean's kernel
    Then model/ids.toml names each of them for this claim, and none is unproved
    And requests that begin with context are answered by the agent kernel, by HolospaceContext

  @HK-27 @build
  Scenario: A tool call runs only when granted, while the grant is live, signed, by the bound key and in scope, never beyond its grant's effect class (0 read, 1 workspace write, 2 network; class 3 never), never on the network while offline, and a tainted session reaches the network only with the person's yes; the person's Linux machine is used only by a caller they gave it, never over a read grant, and by a tainted session only with their yes
    Given the model in app/src/HolospaceToolProofs.lex.tex
    When prism-code check proves its 18 theorems with Lean's kernel
    Then model/ids.toml names each of them for this claim, and none is unproved
    And requests that begin with tool are answered by the agent kernel, by HolospaceTool

  @HK-28 @build
  Scenario: A call from an external agent is admitted only when signed by a key the person paired, with a nonce never seen, within the time window, on a live pairing, from the loopback bridge or a paired peer's channel, in a frame the MCP core admitted; anything else is refused before any tool
    Given the model in app/src/HolospaceBridgeProofs.lex.tex
    When prism-code check proves its 8 theorems with Lean's kernel
    Then model/ids.toml names each of them for this claim, and none is unproved
    And requests that begin with bridge are answered by the agent kernel, by HolospaceBridge

  @HK-29 @build
  Scenario: An agent writes and restores only its own branch; a change over a stale base is a conflict, never an overwrite; an agent's branch reaches the live tree only on the person's accept or promote grant, and otherwise the person is asked
    Given the model in app/src/HolospaceApplyProofs.lex.tex
    When prism-code check proves its 7 theorems with Lean's kernel
    Then model/ids.toml names each of them for this claim, and none is unproved
    And requests that begin with apply are answered by the agent kernel, by HolospaceApply

  @HK-37 @build
  Scenario: A kept result is reused only when the κ of every input matches, never for a verify (Lean's kernel proves again) or a step with effects, a model's suggestion only where it was made, and another device's or a peer's entry only when signed by the person's device or derived again here
    Given the model in app/src/HolospaceMemoProofs.lex.tex
    When prism-code check proves its 7 theorems with Lean's kernel
    Then model/ids.toml names each of them for this claim, and none is unproved
    And requests that begin with memo are answered by the agent kernel, by HolospaceMemo

  @HK-39 @build
  Scenario: A toolchain runs in the tab only when every file is its pinned BLAKE3 label and the tarball is npm's integrity, with the IDE and the shell on one prism-code and LexLean; a newer release only through the pin workflow or the person's yes, another only on the person's yes, and never one an agent, a model or an MCP client chose
    Given the model in app/src/HolospaceToolchainProofs.lex.tex
    When prism-code check proves its 13 theorems with Lean's kernel
    Then model/ids.toml names each of them for this claim, and none is unproved
    And requests that begin with toolchain are answered by the agent kernel, by HolospaceToolchain

  @HK-60 @build
  Scenario: An agent's change is kept or dropped only by the person, hunk by hunk or file by file: an agent or an extension never accepts or rejects it, a hunk over a file that moved is a conflict and never kept, and an undo makes a decided hunk pending again
    Given the model in app/src/HolospaceHunkProofs.lex.tex
    When prism-code check proves its 8 theorems with Lean's kernel
    Then model/ids.toml names each of them for this claim, and none is unproved
    And requests that begin with hunk are answered by the agent kernel, by HolospaceHunk

  @HK-61 @build
  Scenario: A Tab suggestion is shown only for the document version and cursor it was asked for, never once cancelled, and only when its context was admitted and its model call allowed
    Given the model in app/src/HolospaceGhostProofs.lex.tex
    When prism-code check proves its 6 theorems with Lean's kernel
    Then model/ids.toml names each of them for this claim, and none is unproved
    And requests that begin with ghost are answered by the agent kernel, by HolospaceGhost

  @HK-33 @build
  Scenario: A rule enters an agent's instructions only from the person or the workspace, never from fetched content or a model's reply: always rules in every request, a glob rule when a file it names is in context, a requested rule when the model or the person asks for it, a manual rule only when the person names it
    Given the model in app/src/HolospaceInstructProofs.lex.tex
    When prism-code check proves its 7 theorems with Lean's kernel
    Then model/ids.toml names each of them for this claim, and none is unproved
    And requests that begin with instruct are answered by the agent kernel, by HolospaceInstruct

  @HK-30 @build
  Scenario: An agent's command runs only inside the workspace: at once when the person said Run, when its name is allowlisted, when the person runs everything, or in auto mode when it stays off the network; never on the network after untrusted content without the person's yes; otherwise it waits for the person
    Given the model in app/src/HolospaceExecProofs.lex.tex
    When prism-code check proves its 7 theorems with Lean's kernel
    Then model/ids.toml names each of them for this claim, and none is unproved
    And requests that begin with exec are answered by the agent kernel, by HolospaceExec

  @HK-31 @build
  Scenario: A session becomes tainted when it reads fetched content or a third-party tool's answer and stays tainted until the person, and only the person, clears it
    Given the model in app/src/HolospaceTaintProofs.lex.tex
    When prism-code check proves its 5 theorems with Lean's kernel
    Then model/ids.toml names each of them for this claim, and none is unproved
    And requests that begin with taint are answered by the agent kernel, by HolospaceTaint

  @HK-32 @build
  Scenario: A file is indexed only when it is inside the workspace, not ignored, and not secret-bearing unless the person granted it; the index is kept in this tab or sealed to the person's own devices, never handed whole to a provider, and embedded by a remote model only for plain files of an open holospace
    Given the model in app/src/HolospaceIndexProofs.lex.tex
    When prism-code check proves its 8 theorems with Lean's kernel
    Then model/ids.toml names each of them for this claim, and none is unproved
    And requests that begin with index are answered by the agent kernel, by HolospaceIndex

  @HK-38 @build
  Scenario: A suggestion or change is shown as verified only when a passing check verdict of the pinned toolchain names exactly the whole tree that is shown; a failed verdict on that tree shows it failed; anything else shows it unverified
    Given the model in app/src/HolospaceClaimProofs.lex.tex
    When prism-code check proves its 6 theorems with Lean's kernel
    Then model/ids.toml names each of them for this claim, and none is unproved
    And requests that begin with claim are answered by the agent kernel, by HolospaceClaim

  @HK-62 @build
  Scenario: A memory is saved only when the person writes it or says yes to it; an agent's or a model's proposal, from a clean or a tainted session, waits for the person
    Given the model in app/src/HolospaceRememberProofs.lex.tex
    When prism-code check proves its 4 theorems with Lean's kernel
    Then model/ids.toml names each of them for this claim, and none is unproved
    And requests that begin with remember are answered by the agent kernel, by HolospaceRemember

  @HK-63 @build
  Scenario: A local model runs only when its piece table is the pinned one, every piece was admitted by its own BLAKE3 label, its engine's files are the pinned ones and its licence was checked; missing pieces are fetched only on the person's yes
    Given the model in app/src/HolospaceWeightsProofs.lex.tex
    When prism-code check proves its 7 theorems with Lean's kernel
    Then model/ids.toml names each of them for this claim, and none is unproved
    And requests that begin with weights are answered by the agent kernel, by HolospaceWeights

  @HK-36 @build
  Scenario: A review agent's finding is admitted only as a comment from a read-only review, and a fix only as a branch of its own; a review never edits the code it reviews and never reaches the live tree
    Given the model in app/src/HolospaceReviewProofs.lex.tex
    When prism-code check proves its 5 theorems with Lean's kernel
    Then model/ids.toml names each of them for this claim, and none is unproved
    And requests that begin with review are answered by the agent kernel, by HolospaceReview

  @HK-35 @build
  Scenario: A team policy applies only when its signature verifies and its signer is accepted, and only to narrow the person's grants, never to widen them; an unknown or revoked signer's policy is ignored
    Given the model in app/src/HolospacePolicyProofs.lex.tex
    When prism-code check proves its 5 theorems with Lean's kernel
    Then model/ids.toml names each of them for this claim, and none is unproved
    And requests that begin with policy are answered by the agent kernel, by HolospacePolicy

  @HK-34 @build
  Scenario: A task is delegated only to the person's devices, a peer they granted, or a helper in this tab, with grants no wider than the delegator's; a capsule and its result are signed and have an expiry; a result is kept only as a branch, and a peer's or a helper's only once checked here
    Given the model in app/src/HolospaceDelegateProofs.lex.tex
    When prism-code check proves its 15 theorems with Lean's kernel
    Then model/ids.toml names each of them for this claim, and none is unproved
    And requests that begin with delegate are answered by the agent kernel, by HolospaceDelegate

  @HK-64 @build
  Scenario: A document enters the knowledge base only when it is not ignored, not secret-bearing, of a known format, within the cap, and read by the pinned parser
    Given the model in app/src/HolospaceIngestProofs.lex.tex
    When prism-code check proves its 5 theorems with Lean's kernel
    Then model/ids.toml names each of them for this claim, and none is unproved
    And requests that begin with ingest are answered by the agent kernel, by HolospaceIngest

  @HK-65 @build
  Scenario: A chunk is given to a model to extract from only on the person's yes, and to a remote model only for an open holospace within budget; the lexical extractor, which sends nothing, always runs
    Given the model in app/src/HolospaceExtractProofs.lex.tex
    When prism-code check proves its 6 theorems with Lean's kernel
    Then model/ids.toml names each of them for this claim, and none is unproved
    And requests that begin with extract are answered by the agent kernel, by HolospaceExtract

  @HK-66 @build
  Scenario: An entity, relation or figure description enters the graph only with the held chunk it came from, and only when its names occur in that chunk's text; a model's figure description and anything from outside are kept marked, never as the person's own
    Given the model in app/src/HolospaceGroundProofs.lex.tex
    When prism-code check proves its 8 theorems with Lean's kernel
    Then model/ids.toml names each of them for this claim, and none is unproved
    And requests that begin with ground are answered by the agent kernel, by HolospaceGround

  @HK-67 @build
  Scenario: An answer is shown as grounded only when every sentence cites a chunk the model was given, every quote is verbatim, and every source is current; a citation to a chunk not given, or a misquote, shows it ungrounded
    Given the model in app/src/HolospaceCiteProofs.lex.tex
    When prism-code check proves its 7 theorems with Lean's kernel
    Then model/ids.toml names each of them for this claim, and none is unproved
    And requests that begin with cite are answered by the agent kernel, by HolospaceCite

  @HK-68 @build
  Scenario: A knowledge object goes to a kappa-registry only on the person's yes, only to a registry they granted, never from a local holospace, and from a private one only sealed to the person's own devices
    Given the model in app/src/HolospacePublishProofs.lex.tex
    When prism-code check proves its 5 theorems with Lean's kernel
    Then model/ids.toml names each of them for this claim, and none is unproved
    And requests that begin with publish are answered by the agent kernel, by HolospacePublish

  @HK-69 @build
  Scenario: A correction of the knowledge graph (a merge, a hidden name, a restored one) applies when the person makes it or says yes to it; an agent's or a model's waits for that yes, and another party's never applies
    Given the model in app/src/HolospaceCurateProofs.lex.tex
    When prism-code check proves its 5 theorems with Lean's kernel
    Then model/ids.toml names each of them for this claim, and none is unproved
    And requests that begin with curate are answered by the agent kernel, by HolospaceCurate

  @HK-71 @build
  Scenario: An agent writes a project's LexLean modules and nothing else, and only where the model is the source: never a register or manifest, the app's page, a file of a project whose files are code, or anything else; what is derived from the model is written only by the pinned toolchain, never by hand or by an agent; and a write from the person's Linux machine never lands in a project's tree
    Given the model in app/src/HolospaceSourceProofs.lex.tex
    When prism-code check proves its 10 theorems with Lean's kernel
    Then model/ids.toml names each of them for this claim, and none is unproved
    And requests that begin with source are answered by the agent kernel, by HolospaceSource

  @HK-711 @build @rejects
  Scenario: A write from the person's Linux machine into a project's tree is refused: Linux files stay in Q's computer, and a project changes only through the agent's branch or the person's own hand
    Given the model in app/src/HolospaceSource.lex.tex
    When a source request meets the rule that answers outside
    Then the answer is exactly: outside
    And prism-code build replays an acceptance vector answered with that text

  @HK-92 @build
  Scenario: A change that can be undone goes ahead at once; one that cannot waits for the person's fresh yes, with the host's own checks passed and a way that can be undone offered first; an agent never changes the frozen core
    Given the model in app/src/HolospaceDoorProofs.lex.tex
    When prism-code check proves its 6 theorems with Lean's kernel
    Then model/ids.toml names each of them for this claim, and none is unproved
    And requests that begin with door are answered by the agent kernel, by HolospaceDoor

  @HK-79 @build
  Scenario: Nothing fetched, no model's reply and no hook extends the agent; a plugin loads only as a verified holo held to its label with the person's yes, a skill the agent learned only once it checks and builds and the person says yes, and nothing that reaches wider than the person's grant
    Given the model in app/src/HolospaceExtendProofs.lex.tex
    When prism-code check proves its 11 theorems with Lean's kernel
    Then model/ids.toml names each of them for this claim, and none is unproved
    And requests that begin with extend are answered by the agent kernel, by HolospaceExtend

  @HK-93 @build
  Scenario: A change to the agent's harness is kept only once checked and built, never when its proposer could see the held-out tasks it is measured on, never when it measured worse, never when the agent changes its own improver, and without the person's yes only when self-improvement is on and it measured better
    Given the model in app/src/HolospaceImproveProofs.lex.tex
    When prism-code check proves its 9 theorems with Lean's kernel
    Then model/ids.toml names each of them for this claim, and none is unproved
    And requests that begin with improve are answered by the agent kernel, by HolospaceImprove

  @HK-96 @build
  Scenario: A named agent is made, renamed, pinned or deleted only as the roster allows: it never holds more than Q does, Q itself is never renamed or deleted, no two agents share a name, and only the person, with a fresh yes, deletes an agent or changes what it may hold
    Given the model in app/src/HolospaceRosterProofs.lex.tex
    When prism-code check proves its 20 theorems with Lean's kernel
    Then model/ids.toml names each of them for this claim, and none is unproved
    And requests that begin with roster are answered by the agent kernel, by HolospaceRoster

  @HK-961 @build @rejects
  Scenario: A rename, a deletion or a change of grants aimed at Q itself is refused
    Given the model in app/src/HolospaceRoster.lex.tex
    When a roster request meets the rule that answers primary
    Then the answer is exactly: primary
    And prism-code build replays an acceptance vector answered with that text

  @HK-962 @build @rejects
  Scenario: A change to an agent that does not exist is refused
    Given the model in app/src/HolospaceRoster.lex.tex
    When a roster request meets the rule that answers missing
    Then the answer is exactly: missing
    And prism-code build replays an acceptance vector answered with that text

  @HK-963 @build @rejects
  Scenario: A name another agent already has is refused
    Given the model in app/src/HolospaceRoster.lex.tex
    When a roster request meets the rule that answers taken
    Then the answer is exactly: taken
    And prism-code build replays an acceptance vector answered with that text

  @HK-964 @build @rejects
  Scenario: A name that is not a name is refused
    Given the model in app/src/HolospaceRoster.lex.tex
    When a roster request meets the rule that answers malformed
    Then the answer is exactly: malformed
    And prism-code build replays an acceptance vector answered with that text

  @HK-965 @build @rejects
  Scenario: An agent asked to hold more than Q holds is refused
    Given the model in app/src/HolospaceRoster.lex.tex
    When a roster request meets the rule that answers wider
    Then the answer is exactly: wider
    And prism-code build replays an acceptance vector answered with that text

  @HK-966 @build @rejects
  Scenario: An agent's own attempt to delete an agent or change what one may hold is refused
    Given the model in app/src/HolospaceRoster.lex.tex
    When a roster request meets the rule that answers owner
    Then the answer is exactly: owner
    And prism-code build replays an acceptance vector answered with that text

  @HK-97 @build
  Scenario: The person's input always takes a terminal or a View, an agent's input is accepted only while the agent holds it, and only the person hands it back: from the person taking it until they hand it back, no agent input is accepted
    Given the model in app/src/HolospaceHoldProofs.lex.tex
    When prism-code check proves its 7 theorems with Lean's kernel
    Then model/ids.toml names each of them for this claim, and none is unproved
    And requests that begin with hold are answered by the agent kernel, by HolospaceHold

  @HK-971 @build @rejects
  Scenario: An agent's input or take-over while the person holds the input is refused, and says to wait for the hand back
    Given the model in app/src/HolospaceHold.lex.tex
    When an agent sends input while the person holds it
    Then the answer is exactly: held: the person holds the input; wait for the hand back
    And prism-code build replays an acceptance vector answered with that text

  @HK-972 @build @rejects
  Scenario: An agent's hand-back is refused: only the person hands the input back
    Given the model in app/src/HolospaceHold.lex.tex
    When an agent that holds the input tries to hand it back
    Then the answer is exactly: refused: only the person hands the input back
    And prism-code build replays an acceptance vector answered with that text

  @HK-98 @build
  Scenario: What is spent in a day never passes the person's limit and the helpers running never pass the cap: a spend is allowed only when it fits what is left, a start only while a slot is free, and both hold from an empty day through every spend, start and finish
    Given the model in app/src/HolospaceBudgetProofs.lex.tex
    When prism-code check proves its 6 theorems with Lean's kernel
    Then model/ids.toml names each of them for this claim, and none is unproved
    And requests that begin with budget are answered by the agent kernel, by HolospaceBudget

  @HK-981 @build @rejects
  Scenario: A model call that does not fit what is left of the day's budget is refused, and says where the budget is raised
    Given the model in app/src/HolospaceBudget.lex.tex
    When a spend would take the day past its limit
    Then the answer is exactly: over: today's budget is spent; raise it in AI settings
    And prism-code build replays an acceptance vector answered with that text

  @HK-982 @build @rejects
  Scenario: A helper or an agent's run is not started while as many run as the cap allows, and says to wait
    Given the model in app/src/HolospaceBudget.lex.tex
    When a start is asked with every slot busy
    Then the answer is exactly: full: every helper slot is busy; wait for one to finish
    And prism-code build replays an acceptance vector answered with that text

  @HK-983 @build @rejects
  Scenario: A finish with nothing running is refused
    Given the model in app/src/HolospaceBudget.lex.tex
    When a finish is asked with no helper running
    Then the answer is exactly: idle: no helper is running, so none can finish
    And prism-code build replays an acceptance vector answered with that text

  @HK-94 @build
  Scenario: An account without a passkey's verified assertion is an agent's and never a person's: an agent makes its own account and never unlocks; a person delegates to an agent only with their presence, never wider than their own grant and always with an end; revoking is never refused to the person or to the account itself
    Given the model in app/src/HolospaceAccountProofs.lex.tex
    When prism-code check proves its 18 theorems with Lean's kernel
    Then model/ids.toml names each of them for this claim, and none is unproved
    And requests that begin with account are answered by the agent kernel, by HolospaceAccount

  @HK-95 @build
  Scenario: A key is paired with a runtime only when it proved whose it is and was not removed: the runtime's own id at once, a delegate inside its delegation at once, another id's agent only on the person's fresh yes, and a stranger never
    Given the model in app/src/HolospaceArriveProofs.lex.tex
    When prism-code check proves its 12 theorems with Lean's kernel
    Then model/ids.toml names each of them for this claim, and none is unproved
    And requests that begin with arrive are answered by the agent kernel, by HolospaceArrive

  @HK-99 @build
  Scenario: A pack of the machine's pieces is never fetched for what the browser already holds: only the runs it lacks are asked for, and the whole pack only when more than half of it is lacking or nothing keeps pieces by label
    Given the model in app/src/HolospacePackProofs.lex.tex
    When prism-code check proves its 5 theorems with Lean's kernel
    Then model/ids.toml names each of them for this claim, and none is unproved
    And requests that begin with pack are answered by the agent kernel, by HolospacePack

  @CP-C1 @open
  Scenario: Tab next-edit completion: through a granted provider, and in the tab on a pinned local model (Qwen2.5-Coder-0.5B Q4_0, wllama 4.0.0) after a GPU canary; an 8-token completion measured at p50 75 ms on Chrome WebGPU, 95 ms on Chromium with four isolated threads, 391 ms on WebKit, about 1 s on Firefox CPU, against a 150 ms budget; AMD RDNA 3, Windows 11
    Given the Holospace shell's tests agent-local.browser.test.mjs, agent-phase2.browser.test.mjs, ide-extension.test.mjs
    When they are run in the engines they name
    Then what they measure is reported in docs/CURSOR-PARITY.md, and nothing more is asserted

  @CP-C2 @open
  Scenario: Inline edit: lines replaced on the agent's branch, shown as hunks the person keeps or drops
    Given the Holospace shell's tests agent-session.test.mjs, agent-review.test.mjs, ide-panel.browser.test.mjs
    When they are run in the engines they name
    Then what they measure is reported in docs/CURSOR-PARITY.md, and nothing more is asserted

  @CP-C3 @open
  Scenario: Chat and Ask mode over a context pack the context word admitted
    Given the Holospace shell's tests agent-session.test.mjs, agent-session.browser.test.mjs
    When they are run in the engines they name
    Then what they measure is reported in docs/CURSOR-PARITY.md, and nothing more is asserted

  @CP-C4 @open
  Scenario: Agent, Plan, Debug and Review modes and parallel subagents, each on a branch of its own
    Given the Holospace shell's tests agent-session.test.mjs, agent-parallel.test.mjs, agent-tictactoe.test.mjs
    When they are run in the engines they name
    Then what they measure is reported in docs/CURSOR-PARITY.md, and nothing more is asserted

  @CP-C5 @open
  Scenario: The agent's terminal: run modes ask, allowlist, auto and everything, inside the workspace only
    Given the Holospace shell's tests agent-exec.test.mjs
    When they are run in the engines they name
    Then what they measure is reported in docs/CURSOR-PARITY.md, and nothing more is asserted

  @CP-C6 @open
  Scenario: Multi-file changes on a branch with a stale-base conflict, reviewed hunk by hunk, promoted only on the person's yes
    Given the Holospace shell's tests agent-review.test.mjs, agent-session.test.mjs
    When they are run in the engines they name
    Then what they measure is reported in docs/CURSOR-PARITY.md, and nothing more is asserted

  @CP-C7 @open
  Scenario: Checkpoints tagged per step and restored by their label
    Given the Holospace shell's tests agent-session.test.mjs
    When they are run in the engines they name
    Then what they measure is reported in docs/CURSOR-PARITY.md, and nothing more is asserted

  @CP-C8 @open
  Scenario: Background agents on the person's devices and granted peers: a signed capsule run elsewhere, its result kept only as a signed branch; a session suspended on one device and resumed on another with the same next request
    Given the Holospace shell's tests agent-capsule.test.mjs, agent-move.test.mjs
    When they are run in the engines they name
    Then what they measure is reported in docs/CURSOR-PARITY.md, and nothing more is asserted

  @CP-C9 @open
  Scenario: Review: a read-only agent finds a planted bug, keeps it as a comment named by its label and offers the fix as a branch of its own
    Given the Holospace shell's tests agent-reviewer.test.mjs
    When they are run in the engines they name
    Then what they measure is reported in docs/CURSOR-PARITY.md, and nothing more is asserted

  @CP-C10 @open
  Scenario: Indexing and search: lexical and semantic in the tab; a 1,000-file, 10 MB repository indexed by meaning in 52.2 s on Chrome WebGPU against a 60 s budget; a second device searches a known tree with no chunk embedded
    Given the Holospace shell's tests agent-index.test.mjs, agent-semantic.browser.test.mjs, agent-sync.test.mjs
    When they are run in the engines they name
    Then what they measure is reported in docs/CURSOR-PARITY.md, and nothing more is asserted

  @CP-C11 @open
  Scenario: Ignore files: an ignored file never enters a pack or the index
    Given the Holospace shell's tests agent-index.test.mjs, agent-session.test.mjs
    When they are run in the engines they name
    Then what they measure is reported in docs/CURSOR-PARITY.md, and nothing more is asserted

  @CP-C12 @open
  Scenario: At-mentions: files with lines, folders, code symbols, terminal, problems, git, web pages, docs and web search
    Given the Holospace shell's tests agent-mentions.test.mjs, agent-web.test.mjs, agent-search.test.mjs
    When they are run in the engines they name
    Then what they measure is reported in docs/CURSOR-PARITY.md, and nothing more is asserted

  @CP-C13 @open
  Scenario: Rules and skills: .cursor/rules, AGENTS.md, CLAUDE.md and the Prism skill, never from fetched content
    Given the Holospace shell's tests agent-rules.test.mjs
    When they are run in the engines they name
    Then what they measure is reported in docs/CURSOR-PARITY.md, and nothing more is asserted

  @CP-C14 @open
  Scenario: Memories saved only on the person's word
    Given the Holospace shell's tests agent-memories.test.mjs
    When they are run in the engines they name
    Then what they measure is reported in docs/CURSOR-PARITY.md, and nothing more is asserted

  @CP-C15 @open
  Scenario: MCP client over Streamable HTTP, with stdio servers through the local bridge
    Given the Holospace shell's tests agent-mcp-client.test.mjs, agent-mcp-process.test.mjs
    When they are run in the engines they name
    Then what they measure is reported in docs/CURSOR-PARITY.md, and nothing more is asserted

  @CP-C16 @open
  Scenario: External agents drive the holospace over a signed MCP bridge, and a headless CLI
    Given the Holospace shell's tests agent-mcp.test.mjs, agent-mcp.browser.test.mjs, agent-cli.test.mjs
    When they are run in the engines they name
    Then what they measure is reported in docs/CURSOR-PARITY.md, and nothing more is asserted

  @CP-C17 @open
  Scenario: Model choice with the person's own key, sealed in a worker and attached only to its provider's host
    Given the Holospace shell's tests agent-vault.browser.test.mjs, agent-grants.test.mjs, agent-model.test.mjs
    When they are run in the engines they name
    Then what they measure is reported in docs/CURSOR-PARITY.md, and nothing more is asserted

  @CP-C18 @open
  Scenario: Own models: not matched by design; providers' models and pinned open models instead
    Given the Holospace shell's tests agent-local.browser.test.mjs
    When they are run in the engines they name
    Then what they measure is reported in docs/CURSOR-PARITY.md, and nothing more is asserted

  @CP-C19 @open
  Scenario: CLI and headless runs
    Given the Holospace shell's tests agent-cli.test.mjs
    When they are run in the engines they name
    Then what they measure is reported in docs/CURSOR-PARITY.md, and nothing more is asserted

  @CP-C20 @open
  Scenario: Privacy: no backend between the tab and the provider; a local-only pack never leaves the tab
    Given the Holospace shell's tests agent-model.test.mjs, agent-web.test.mjs
    When they are run in the engines they name
    Then what they measure is reported in docs/CURSOR-PARITY.md, and nothing more is asserted

  @CP-C21 @open
  Scenario: Team policy: signed by an accepted team id, only narrowing each member's settings; no SSO or SCIM by design
    Given the Holospace shell's tests agent-policy.test.mjs
    When they are run in the engines they name
    Then what they measure is reported in docs/CURSOR-PARITY.md, and nothing more is asserted

  @CP-C22 @open
  Scenario: Hooks: every agent decision is a word of this kernel; person-written hooks are team policy
    Given the Holospace shell's tests agent-policy.test.mjs, kernels.test.mjs
    When they are run in the engines they name
    Then what they measure is reported in docs/CURSOR-PARITY.md, and nothing more is asserted

  @CP-C23 @open
  Scenario: Extensions: an extension or the IDE asking for a secret is refused; Open VSX itself is Prism IDE's to load
    Given the Holospace shell's tests ide-bridge.test.mjs
    When they are run in the engines they name
    Then what they measure is reported in docs/CURSOR-PARITY.md, and nothing more is asserted

  @CP-C24 @open
  Scenario: A browser tool for the agent: View errors forwarded; no tool drives a View yet
    Given the Holospace shell's tests browser.test.mjs
    When they are run in the engines they name
    Then what they measure is reported in docs/CURSOR-PARITY.md, and nothing more is asserted

  @CP-C25 @open
  Scenario: Parallel agents and best-of-n on branches, judged by the pinned toolchain
    Given the Holospace shell's tests agent-parallel.test.mjs, agent-speculate.test.mjs
    When they are run in the engines they name
    Then what they measure is reported in docs/CURSOR-PARITY.md, and nothing more is asserted

  @CP-C26 @open
  Scenario: Compliance certificates: not applicable to a serverless library; the evidence is proofs and tests
    Given the Holospace shell's tests kernels.test.mjs
    When they are run in the engines they name
    Then what they measure is reported in docs/CURSOR-PARITY.md, and nothing more is asserted

  @CP-C27 @open
  Scenario: Voice: out of scope
    Given the Holospace shell's tests none
    When they are run in the engines they name
    Then what they measure is reported in docs/CURSOR-PARITY.md, and nothing more is asserted

  @CP-P11 @open
  Scenario: A Prism app shared by its link alone is re-proved in a fresh browser and audited clean; one with its proof record altered is blocked; Chromium, Firefox, WebKit; published from the page to IPFS and GitHub
    Given the Holospace shell's tests share-reprove.browser.test.mjs, prism-ipfs.test.mjs, prism-github.test.mjs
    When they are run in the engines they name
    Then what they measure is reported in docs/CURSOR-PARITY.md, and nothing more is asserted
