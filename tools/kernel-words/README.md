# Kernel words

How the runtime kernel's rule-table words (HK-17 `blocking`, HK-18 `builtin`, HK-20 `resolve`, HK-21 `tree`, HK-22
`install`) are written. HK-19 `semver` is written by hand.

A word starts as a rule table, `shell/test/specs/<word>.json` (schema `holospace/kernel-spec/1`): its fields and their
values, its outcomes, its rules in order (the first that matches answers), the answer when none does, and the
guarantees it must keep (`properties`: "always" or "never"). The same file is the reference the shell's tests read
again by hand, sharing no code with the kernel.

- `kgen.py <spec> <out-dir>` renders the word's model (`Holospace<Word>.lex.tex`: request parsing, one definition per
  rule, the judge, the answer) and its proofs (`Holospace<Word>Proofs.lex.tex`: each guarantee a theorem, proved by
  Lean's kernel with `linear_arithmetic`).
- `add_word.py <repo> <word> <after-module> "<statement>"` puts a rendered word into the runtime kernel: its import and
  route in `HolospaceRuntime.lex.tex`, its acceptance vectors, its modules in `lexlean.toml`, its row in
  `model/ids.toml` and its scenario in `features/suites/holospace.feature`.
- `cover_word.py <repo> <word>` keeps a word's acceptance vectors to a covering set: one request per rule that answers
  it first, every example, four malformed requests. A list of vectors nests one level per vector and LexLean reads at
  most 1,024 levels, so the kernel cannot carry every combination of every word. The theorems cover every request,
  and the shell's tests (`test/kernels.test.mjs`, `test/tree.test.mjs` and the like) hold the built kernel to the spec
  on every combination.
- `check.py` holds `kgen.py` to what it wrote: every rendered word, rendered again from its spec, must be the module
  in `runtime/app/src` byte for byte. Run it before trusting a change to `kgen.py`.

Then, in `runtime/`: `npx prism-code@0.11.9 build` (it re-locks the project, LexLean judging the lock, regenerates
`CONFORMANCE.md`, proves every theorem and replays every vector), `npx prism-code@0.11.9 verify`, and plant a defect
in one rule to see `check` refuse it by name. Pin the built holo in `shell/kernels/kernel.json`.

## Words written by hand in the agent kernel

Two words of the agent kernel are not rule tables: `hold` (HK-97, who holds the input of a terminal or the app's View)
and `budget` (HK-98, the day's stored budget and the cap on helpers). Their guarantee is about a sequence of acts, not
one request, so each is a small state machine proved as an invariant: one theorem that it holds in the initial state,
and one per action that the action keeps it (LexLean 1.2's form; every proof is `linear_arithmetic`).

- The source is the module itself: `agent/app/src/HolospaceHold.lex.tex` and `HolospaceBudget.lex.tex`, with their
  proofs beside them. `kgen.py` never renders them and `check.py` does not hold them.
- `shell/test/specs/hold.json` and `budget.json` (schema `holospace/kernel-machine/1`) list the module, its theorems,
  its registered refusals and its acceptance vectors. `agent_kernel.py` reads them (`HAND`) for the router, the
  vectors, `model/ids.toml` and the scenarios, exactly as it reads a rule table's.
- Every refusal is a row of its own in `model/ids.toml` with `failure` (the exact answer) and `negative`, a scenario
  tagged `@rejects`, and a vector answered with exactly that text. `agent_kernel.py` refuses to write a word whose
  registered refusal no vector answers.
- `shell/test/q-desk-kernel.test.mjs` holds each to a reference written again by hand, over every request of `hold`,
  600 requests of `budget` and the boundaries, and over sequences: every trace of six acts for `hold`, 40 traces of
  30 acts for `budget`.
- Each has a planted defect in `agent/model/brief.toml`; `npx prism-code@0.11.14 defects` in `agent/` catches it.

`roster` (HK-96) is a rule table like the others; `roster_spec.py` writes it, and its refusals are registered from the
same file.

These scripts decide nothing about a request: the kernel does. They are trusted only for reproducing, byte for byte,
the modules Lean's kernel then proves.
