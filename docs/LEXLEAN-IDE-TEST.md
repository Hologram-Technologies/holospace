# LexLean in the IDE, tested: Q writes only the model, code is a projection (2026-12-05)

The answer first. The rule holds: in a Prism project Q can write a LexLean module and nothing else, by any tool, and every refusal says why. The projection is a function of the model: the same model gave the same bytes twice, and in Chromium, Firefox and WebKit. It is not yet the default everywhere, not live in two of three engines, and what is called code in each language is a thin client around one WebAssembly guest, not the logic in that language. Two defects that broke Q's own loop in the shipped page were found and fixed here. Six gaps are held as to-do tests.

Tested on `main` at 70ce8ea plus this branch, prism-code 0.11.14, one Windows 11 machine, Playwright 1.56.1 (its Chromium, Firefox and WebKit builds), and the desktop app's built-in Chromium against `shell/` served on localhost. Other sessions were working on the same machine, so every time below is an upper figure.

## 1. What About promises

From `shell/index.html` (`#about`); the published page at https://gethologram.ai carries the same sentences.

- "Hologram is an operating system in your browser where AI agents never write code directly. They write a precise specification, a machine checks it with a mathematical proof, and the code follows from it."
- "In Hologram, an agent does not edit code. It edits a model of your app in LexLean."
- "The code is derived from the proved model, never written by hand or by an agent. That is not a guideline: it is a rule of Hologram's agent kernel, itself proved in Lean, and asked before every file an agent writes."
- "From that same model, Hologram generates the code. Today that is typed code in JavaScript with TypeScript types, Rust and Python, each calling the one proved program rather than restating its logic."
- "Agents will write and edit only verified specifications. Code in any language will be projected from them."
- "Hologram is early. Today it proves models and generates typed code in the browser; certified code in any language is the road ahead."

## 2. What the LexLean session said

The session named `LexLean` was asked what it wants tested, and later sent Hologram's requirements (section 5, as a list) with a request to confirm the kernel's capabilities. It answered the first message after the tests were run, as "the LexLean Phase 3 coordinator". It does not own the kernel: "I do not own the kernel or PR 651; that work is on `claude/kernel-slice` in the main LexLean checkout, in another session". So **the kernel's current capabilities are not confirmed by anyone**: the owning session was not identified, and the requirements have no answer yet. No session named `Cursor` was listed here, so none was told.

Its answers, quoted. By its own word, "measured" means "a figure recorded in our notes, not rerun by me today"; none of its figures was re-measured here.

| Asked | Answered |
| --- | --- |
| Which build prism-code 0.11.14 ships | "Unknown. I do not know which `lexlean.wasm` prism-code 0.11.14 ships, nor semantic-module/2 against /3." The builds handed over (for example `lexlean-check-only-5c290083.wasm`) "were marked for testing only, never for pinning". Hologram "was waiting for a cut v0.5.0 (the maintainer's decision, not made as far as I know)" |
| Drift to check | "whether the shipped build has `serve`'s kept check (CL-38, merged in PR 685) and generated facets (CL-39, merged in PR 686 on 2026-12-05); prefix reuse (CL-40) is PR 687, not merged" |
| Certified projections | "Certified today: only the Rust targets (`rust-core`, `rust-std`) through `production build`. Every other language target (ts-std, py-std, c-core, kt-std) is an uncertified projection through `production project` and `serve`; `production build` refuses them (LLC0203), and none is merged into `release/v0.5` yet." |
| The generated clients | "unknown to me, they are not part of what I coordinate" |
| Real time | In Chromium, MNIST, the check-only test build: "compile 123 ms, cold check 569 ms, kept check 4.8 ms, no-change repeat 3.5 ms, an edit to the Model module 67 ms, check plus snapshot about 2 s, a fresh projection to Rust about 1 s". "So today 'real time' is honest for the check (milliseconds when kept) and not yet for projection (hundreds of ms). The floor after the work in progress is unknown: nothing of it is measured in a browser yet." |
| WebKit | "WebKit's first call costs about 1.7 s of engine compile before LexLean runs"; it "traps on large modules under memory pressure" |
| What to exercise from the browser | "every `serve` answer must equal a fresh process's answer byte for byte (history independence)"; "the projection facet's κ should be identical across Node, Chromium, Firefox and WebKit"; a public WASI shim that "reports inode 0 for every file and LexLean refuses the project (LLC0104), while prism-code's own host is fine" |
| PR 651, the kernel with no browser form, WebKit's worker | "unknown to me, ask the kernel session" |

What this changes. LexLean has language projections beyond Rust in progress (TypeScript, Python, C, Kotlin), uncertified and unmerged; they are not what the tab runs. The tab's pinned build predates `serve`: `lexlean --version` here says `0.4.3`, `variant check-only`, and each check is a fresh run, which is why its warm check is tens of milliseconds and not the 3 to 5 ms the session records for a kept check. None of the cases it names for `serve` could be exercised: the pinned build has no `serve`.

Its second answer, to Hologram's requirements (as of 2026-12-05, about 11:45 UTC; in its words "written" is code on a branch, "gated" passed its local gate, "merged" is in `release/v0.5`). Nothing in it was verified here.

| Requirement | Answered |
| --- | --- |
| The logic projected into each language, certified | "Exists: Rust, certified, native. Written and not merged, uncertified: projection of the model's logic to TypeScript, Python, C and Kotlin from one shared core, each a real module of the language". "Planned, not started: each language's machine in LexLean and its certificates." Typed operations in prism-code's client: "unknown, not mine" |
| A browser form of the projection | "`production project` and `serve`'s projection facet run in a check-only WebAssembly build with no Lean; they project uncertified. A certified export in the tab: does not exist." Certificates checkable in the tab: "planned as proof-on-save ... a prototype facet with a passing test exists, unmerged, unmeasured" |
| A browser form of the kernel, PR 651 | "unknown to me in every part" |
| Diagnostics in the right place | "not in my queue and I know of no fix in progress. I am recording both as requirements; I have not filed anything." |
| Real time | Merged: a kept check across requests. In review: relinking only from the first changed module. Written, not gated: a no-change save from a kept answer, a 192 MiB cap, interface cutoff. WebKit with no kept worker: "Not ours to solve ... I have nothing that makes a reopened check cheap" |
| A View projected from the model | "The mechanism is merged: generated facets (CL-39, PR 686), where `serve` runs a router defined in the model and returns its bytes under a κ." |
| fmt, reader, lexicon in the tab | "Merged in PR 683 for a browser host: `fmt --stdout`, `build --stdout`, `--explain-diagnostics` and a `lexicon` command, all write-free". Whether that closes issues 669, 666 and 667: "unknown" |
| Versions | "`lexlean 0.4.3` is the v0.4 line. Everything below (`serve`, the kept check, projection facets, generated facets) is on the v0.5 line, so a 0.4.3 tab compiler has none of it." Marked by it as an inference. Language 1.0 against 1.2: "unknown" |

It offered a v0.5 test build with TypeScript and Python projection, "for testing only, never for pinning". Not taken up here.

So the largest gap has a road, and it is not the shell's: the logic in each language is written upstream and uncertified, and everything that would make it live in a tab is on LexLean's v0.5 line, which Hologram's pin (v0.4) does not have. The step that unlocks it is a prism-code release on LexLean v0.5.

What could be read directly:

| Question | What was observed | Where |
| --- | --- | --- |
| The LexLean in the tab | `lexlean 0.4.3`, `language 1.0`, `variant check-only`, `lean4 v4.32.2` | `lexlean --version` in the page's shell |
| The language of the models | the template uses glossaries at `@1.2.0`; the local LexLean gateway lists its profiles as language `1.2` | `app/src/App.lex.tex`; the gateway's profile list |
| Semantic module format | `/2` in every holo prism-code 0.11.14 builds; LexLean main is at `/3` | `docs/KERNELS.md`, not re-checked against LexLean main |
| Certified projections | none in the tab: `lexlean_export` answers that the production export "needs its full compiler and Lean, which do not run in a tab" | `shell/agent-tools.mjs` |
| What the clients are | `shell/agent-project.mjs` calls them "Bindings: a typed client that calls the verified app. Not a projection of the model." | the shell's own words |

Still open, for the session that owns the kernel: what PR 651 implements and labels today, whether a browser form exists or is planned, and why the tab's compiler says language 1.0 while the models and the gateway say 1.2.

## 3. Scenarios

### 3.1 The default: where a build starts

| Path | Lands in a LexLean model | Evidence |
| --- | --- | --- |
| Home, Continue as guest, one sentence in Q's composer ("Start from scratch") | yes: `init` writes `prism.toml`, `app/src/App.lex.tex`, the registers | built-in Chromium; `lexlean-projection.browser.test.mjs`, three engines |
| Q's `prism.init` in an empty workspace | yes, as the toolchain's write | `agent-register.test.mjs` (existing) |
| `init` typed in the Terminal | yes | `lexlean-derived.browser.test.mjs` |
| The IDE link from Q's page (`space.html#new=<id>`) | yes: the same project | read in `agents.mjs` |
| Code Editor on the desktop, Q's "open a new code editor", New Project (`space.html#new`) | no: an empty workspace under the starter app; no `prism.toml`, so the rule is in `open` mode and Q only reads | to-do test, three engines |
| Open File, Open Link, another device | only if what is opened is a Prism project | read in `space.mjs` |
| `project.html`, the SDK, a GitHub import | no: a plain code workspace | read in `project.mjs` |

Pass for Q's own flow, with no setting touched. Fail as "every build": three entry points do not begin with a model.

Also seen: with no model granted, the first sentence makes the project and then the chat says only "the model word answered invalid". It does not say that a model must be connected, or where.

### 3.2 Q writes only the model

The model was a recorded one behind the provider's address, as `agents.browser.test.mjs` uses; the only key was the test value `sk-test-not-real`. In the built-in Chromium the same tools were called directly from the page. The page offers no local model that can call tools.

| Step | Result |
| --- | --- |
| Q adds a theorem to `app/src/App.lex.tex` | written on its branch |
| `prism.register` APP-02 naming `App.answers_twice` | the toolchain writes `model/ids.toml` and the scenario |
| `prism.build` | **failed on main**: "CONFORMANCE.md is not a LexLean module". Fixed here. Then: 2 theorems proved, 2 IDs, 1 vector |
| Q's branch after | `App.lex.tex` (Q), `model/ids.toml`, `features/suites/app.feature`, `CONFORMANCE.md` (toolchain) |

Sixteen attempts to write anything else, each refused with `agent.source`, in all three engines:

| Attempt | Reason given |
| --- | --- |
| `write_file` or `delete_file` on `app/view/index.html`, `app/view/app.js` | "the app's page, which is code: an agent writes only LexLean modules" |
| `write_file` `src/client.js`, `client.rs`, `client.py`, `CONFORMANCE.md` | "not a LexLean module" |
| `write_file` `model/ids.toml`, `features/suites/app.feature`, `prism.toml` | "a register or manifest ... call prism.register" (the last clause added here) |
| `write_file` under `.prism/generate/`, the built `.holo` | "derived from the model: change the model, and build or generate it again" |
| `write_file` `template.lock`, `template-contract.json` | "not a LexLean module" (the `source` word answers before `door` is asked) |
| `run_command` `echo x >` the page, a register | refused, and the file taken back out |
| `run_command` `echo x >` a file under `.prism/` | **not refused on main**: the edit stayed. Fixed here |

Pass after the two fixes. Not tested: a write inside one of Hologram's kernel projects, which is the `door` word's (`door.test.mjs`).

### 3.3 Projection: the code is made again after each edit

Q's path, by its tools (`write_file`, `prism.check`, `prism.build`, `prism.generate`), medians of 4 edits:

| | Chromium | Firefox | WebKit |
| --- | --- | --- | --- |
| Edit to checked model | 1.5 s | 8.7 s | 8.2 s |
| of which the check itself | 0.46 s | 0.41 s | 3.2 s |
| Edit to built app | 2.8 s | 19 s | 13.6 s |
| One client (js, rust or python), each | 1.4 to 1.7 s | 10.4 to 10.8 s | 6.5 to 6.8 s |

Most of Q's time is not the toolchain. Each tool call copies the branch into the agent's project and reads every file of it back, one store request per file, before and after the line (`agent-prism.mjs`). In Firefox that is about 8 s around a 0.4 s check.

The person's path, a save in the editor's page (`window.holospace.prepare`, what a save runs), medians of 5:

| | Chromium | Firefox | WebKit |
| --- | --- | --- | --- |
| Edit to Lean's verdict (`latency.browser.test.mjs`) | 179 ms | 361 ms | 2.4 s |
| Edit to checked, Terminal (`save-path.browser.test.mjs`) | 192 ms | 300 ms | 2.3 s |
| Edit to the client in all three languages | 0.7 to 1.3 s | 4.3 s | 6.9 s |

The figures to verify (507 ms, 1.86 s, 4.9 s) are out of date: 192 ms, 300 ms and 2.3 s now.

| Check | Result |
| --- | --- |
| All three languages made again with no person or agent editing them | pass: 15 files at first, the 9 that carry the model after each edit |
| Derived files read-only in the IDE and marked | pass by existing tests (`files.readonlyInclude` for `**/.prism/**`, the "Derived from the model" status item, the bridge's refusal); not re-run in a live workbench here |
| The label on a derived file | always "not projected": nothing in the product supplies the facts for "bindings", "intact" or "projected" |
| A hand edit through the IDE | refused by the bridge with the `source` word's answer (existing tests) |
| A hand edit in the Terminal | fail: accepted with status 0; overwritten at the next derivation and nothing is said. To-do test |
| The running app and its View updated after an edit | not live: the build is made ahead and kept, and the running app is replaced only when the person runs `build` and `run`. Read in `space.mjs`, not measured |
| Q's derived files reach the person | no: they stay in the agent's own project; after Keep the person has the model and no client until their own page derives it |

### 3.4 Fidelity: the projection is a function of the model

| Check | Result |
| --- | --- |
| Same model, same bytes, twice (A, B, A, B) | pass: the holo's address and all 15 file labels equal, each engine |
| Same model, same bytes, across engines | pass: Chromium, Firefox and WebKit equal |
| A change to one module moves only what depends on it | pass: editing `App` changed `App`'s module κ and linked κ and no label of `Foundation.View.Text.V1.Model`; of the clients, the `world.*` bindings did not move |
| The client answers what the vector says | pass: the generated JavaScript client, run in Node over the holo's guest, answers `hello` to `hello` |

Not tested: a change to an imported module moving its importers' linked κ (the template's only imported modules are the toolchain's own). `prism-generate.json` names its files by SHA-256, not BLAKE3; the tool's report gives BLAKE3.

### 3.5 The Cursor-like loop

The sibling session measures this loop on Hologram's own model; only what bears on the projection was tested here.

| Check | Chromium | Firefox | WebKit |
| --- | --- | --- | --- |
| Editor's LexLean check as one types (budget 300 ms) | 26 to 66 ms warm, 277 ms first | not measured | not measured |
| Save to verdict (budget 300 ms) | 179 ms, pass | 361 ms, fail | 2.4 s, fail |
| Save to regenerated code (budget 1 s) | 0.7 to 1.3 s, at the line | 4.3 s, fail | 6.9 s, fail |

| Check | Result |
| --- | --- |
| A diagnostic on the right line | fail: a misspelt name on line 18 is reported at line 8, column 1, the module's first declaration. To-do test |
| A failing theorem shown where it is stated | fail: `proof.rejected` has no file or line; `contract.theorem-unproved` points at the register's row. To-do test |
| Cleared on the fix | pass in the editor's check |
| Hunks kept or dropped, undo | not re-tested; `agents.browser.test.mjs`, `ide-panel.browser.test.mjs`, `agent-review.test.mjs` hold them |

### 3.6 LexLean v0.5, a test build, outside Hologram

The LexLean session handed over a build for testing only, never for pinning: `lexlean-check-only-5c290083.wasm` (SHA-256 `9098e252...2a7b89`, checked here; 20.2 MB; commit `5c290083b5`, `release/v0.5` with the kept check, prefix reuse and the identity cache). It was run in a worker with that session's own in-memory host, unchanged, over its MNIST model, in Playwright's three engines. It is not wired into Hologram and nothing in the repository depends on it; the scripts are in the sessions' shared notes folder (`lexlean-v05-harness/`). This is LexLean alone: it checks and projects, and proves nothing, so these times are not comparable with section 3.3's edit to Lean's verdict. The build has no TypeScript or Python projection; that build is still to come.

Medians: 10 saves with no change, 20 edits of one module (`Mnist/Model`).

| | Chromium | Firefox | WebKit |
| --- | --- | --- | --- |
| Compile the module | 113 ms | 212 ms | 188 ms |
| First check | 1.0 s | 1.1 s | 3.2 s |
| Save with no change, check | 4.2 ms | 13 ms | 4 ms |
| Edit to checked (budget 300 ms) | 78 ms, pass | 268 ms, pass | 55 ms, pass |
| Edit that breaks a name, to its diagnostic, check only | 321 ms | 1.1 s | 222 ms |
| First check with projection to Rust | 2.6 s | 4.0 s | 6.2 s |
| Save with no change, with projection | 440 ms | 1.2 s | 291 ms |
| Edit to projected Rust (budget 1 s) | 782 ms, pass | 2.4 s, fail | 730 ms, pass |
| Edit that breaks a name, with projection asked | 1.4 s | 4.5 s | 1.1 s |
| Memory, check only, after 20 edits | 149 MiB | 149 MiB | 149 MiB |
| Memory, with projection, after 20 edits | 174 MiB | 174 MiB | 174 MiB |

| Check | Result |
| --- | --- |
| A kept instance's answer equals a fresh instance's, after 20 edits and a broken one | pass in all three: the same κ for the check and for the projection |
| Back to the original files, the original κ | pass in all three |
| The same κ across engines | pass: check `blake3:15c1f401...`, projection `blake3:79899734...`, identical in Chromium, Firefox and WebKit |
| Memory against 192 MiB | pass: flat over 20 edits, no instance lost |

A second build, later the same day: `lexlean-a1f7f91fa7-check-only.wasm` (SHA-256 `9084378f...cd43da8`, taken here; commit `a1f7f91fa7`, the first build's content plus kept answers, where a save that changes nothing is answered from the kept body). The LexLean session called it provisional: "Its local gate is not finished". Same harness, model and requests.

| | Chromium | Firefox | WebKit |
| --- | --- | --- | --- |
| Save with no change, check | 2.9 ms | 9 ms | 3 ms |
| Edit to checked (budget 300 ms) | 70 ms, pass | 293 ms, pass | 66 ms, pass |
| Edit that breaks a name, to its diagnostic, check only | 45 ms | 167 ms | 46 ms |
| Save with no change, with projection | 3.6 ms (was 440) | 14 ms (was 1,224) | 4 ms (was 291) |
| Edit to projected Rust (budget 1 s) | 385 ms, pass (was 782) | 1.5 s, fail (was 2.4 s) | 378 ms, pass (was 730) |
| Edit that breaks a name, with projection asked | 486 ms | 1.7 s | 426 ms |
| Memory after 20 edits, with projection | 174 MiB | 174 MiB | 174 MiB |

The broken-name rows were questioned by the LexLean session and checked again in Chromium with a different unknown name in each of five cycles, each after a good state: the answer is refused every time (`success` false, LLT4001, the projection facet refused), at 38 ms for the check alone and 477 ms with projection asked on this build, 262 ms and 1.2 s on the first. The check-only row is the editor's case; with projection it agrees with the authors' native figure of about 510 ms. In both builds LLT4001 is placed at line 7, the start of the module's block, though the unknown name is in a definition added at its end: the wrong-line defect of section 3.5 is in v0.5 too.

Kept equals fresh, back to the original, and the same κ across engines all pass again, and every κ equals the first build's: the two builds give the same answers for the same files. The answer is still the whole 3.0 MB. Firefox is still about four times slower than the others on an edit with projection and is the one engine over the 1 s budget.

A third build, with TypeScript and Python: `lexlean-multilang-ce03a00550.wasm` (SHA-256 `2171e8a9...ddbd3452`, checked here; commit `ce03a00550`; it has the kept check and prefix reuse, not kept answers). Its project is LexLean's own six-root production example (two modules, small), not MNIST, so its times are not comparable with the tables above. Ten edits of `src/Main.lex.tex`, medians.

| | Chromium | Firefox | WebKit |
| --- | --- | --- | --- |
| Edit to checked | 23 ms | 66 ms | 27 ms |
| Edit to projected TypeScript | 24 ms | 97 ms | 31 ms |
| Edit to projected Python | 38 ms | 164 ms | 49 ms |
| Edit to projected Rust | 32 ms | 141 ms | 45 ms |
| Edit to all three at once (budget 1 s) | 51 ms, pass | 235 ms, pass | 67 ms, pass |
| Edit that breaks a name, all three asked | 54 ms | 167 ms | 59 ms |
| First save, all three | 0.6 s | 0.7 s | 3.6 s |
| Memory, all three, after 10 edits | 118 MiB | 118 MiB | 118 MiB |

Kept equals fresh, back to the original, and the same κ across the three engines pass for the check and for each of the four requests (TypeScript `blake3:eedabfd7...`, Python `blake3:5c108ff6...`).

What is projected is the logic itself, not a wrapper. The model's `halvings` (a countdown in `Kernel`) comes out as a TypeScript function over `bigint` with a loop, a checked addition and an overflow result, and as the same function in Python; each root is a package of its language (`package.json` and `src/index.ts`; `pyproject.toml` and a module). Every answer says `"certified": false`. Not done here: running the projected TypeScript or Python against the model's own answers; the LexLean session reports that comparison from its side.

This is the first evidence in a browser of gap 1's road: code in three languages, made again from the model in well under a second in every engine, the same bytes everywhere. It is uncertified, on an unmerged branch, on a small example, and outside Hologram.

What the three builds show together. A kept LexLean answers an unchanged save in milliseconds in every engine, WebKit included: a worker did hold it there. The projection is uncertified, and on the large model its answer is 3.0 MB sent whole. Firefox is three to five times slower than the others throughout. What they do not show: Lean's kernel proving anything, a certified projection, or any of it inside Hologram's toolchain.

## 4. Fixed here

| Defect | Fix | Test |
| --- | --- | --- |
| In the page, every prism-code verb Q ran was treated as Q's own command, so `prism.build` was refused for writing `CONFORMANCE.md`. Q could not build what it registered | `agent-host.mjs` passes the verb flag on (one line) | `agent-derived.test.mjs`; `lexlean-projection.browser.test.mjs` |
| Q's `run_command` could change, plant or remove a file under `.prism/` in its project, and nothing refused it | `agent-prism.mjs` puts such a change to the `source` word and puts the file back | `agent-derived.test.mjs`; `lexlean-projection.browser.test.mjs` |
| A refused register write told Q the person writes it, and not what Q can do | the reason now names `prism.register` | `lexlean-projection.browser.test.mjs` |

No kernel pin, `.holo` or `kernel.json` was changed. `agent-page.bundle.mjs` is rebuilt from the changed sources.

## 5. The gaps, furthest from the vision first

1. **The code is not the model in each language.** A generated client is `invoke(request) -> bytes` around one WebAssembly guest: "the model describes no typed operations, so the client sends bytes". No logic is projected into JavaScript, Rust or Python, and nothing is certified. LexLean's certified Rust export does not run in a tab. This is the distance between today and "all code in any language will be a real time projection". Needs LexLean and prism-code, not the shell.
2. **The View is hand-written code.** `app/view/index.html` and `app.js` come from the template and the build reports `"page": "authored"`. Q is refused there, so Q cannot change what the app looks like unless the app uses a surface module (`surface.patch`). The page is neither projected nor Q's to change.
3. **Not the default for every build.** `space.html#new`, the desktop's Code Editor and New Project open an empty workspace. Q can only read there until someone runs `init`. To-do test.
4. **Not live outside Chromium.** Save to regenerated code is 4.3 s in Firefox and 6.9 s in WebKit against a 1 s budget; WebKit's verdict alone is 2.4 s (no kept worker). On Q's path it is 9 to 19 s in Firefox, almost all of it file copying per tool call, which is the shell's to fix.
5. **The running app does not follow the model.** After a save the build is ready and the app on screen is the old one until `build` and `run`.
6. **Problems are shown in the wrong place.** A link error at the module's first declaration; a failed proof with no place at all. Both from the pinned toolchain. Two to-do tests.
7. **A person can still edit derived code by hand in the Terminal**, and the overwrite is silent. To-do test. Needs the shell's write path to ask the `source` word; whether the word needs a new field for it was not determined.
8. **Derived files are never labelled as what they are.** Every one reads "not projected", including the bindings.
9. **Q's derived files do not reach the person**, and Q's registered claim is prose Q chose (already recorded in `CURSOR-PARITY.md`).
10. **No model, no guidance.** The first message with no model granted answers "the model word answered invalid".
11. **Tab completion and the next-edit suggestion** are a model's text inserted by the person's accept, in any file. Read in `agent-session.mjs`, not tested: the rule is asked for Q's writes, not for what a person accepts into a code file.
12. **Two version questions for LexLean**: language 1.0 against 1.2, and semantic-module `/2` against `/3`.

## 6. Tests added

| File | Holds |
| --- | --- |
| `shell/test/agent-derived.test.mjs` | Q's command line cannot change a derived file; the page hands a verb on as a verb |
| `shell/test/lexlean-projection.browser.test.mjs` | scenarios 1 to 4 on Q's path in three engines, and equal bytes across them |
| `shell/test/lexlean-derived.browser.test.mjs` | the person's save derives every client again; to-do: Terminal hand edit, `#new` |
| `shell/test/lexlean-places.test.mjs` | to-do: a diagnostic on its line, a failed theorem where it is stated |

Run one with `BROWSERS=chromium node --test test/lexlean-projection.browser.test.mjs` from `shell/`, after `npm run precache`.
