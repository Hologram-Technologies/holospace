# Q's computer: Phase 2 of the Q bot brief

Written 2026-12-05 and 06. Executes Phase 2 of `docs/prompts/Q-BOT-PROMPT.md`, built on Phase 1 (`docs/Q-BOT-PHASE1.md`).
*Measured* means run here; *not verified* means not checked.

## 0. Read this first: what does not meet the bar

- **Sleeping is slow: 177 s in Firefox, 387 s in Chromium, 866 s in WebKit.** About 152 s fetches the disk blocks the guest never read
  (76 packs, about 300 MB, once per browser) and 20 s (Firefox) to 705 s (WebKit) is the emulator's own suspend. The person never waits on
  it (it runs in the background after two idle minutes, and the screen says that closing the tab then keeps the machine
  as it was at its last sleep), but against "fast" it is a miss. The cause is in hologram-compute; the issue text is in
  section 6.
- **Phase 2 is partial**: "Q installs a package" is not met. The guest has no way out to Debian's mirrors (section 5).
- **One machine for Q's home and the IDE's terminal (the owner's point 1) is not in this PR**: a shared worker crashed
  the page whenever the machine slept, in Chromium and Firefox (section 5). Each page runs its own machine.
- **Cold wake is slower than `space.html`'s path**, which Phase 0 measured at 9.0 s (section 4).

## 1. What a person sees

1. They ask Q for something that needs Linux. Q's first try is refused by the kernel, and the Computer tab comes to the
   front by itself with one line and one button: "Q may not use this computer until you say so." **Let Q use it**.
2. They press it. The tab says **Waking…**, then **Ready**. Q's command appears on the console as `Q# <command>`, then
   what came back and `(exit n)`. Q gets the output and exit code, not text read off a screen.
3. The tab always says "One computer for you and your agents. It is not a wall between them: what each agent may do is
   its grant."
4. They type a line in the tab, or press **Take over**: the line runs on the console and Q's next command is refused
   ("Not sent: you hold the computer. Hand it back and Q carries on."). **Hand back** returns it.
5. Two minutes without use, or **Sleep now**: **Going to sleep… Close the tab now and it wakes as it was at its last
   sleep.**, then **Asleep**. After a reload, Q's next command wakes it as it was.
6. If a wake fails: "It could not wake. Check your connection, then press Wake." The technical reason is only on hover.

Nothing is configured first: the machine's parts come from the owner's Storj folder by default (B17), it sleeps after
two idle minutes, and its RAM is the published machine's (1 GiB). No address, label, engine or image is shown or asked
for. Technical words that still show: `Q#` before Q's commands, and `/workspace` in the B16 folder line of the IDE.
Screenshots per step were not taken.

## 2. Decisions and the kernel

- **The `tool` word (HK-27) gains a class and a field**, not a new word. Effect `machine`; field `machine`: whether the
  person gave this caller their Linux machine. A machine call with no machine given, or over a read grant, is
  `effectBeyondGrant`; a tainted session uses the machine only on the person's fresh yes. Five more theorems
  (`toolInv014Holds` to `toolInv018Holds`, `linear_arithmetic`), five more examples, a planted defect.
- **The `source` word (HK-71) gains a principal, `machine`, answered `outside`** (decision B16): a write from the
  machine never lands in a project's tree. Two more theorems, a refusal row `HK-711` with its `@rejects` scenario and a
  vector answered `outside`, a planted defect. The IDE's `/workspace` link asks it before copying a guest file into a
  Prism project there, and says "Linux files stay in Q's computer; move one into the project from the IDE." A project
  changes only through Q's branch (LexLean, kept after `lexlean_check`) or the person's own hand.
- **Agent kernel** (`prism-code` 0.11.14 in `agent/`): 279 of 279 theorems, 518 of 518 vectors, `verify` passes,
  `defects` 11 of 11 caught (HK-27's by 1 theorem and 2 vectors; HK-71's by 2 theorems and 2 vectors).
  `node tools/derive.mjs --check` passes.
- **The exec word (HK-30)** decides each `machine.run` as `run_command`: run mode, whether the command reaches the
  network, taint. **The hold word (HK-97)**, unchanged: a third surface, `machine`, held once for the page.
  **Taint (HK-31)**: a look at the screen taints the session, and so does a command that reached the network.
- **Deny by default**: the machine is given only by the person's own settings on the home (`machine: true`), read at
  each turn. Named agents and helpers inherit Q's, never more.
- **Words** are Hologram's model's: 24 records in `ui/app/src/AgentDesk.lex.tex`, now 12 refusals (UI-02, proved).
- **B16** (Linux files stay in Q's computer) and **B17** (the owner's Storj folder first) are in
  `docs/qortara/governance-actions/q-bot-decisions.json` and section 13 of the brief. B16 was chosen by an agent at the
  owner's direction; B17 is the owner's own words, "for now". Neither is verified by the Qortara runtime.
- **The machine is the one Holo Linux names** (B8): `test/q-computer.test.mjs` asks the verified
  `fixtures/holo-linux.holo` for `holospace.machine` and checks it names the release's catalog. v64 stays in the
  catalog and CI as before.
- **Which store backing is used** (OPFS or IndexedDB) decides nothing about what may happen, only where bytes are kept,
  so no kernel word decides it.

## 3. How it is built

| File | What |
| --- | --- |
| `shell/machine-tasks.mjs` | The task runner: the page writes `/workspace/.hs-tasks/<id>.cmd` (and `.cwd`); a bash loop in the guest runs it in a session of its own, stdout to `.out`, stderr to `.err`, the exit status to `.exit`, written last and whole; `.kill` ends the process group. Hologram-compute's convention (CC-53). It starts with bash builtins only. |
| `shell/machine-worker.mjs` | Writes the runner into the shared folder at each wake and starts it in the hidden line that already sets the guest's clock, so the Debian image is not rebuilt. `sleep()` suspends by name into the store. |
| `shell/machine-store.mjs` | Every piece once, by its BLAKE3 label: OPFS with synchronous access handles, 1,024 pieces a write; where a worker has no OPFS, IndexedDB (batches as records, read ahead before the emulator asks). |
| `shell/machine-pieces.mjs` | A piece the browser holds is taken from the store; of a pack only the runs it lacks are fetched; the hot pack overlaps the emulator's load; before a sleep the disk blocks it lacks are fetched in parallel. |
| `shell/agent-machine.mjs` | Q's computer: wake, run, look, input, sleep when idle, wake on use; the sleep's manifest kept in the holospace's store under the person's tag. |
| `shell/agents-aside.mjs`, `agents.mjs`, `agent-tools.mjs`, `agent-hold.mjs`, `agent-session.mjs`, `agent-host.mjs` | The Computer tab, the grant, the tools, decided and followed. |
| `shell/machine-workspace.mjs`, `space.mjs` | The IDE's `/workspace` link, asking the source word before a file enters a project (B16). |

Every piece is checked against its label by the emulator before it takes it (`resumeLazy`, `providePage`), whether it
came from the network or the store.

## 4. Measurements

Machine: AMD Ryzen AI Max 390, 28 GB, Windows 11 Home; Chromium 141.0.7390.37, Firefox 142.0.1, WebKit 26.0
(Playwright 1.56.1). Debian from the owner's Storj folder over the owner's network. One run each unless said.

The acceptance journey, `test/q-computer.browser.test.mjs`, on the branch after merging main (`e7526e8`), one run per
engine (`MEASURED` lines), the IPFS gateways unreachable throughout:

| Measure | Chromium | Firefox | WebKit |
| --- | --- | --- | --- |
| Journey passes (grant refused then given, exit code, script, take-over refused, hand back, sleep, reload, wake as it was) | yes | yes | yes |
| Wake from the published machine to a shell Q can use | 39.6 s | 38.6 s | 39.6 s |
| First command, including that wake | 63.3 s | 65.4 s | 65.4 s |
| First command alone (it starts the runner) | 23.5 s | 26.4 s | 25.2 s |
| A later command (a script) | 3.2 s | 7.3 s | 6.5 s |
| Take-over to Q refused (press to the hold word's answer) | 12 ms (kernel 0.2 ms) | 25 ms (kernel 1 ms) | 26 ms (kernel under 1 ms) |
| Store backing | OPFS | OPFS | IndexedDB (no OPFS for a worker here) |
| Sleep, all of it | 387 s | 177 s | 866 s |
| of which fetching unread disk blocks (76 packs, once per browser) | 151 s | 153 s | 152 s |
| of which the emulator's suspend | 218 s | 20 s | 705 s |
| Pieces named by the sleep / new ones stored | 108,796 / 1,184 | 108,795 / 1,182 | 108,796 / 1,176 |
| Wake from the person's sleep after a reload, to a shell | 10.2 s | 9.1 s | 9.0 s |
| Pieces fetched again on that wake | 0 | 0 | 0 |
| Bytes fetched on that wake (records, manifests, indexes; no piece) | 11.7 MB | 11.7 MB | 11.7 MB |
| Stored in the browser for the machine | 110,000 pieces, 450 MB, and a 4.3 MB manifest | the same | the same |
| Requests to the IPFS gateways | 0 | 0 | 0 |
| Requests from Q's home to anything but the site, the machine's labelled objects and the model | 0 | 0 | 0 |

The emulator's suspend reads every disk block back through the store, one synchronous ask each (about 77,000): Firefox
answers from OPFS in 20 s, Chromium in 218 s, and WebKit, whose IndexedDB store has read the machine into memory first,
in 705 s. A read-ahead of 256 pieces in Chromium crashed the page and was taken out. The fix that removes all of it is
the emulator's (section 6).

Against section 7.5 (provisional budgets, B7):

| Budget | Target (Chromium / Firefox / WebKit) | Measured | Met |
| --- | --- | --- | --- |
| Wake a suspended machine to a prompt Q can use | 5 / 15 / 15 s | 10.2 / 9.1 / 9.0 s from the person's sleep | Firefox and WebKit yes; Chromium no |
| First visit, bytes before a prompt | 60 MB | not measured by this test (Phase 0: 55 MB on `space.html`'s path) | not verified |
| Key press to echo | 30 / 60 / 60 ms | not measured by this test (Phase 0: 6.5 / 23 / 16 ms) | not verified |
| Tab memory at peak | 1.5 / 1.5 / 1.2 GB | not measured by this test (Phase 0: 2.3 GB Chromium, 4.7 GB WebKit) | not verified |
| Stored per machine after a second sleep | under 1 GB | 450 MB plus 4.3 MB | yes |

The cold wake (38.6 to 39.6 s) is far from Phase 0's 9.0 s for `space.html`'s path; the runner's first start is part
of it (section 5).

## 4a. A live stress test in the browser pane (Chromium inside the Claude desktop app, 2026-12-06)

Run by hand through the same `computer.run` Q's `machine.run` calls (no model, so no turns), on `localhost`, the
machine from the owner's Storj folder with nothing configured. The pane was hidden for most of it, so the page ran as
a background page: these times may be slower than the headless runs in section 4.

| What | Result |
| --- | --- |
| The image | Debian 13, 141 packages, 1 CPU, 959 MB RAM, 1.5 GB disk (354 MB used), 4 GB `/workspace`. Has perl, openssl, mawk, sed, grep, tar, gzip, nano, less, top, systemd, ip, ping. Has no gcc, make, python3, git, curl, vim, sqlite3 or jq. |
| First wake, nothing configured | 38.1 s to Ready; first command answered 54.6 s after the call |
| A command's output and exit code | `uname` stdout, a line on stderr, `exit 7` came back as 7 |
| systemd | `systemctl is-system-running`: running; 7 services; 483 journal lines this boot |
| A program | a perl prime sieve: 5,133 primes below 50,000 |
| Cryptography | openssl: an RSA-2048 key made, a message encrypted and decrypted |
| A service | a perl HTTP server on 127.0.0.1:8080 in the guest, a client over TCP: `HTTP/1.0 200 OK` |
| Four processes at once | four perl jobs in parallel, each summed 1 to 1,000,000: 68 s on the one core |
| An archive | 73 files packed, unpacked and checked identical by sha256 on the guest's disk: 21 s |
| Heavy CPU | 64 MB from `/dev/urandom` hashed with sha256: 5 min 22 s. The emulator ran about 76 million guest instructions a second |
| The 9p folder | a 64 KiB file into `/workspace` in 1.0 s; 64 MB into `/workspace` did not finish in 2 min (stopped) |
| Limits | a command past its time stopped with exit 143 in 4.6 s; 300,000 lines clipped to the last 64 KiB (1.9 MB counted as dropped) |
| An agent's folder | `cwd` scout ran in `/workspace/scout` |
| Take-over | the person's line ran on the console and the hold line said so; Hand back returned it |
| The IDE | Holo Linux's app in `space.html` attached to the home's machine and printed the file Q had written |
| Sleep, reload, wake | asleep in 184 s of suspend (1,223 new pieces); after a reload, Ready in 13.5 s with Q's files there and `uptime` continuing (13 min) |
| `apt-get update` | 502 Bad Gateway from Debian's mirrors: the guest has no way out (section 5) |

What the run found: the `/workspace` link the IDE runs (`machine-workspace.mjs`) reads every file of the folder every
2 s, so thousands of files written there slow the machine for every page attached to it; writing large files through
9p is slow. Work belongs on the guest's own disk, with `/workspace` for what the person should see. The default image
lacks the tools most tasks need (a compiler, Python, git), and without a way out it cannot install them: fully
functional needs either a richer image or apt through a source that answers browsers.

## 5. Not done, and why

- **`apt install` (item 5, the `reach` word, B3)**: not built. Checked on 2026-12-06: `deb.debian.org` and
  `snapshot.debian.org` send no `Access-Control-Allow-Origin`, so the page's own `fetch` can never read them, whatever
  the reach word decides; PyPI and npm do send it. So B3's "the page's own fetch" gives the guest pip and npm, not apt.
  apt needs a mirror that answers browsers (Debian's packages published by label, as the machines are) or the labelled
  router extension. Follow-up: wire `reach` (HK-87) into `machine-net.mjs` for CORS hosts, and decide apt's source.
- **One machine for the home and the IDE (point 1)**: built with a module `SharedWorker` named by the machine's label,
  and it worked awake (the IDE joined, Q's lines showed in its terminal, files crossed, typing there took the hold). The
  page crashed whenever the machine slept from it: 2 of 2 runs in Chromium, 1 of 1 in Firefox. With a dedicated worker
  every sleep tried succeeded (3 of 3). Taken out (`a208ada`). Next to try: one page owns the machine in a dedicated
  worker, chosen by a Web Lock named by the label, and other pages attach over a BroadcastChannel. Not built.
- **One set of files (point 2)** follows from point 1: the IDE links its own machine's `/workspace` with its workspace
  (both ways, every 2 s, B16 enforced and tested in `test/machine-workspace.test.mjs`), but while each page runs its own
  machine, a file Q writes in the home's machine is not in the IDE's tree or the Library.
- **Cold wake slower than Phase 0's 9.0 s**: the runner's first start reaches parts of the guest the published warm pack
  does not hold, each fetched by one synchronous request. The fix is to record the runner's start into the warm pack at
  the next image build (`shell/machine/build-x64.mjs`).
- **The κ store**: the pieces are not in `shell/store.mjs`'s registry layout. The emulator asks for each piece
  synchronously and `store.mjs` reads asynchronously, so a piece not read ahead would come from the network: a wake
  from the person's sleep took 6.0 s with no piece fetched, against 30 to 100 demand fetches of 0.3 to 1.6 s each.
  Moving to kappa-registry is then an export (packs as κ blobs and an OCI manifest at push time), not built; the
  registry refuses a browser's push today. The owner has not decided.
- **WebKit** (Playwright's WebKit 26.0 on Windows) has no private file system for a worker, so its pieces go to
  IndexedDB, which answers only asynchronously: before a wake or a sleep it reads the machine's pieces into memory
  (about 450 MB), so the emulator's synchronous asks never go to the network. It passes the journey; the memory it costs
  was not measured. What real Safari has is probed by `test/safari.mac.test.mjs` on the macOS CI job (`SAFARI-STORAGE` line).
- **The desktop** (`debian-desktop`) is not wired as Q's computer, and its first minutes are not recorded into its
  packs: both need the image rebuilt. `machine.look` and `machine.input` are tested only on the console.
- **Guest RAM by `Kernel.Profile`**: not wired; the machine's RAM is its published 1 GiB.
- **The catalog's other machines**: the Storj folder holds debian, debian-desktop, alpine-desktop and the catalog; the
  other 22 (alpine, freedos, the boot-sector demos and the rest) answer 404 there and still come only from the IPFS
  gateways, which fail on the owner's network.
- **The desktop's wallpaper** loads through `prism-unsplash.trinity-03d.workers.dev`, a Cloudflare Worker: a computing
  server, on the page a visit starts on. It is not the machine's, and the serverless check covers Q's home only.
- **Licence notice (B15)** and **screenshots of section 1**: not done.

## 6. Issue text for hologram-compute

> **A named suspend reads every disk block it has not seen, and keeps them in the emulator's memory**
>
> `X64Workspace::suspend_named_to` (and `suspend_named`) name the disk through `KappaBacking::names_into`, which for
> each block whose label the sink does not `contains` calls `self.store.get(k)` and puts the bytes into the sink. The
> sink (`Sink` in `emulator/x64.rs`) only knows what it emitted in this suspend, so every unsplit block of a machine
> resumed by name is fetched through the page's synchronous callback and held in the `PageStore`'s `MemKappaStore`. For
> Debian 13 (1 GiB) that is about 77,000 blocks, 300 MB: 151 s of fetching and 210 to 277 s of suspend in Chromium, and
> memory enough that the page crashed when the worker was a SharedWorker.
>
> An unsplit block's label is already its name, and the published manifest names it: the suspend needs no bytes to
> name it. Ask: in `names_into`, name an unsplit block by its label without reading it (or let the caller say which
> labels its destination already holds, e.g. `suspendNamedTo(emit, has)`), and emit bytes only for split or new blocks.
> The label check on resume is unchanged: every piece is still taken only if its bytes are its label.
