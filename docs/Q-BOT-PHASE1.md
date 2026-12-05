# Q's desk: Phase 1 of the Q bot brief

Written 2026-12-05. Executes Phase 1 of `docs/prompts/Q-BOT-PROMPT.md` (PR #99), built to decisions B1 to B15.
*Measured* means run here; *not verified* means not checked.

## 1. The result

In Q's home (`agents.html`) a person can now make a named agent by typing a name, give it work, watch the file and the
terminal follow it, take the terminal or the app over mid-run, hand it back, and find the agent, its conversation and
its files after a reload. Every decision is a proved kernel word:

- **`roster` (HK-96):** whether a named agent is made, renamed, pinned, deleted or given what it may hold.
- **`hold` (HK-97):** who holds the input of the terminal and of the app's View. The person always wins.
- **`budget` (HK-98):** the day's budget, now stored, and a cap on helpers running at once.

The whole journey passes as one browser test in Chromium, Firefox and WebKit (section 4). Nothing on screen says
"bot" (B14): it says agent.

## 2. The kernel words

All three are in the agent kernel (`agent/`), built by `prism-code@0.11.14`.

| Word | Form | Theorems | Refusals registered (R5) |
| --- | --- | --- | --- |
| `roster` HK-96 | rule table, 6 fields, 16 rules (`tools/kernel-words/roster_spec.py`) | 20, `linear_arithmetic` | primary, missing, taken, malformed, wider, owner |
| `hold` HK-97 | written by hand: a state machine and its invariant | 7: the initial state, one per action, and three about who may change the holder | held, refused (hand back) |
| `budget` HK-98 | written by hand: a state machine and its invariant | 6: the initial state, one per action, never overspends, never past the cap | over, full, idle |

- **What `roster` guarantees:** an agent never holds more than Q; Q is never renamed, deleted or given grants through
  the roster; no two agents share a name; only the person, with a fresh yes, deletes an agent or changes what it may
  hold; an agent Q proposes is kept only on the person's yes.
- **What `hold` guarantees** (the invariant): from the person taking a surface until they hand it back, no agent input
  is accepted. Proved as a count of agent inputs accepted while the person holds, which starts at 0 and which no
  action raises. Also: the person's input or take-over always leaves them holding; an agent never changes who holds;
  only the person hands back.
- **What `budget` guarantees** (the invariant): spent never passes the day's limit and running helpers never pass the
  cap, from an empty day through every spend, start and finish.
- **Each refusal** is a row of its own in `agent/model/ids.toml` (eleven rows, `failure` and `negative`), a scenario
  tagged `@rejects`, and a vector answered with exactly its text. The words a person reads beside each are in
  Hologram's interface model, `ui/app/src/AgentDesk.lex.tex`, where Lean's kernel proves there are words for all
  eleven (UI-02).
- **The names and IDs were free.** No `roster`, `hold` or `budget` word existed. HK-94 and HK-95 are taken by PR #94
  (`account`, `arrive`), so this uses HK-96 to HK-98, and HK-961 and so on for the refusals.
- **Build:** `prism-code build` in `agent/` proves 272 theorems and replays 509 vectors; `verify` passes;
  `node tools/derive.mjs --check` passes.
- **Planted defects,** declared in `agent/model/brief.toml` and run by `prism-code defects` (9 of 9 caught, the
  knowledge words' six included):

  | Gate | Defect | Caught by |
  | --- | --- | --- |
  | HK-96 | an agent given more than Q holds | 6 theorems unproved, 3 vectors |
  | HK-97 | an agent's input accepted while the person holds | the invariant's theorems unproved, 2 vectors |
  | HK-98 | a helper started when every slot is busy | 4 theorems unproved, 2 vectors |

- **How the hand-written words are held:** `tools/kernel-words/README.md` says so. `test/q-desk-kernel.test.mjs`
  holds the built kernel to a reference written again by hand, over every `hold` request, every trace of six acts
  (55,986 answers), 600 `budget` requests chosen by a fixed rule and its boundaries, and 40 traces of 30 acts.
- **Two proofs failed first,** and the model was repaired, not the theorems: a Bool-valued `if` in the judge was not
  reduced by `linear_arithmetic`, so `holdAccepts` and `budgetAllows` are now written with `&&` and `||`. Lean's kernel
  then proved all eight.

### `prism-code generate`, tried

`prism-code generate` on the built agent kernel writes a client and the world's bindings in under a second. The
client is only `invoke(bytes) -> bytes`: the generator says the model "describes no typed operations", because a
kernel word's request is one line of words and its model declares no typed operation for it. So it does **not**
replace the hand-written field order in `shell/agent-kernel.mjs` (`FIELDS`). What would: a typed operation per word
in the model, which is a change to how the agent kernel is written (and to `kgen.py`), not to the shell. The field
order of the three new words stays held to their specs by `test/kernels.test.mjs` and `test/q-desk-kernel.test.mjs`.

## 3. The desk

Everything is in the existing home, panel and tabs (brief section 5). Nothing new to learn.

- **Agents in the sidebar** (`agents-roster.mjs`, `agent-roster.mjs`): an "Agents" list above Projects, Q first and
  marked Primary. "New agent" opens one small card: a name, and Create agent. Each agent's menu (the page's own picker)
  has Rename, Pin or Unpin, and Delete. Delete asks on a card that says it cannot be undone; the press is the fresh
  yes the word asks for. A narrow window has no sidebar, so the agents and "New agent" are also in the start picker.
- **An agent is a LexLean module** (brief 10.1): a project of its own, begun by `init`, holding
  `app/src/<Name>Agent.lex.tex` with its name, what it is for, its class (0 reads, 1 writes), its hosts and its memory
  scope, and a theorem that it holds no more than the workspace. It is written in one canonical form and read back
  only in that form, as skills and surfaces are. It is kept only when LexLean accepts it in the page; a refused one is
  removed and nothing is listed. Renaming rewrites the module under its new name, checked again. The agent's class
  narrows Q's for its sessions, and its prompt says who it is and that it works under Q.
- **A conversation that survives a reload** (`agent-session.mjs` `restore`, `agent-model.mjs`): each exchange that
  ended is a small record in the store, and the turn that ended it names that record's label, so the transcript chain
  gives the conversation back, oldest first, each turn re-read by its label. Each project has a chain of its own
  (`home-<project>`); before this, every project of the home shared one. After a reload the agent last open is opened
  again and its chats come back as tabs, with the steps taken as cards, and a follow-up is sent with what came before.
  A record that is not the session's own form is left out (a planted defect in the tests).
- **The right panel follows Q** (`agents-aside.mjs`): each step of a run goes to the panel. The file Q writes comes to
  the front in the File tab, read from Q's branch and marked "not kept yet". Each line Q runs appears on the
  terminal's screen marked `Q$`, with what came back; the person's own lines share the screen. The App tab shows the
  project's newest built app, opened by the launch verdict and shown only when it verifies, in a sealed frame as every
  View is. A tab already in front is not drawn again under the agent (that once dropped a read of the app mid-read).
- **One plain line per step** (`ide-extension/media/panel.js`): "Reading …", "Editing …", "Building the app",
  "Waiting: you hold the terminal", in front of the tool cards, which stay behind them. The words are the desk
  model's.
- **The Library** (`agent-library.mjs`), under the File tab: what the agent has on its branch, then what the person
  kept, newest first. Kept files are a record in the store per project, so the list is there after a reload and
  offline.
- **Take-over and hand-back** (`agent-hold.mjs`): the Terminal and App tabs each have one line saying who holds them
  and one button, Take over or Hand back. Typing a line in the terminal takes it too. Every call that sends input
  (`run_command`, the `prism.*` verbs, `view_press`, `view_type`) is put to the hold word first, and a refused one is
  answered with the word's own text and not run. The agent is told so, and its next step can wait.
- **The stored budget** (`agent-budget.mjs`): the day's spending is a record in the store, so a reload no longer gives
  the day back. The model word is asked with the budget word's answer, and a refusal carries the budget word's own
  recovery text. Helpers start only while a slot is free (default 4, `budget.helpers` in the settings).

## 4. Tests and measurements

- **Node** (pinned agent kernel, recorded provider, no network): `test/q-desk.test.mjs` (15 tests), `test/lexlean-level.test.mjs` (1),
  `test/q-desk-kernel.test.mjs` (7), `test/kernels.test.mjs` (182, roster included), and the existing tests of every
  file changed.
- **Browser:** `test/q-desk.browser.test.mjs`, one journey per engine, through `shell/test/run.mjs`:
  make an agent (two refusals first), a task that edits `app/src/App.lex.tex` and builds it, the File and Terminal
  tabs follow, take the terminal over mid-run and see the agent's next line refused, the person's own line runs, hand
  back and the run finishes with Lean's kernel proving 3 theorems, the built app in the App tab, take it over and see
  the agent's press refused, Keep, reload and find the agent, its conversation and its files, every tab at 375 px
  wide, then rename, pin and delete. `test/agents.browser.test.mjs` was changed for the panel now following the agent.

Measured on one machine: AMD Ryzen AI Max 390, 28 GB, Windows 11 Home; Chromium 141.0.7390.37, Firefox 142.0.1,
WebKit 26.0 (Playwright 1.56.1); one run each, the model recorded, so the model's own time is not in these.

| Measure | Target | Chromium | Firefox | WebKit |
| --- | --- | --- | --- | --- |
| Home ready after load | none set | 247 ms | 301 ms | 452 ms |
| Send to first word Q shows | none set | 381 ms | 917 ms | 978 ms |
| Take-over to Q stopped (press to the hold word's answer) | under 100 ms | 0.9 ms | under 1 ms | 15 ms |
| Conversation restored (chain read to the panel drawn) | | 55 ms | 126 ms | 142 ms |
| Conversation restored, from the reload's start | under 1 s / 2 s / 2 s | 271 ms | 665 ms | 481 ms |

- **A miss, fixed.** The first full run restored the conversation 2,147 ms (Firefox) and 2,567 ms (WebKit) after the
  reload began, past the 2 s target: the page waited for the whole project to reopen (its files mirrored, its branch
  opened) before reading the chain. Reading the chain needs only the store (`conversationsOf`), so the page now shows
  the conversation as soon as the store is open, and a message typed meanwhile waits for the project. The table is
  the run after that change.
- **What each number is.** Home ready: the page's own clock when the panel said it was ready, from navigation start.
  Send to first word: from Enter to the first plain line or text Q shows (the "Working" placeholder is not counted).
  Take-over: from the press to the hold word giving the terminal to the person; from then no agent line is accepted.
  Restored: from reading the transcript chain to the panel having drawn every chat.
- **These are open figures, not proved,** and are not yet budgets in `model/ids.toml` (B7: a budget becomes a gate
  only after a measured run meets it).

## 5. Closed after the first review

Each of these was listed as not done in the first version of this report, and is now built and tested.

- **An agent's details** (Details in its menu): what it may hold (read the project, or change it) and its model (B11:
  Q's model, or one the person granted). Only what Q holds now is offered, the roster word decides again on Save
  (the person's fresh yes), and the module is rewritten and checked by LexLean. The open agent works under the new
  details from its next request; a model picked for one request still wins over the agent's. The model is a field of
  the agent's module, and the roster's `reach` counts it: a model the person did not grant is `wider`.
- **A stopped run comes back after a reload.** A run the person stops, or one cut off at its most turns, is kept as an
  exchange marked stopped, with what it said and the steps it took, and is shown after a reload as it was left.
- **Clicking inside the app takes it over.** The View's own page (`view.mjs`, its shim) now tells the shell of the
  person's press or key there (`holospaceTouched`, a trusted event only, at most one in 250 ms, nothing of what was
  pressed), and the shell gives them the app's input by the hold word. The agent's driven presses are synthetic, so
  they never take it. A View's script could send the same message; all it could do is take the input from the agent,
  the safe way round. Focus was tried first and fails in Firefox, which tells the page no blur. The browser test now
  clicks the app's own page, in three engines.
- **Which LexLean checks a module in the tab** (`test/lexlean-level.test.mjs`): the pinned toolchain's own LexLean
  says `lexlean 0.4.3`, the same in the page in three engines. It checks language 1.2: it accepts the agent's module in
  init's language 1.2 project, and refuses a glossary version it lacks (LLR3001) and an unknown language (LLC0103), so
  the acceptance is a check. "0.4.3" is LexLean's own release number, not the language level.

## 6. Not done

- **Memory per agent:** the module records `memory: own`, and each agent is a project of its own, so its memories are
  that project's. Nothing more is built (Phase 6).
- **An agent's hosts** have no screen: none is offered until the egress word's hosts are granted to Q, and a new agent
  starts with none.
- **`lexlean_check`** is not put to the hold word: it reads, and runs in the agent's own project, not on the person's
  terminal.
- **The budget can pass the limit by one call:** the word decides a spend from the most a call may write, and what the
  call really used is known only after it. Every later spend is then refused (said in `agent-budget.mjs`).
- **Earlier home conversations,** kept before this change in the one shared chain, are not restored.
- **Phones** are not in Phase 1 (B13). Every tab works at 375 px in the three desktop engines.
- **The Machine screen tab, `machine.*` tools, routines and notifications** are Phases 2 and 3.

## 7. Owners, and what is not verified

- **Cursor parity and the IDE workbench:** owner not reachable. Its session (local_0a955240, "Cursor-parity prompt and
  3-phase plan") is no longer listed; its last PR, #89, merged on 2026-12-05. The Hologram session asked that this be
  recorded as not reachable, not as retired. The self-edit session (PR #100) has live work in `agents.mjs` and
  `agents-aside.mjs`; this PR keeps to its own lines there, and that session is told when this lands. `panel.js`
  changed in four small places (the step lines, a restored chat, a stopped run, a "restore" message); the
  extension's copy reaches Prism IDE only at its next pin.
- **LexLean** (its coordinator session, 2026-12-05, from reading LexLean's v0.4.3 tag): 0.4.3 accepts languages 1.0,
  1.1 and 1.2 per project, the level coming from the project's `lexlean.toml`, not from the binary; so "language 1.0"
  in PR #95 was that project's declared level, not a ceiling. It did not inspect the wasm this page pins; the test above
  does, and agrees.
- **This stacks on PR #99 and PR #95.** PR #95's branch is merged in because Q's `prism.build` is refused in the page
  without its one-line fix to `agent-host.mjs`. Merging this carries both into `main`.
- **The agent kernel is re-pinned.** PRs #96 and #97 add agent-kernel words (HK-94, HK-95); whichever lands second runs
  `node tools/derive.mjs --resolve` and `node tools/derive.mjs`. Their session was told.
- **Qortara's checks were not run.** No Qortara runtime is installed on this machine or published to npm, so this
  cannot be closed here. Owner policy stays NOT_ESTABLISHED; running them is the owner's open action.
