# Making Holo Linux fast: hologram-compute, κ-addressing, LexLean and Prism

A plan, not a build. Numbers marked *measured* come from this branch's runs (docs/Q-BOT-PHASE2.md, bench/linux-stress.mjs); *claimed* ones come from hologram-compute commits and PRs and have not been measured in a browser here.

## Where the time goes today

| Moment | Now | What costs it |
|---|---|---|
| First wake (nothing held) | 39 s *measured* | demand misses: the runner's first start is not in the warm pack, so about 30 to 100 pieces are fetched one at a time, 0.3 to 1.6 s each |
| Wake from sleep | 9 to 10 s *measured* | reading the person's pieces from OPFS, then the guest's first touches |
| Sleep | 177 to 866 s *measured* | the emulator reads, hashes and emits every disk block it never read (about 77,000), then every RAM page |
| Guest speed | about 75 MIPS *measured* (Chromium) | interpreter plus compiled blocks; writing out flags is about 40% of Debian's time *claimed* |
| Writing 2 GB to the disk | over 300 s *measured* | each 512-byte sector is hashed, indexed and stored on the wasm heap, then hashed again at sleep |
| Large files in /workspace | slow *measured* | 9p copies byte by byte, with a pager check per byte |

## The idea

Make every byte of the machine a κ-label, and make LexLean decide what is fetched, kept and trusted.

- **Never move what is already known.** A piece the store holds is named by its label and never read, hashed or sent again: at sleep, at wake, and across machines. debian and debianDesktop already share 302 MB of pieces this way.
- **Fetch in the order the machine will touch.** Order packs by a trace of a real wake, not by address.
- **Remember compiled code by label.** Keep the compiled guest code a session made, under the label of the emulator and snapshot it belongs to, and install it at the next wake instead of compiling again.
- **Let a proved word decide.** A LexLean wake word decides each wake's plan: whole pack or ranges, which sources, and the budget before the prompt. Its answer is projected into the worker as data, the way `ui-sync` projects the desk words, because the emulator's 77,000 asks are synchronous.
- **Sign the chain.** The app's holo names the catalog, which names the machine, which names the manifest and its packs. `prism-code attest --subject blake3:<catalog>` lets a visitor check who published the image.

## The steps, ranked by gain for effort

| # | Step | Where | Gain | Effort | Needs the owner |
|---|---|---|---|---|---|
| 1 | Sleep names held pieces without reading them: `suspendNamedTo(emit, has)`, hologram-compute #186 | upstream (draft, ours), then re-pin | sleep from 177–866 s toward seconds; natively 65,532 block reads became 0 and 520 ms became 153 ms *claimed* | small | to merge #186 and publish the emulator build |
| 2 | Re-pin to main (#184), then the JIT branch (lazy flags, TLB-checked dispatch) | upstream, re-pin, rebuild the compiled module | about 7% *claimed* now; the JIT targets the 40% spent on flags *claimed* | small | publish the emulator build |
| 3 | Compiled code kept by κ across sessions: at sleep keep `compiledModule()` under `blake3(emulator) + blake3(snapshot)`; at wake `installCompiled` it | this repo only | the published module took Alpine's `apk add htop` from 12.1 s to 6.4 s *claimed*; a person's own module covers what they actually run | small | no |
| 4 | Wake order from a trace: record the first-touch order of `page` and `disk` during a build-time wake that starts the runner, and cut the hot and warm packs by it | `machine/build-x64.mjs` | first wake from 39 s toward Phase 0's 9 s *measured there* | small to medium | to publish the new packs |
| 5 | Hedged fetch: ask two sources for the same range and take the first that verifies; kappa-registry (blake3 labels, Range, CORS for GET) as another source | `machine-pieces.mjs`, `sources.json` | removes the slowest-source tail; survives a source going down | small | to allow the registry as a source |
| 6 | A LexLean wake word (state machine like HK-98): a piece is used only if it matches its label; a pack is fetched whole only past the lacking share; bytes before the prompt ≤ 60 MB; demand fetches ≤ N | `tools/kernel-words`, projected to the worker | a budget the build can be held to, refused by proof, not by habit | medium | no |
| 7 | 9p with bulk copies and a running byte total | upstream PR | large files in /workspace, likely many times faster (from the code; not measured) | small | publish the emulator build |
| 8 | The disk holds raw dirty 4 KiB blocks and hashes each once, at sleep; BLAKE3 built with `+simd128` | upstream PR | 2 GB writes from over 300 s toward the guest's own speed | medium | publish the emulator build |
| 9 | Several processors: a worker per processor on shared memory (the SMP plan, stage B) | upstream, many PRs; the page needs cross-origin isolation | up to N times on parallel work (make -j); nothing for one command *claimed* | large | yes: isolation breaks the IDE iframe and popup sign-in |

## Recommendation

Build 3 and 6 here now: they need nobody, and they make the most of κ and LexLean. Send 7 and 8 upstream as small PRs next to #186. Then ask the owner once to publish one emulator build carrying 1, 2, 7 and 8, and the trace-ordered packs from 4. Leave 9 until one processor is fast. Two processors at 75 MIPS are still slow, and isolation costs the IDE.

What this plan does not fix: Debian's own mirrors send no CORS headers, so `apt-get` cannot reach them from a browser. A κ-addressed apt mirror (Phase 0's sixth change) is the answer there, and it needs hosting.
