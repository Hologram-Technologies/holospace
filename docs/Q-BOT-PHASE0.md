# Q bot, Phase 0: the Linux machines, measured

Phase 0 of `docs/prompts/Q-BOT-PROMPT.md`: measurement only, no product code. Run on 2026-12-05 on one named machine, in Chromium, Firefox and WebKit, with the machines served from a Storj bucket because the IPFS gateways in `shell/machine/sources.json` did not serve this network.

## The answer

`debian` on its console is usable today. In Chromium it reaches a prompt that answers in 9.0 s on a first visit and 6.6 s on a return visit. Before that prompt it fetches 59 MB, and a key echoes in 6.5 ms. That meets two budgets: 60 MB fetched and 30 ms key echo. It misses the 5 s wake budget and the 1.5 GB memory budget.

The two desktops are not usable on any budget today:

- Debian's desktop draws its screen at 18 s, but its shell never answered within the 120 s the page allows.
- Alpine's desktop answers at 97 s.

Most of that wait is the machine standing still while one 4 KiB piece after another is fetched over the network: 83 to 89 s of Alpine's 95 to 102 s. A return visit fetches 96 to 300 MB again, because nothing the page fetched by range is kept.

Of the "fully functional" list in section 7.0, two lines pass today (`systemctl is-system-running` answers `running`, and a file written to `/workspace` reaches the holospace's workspace) and one passes in part (a desktop opens). The rest fail or cannot run: the Debian image has no compiler, no Python, no git and no curl, and with no way out for the guest `apt-get update` answers 502.

## The machine

| | |
|---|---|
| Computer | ASUS ROG Flow Z13 GZ302EA |
| CPU | AMD Ryzen AI MAX 390, 12 cores, 24 threads, 3.2 GHz base |
| RAM | 28 GB (29,687,091,200 bytes) |
| GPU | AMD Radeon 8050S |
| OS | Windows 11 Home 10.0.26300 |
| Browsers | Playwright 1.56.1: Chromium 141.0.7390.37 (headless shell), Firefox 142.0.1, WebKit 26.0; all headless |
| Node | 22.21.0 |
| Network | home broadband; the machine's parts came from `link.storjshare.io` |
| Load | other Claude sessions ran browser tests and builds at the same time. Free memory fell as low as 1.4 GB and free commit to 0.4 GB, and one run was killed by it. Every figure here is under that load. |

These are measurements on one machine, not benchmarks.

## Where the machines came from

On this network neither gateway in `shell/machine/sources.json` served the release:

- `ipfs.filebase.io` had its TLS connection reset. The local DNS answers 81.99.162.48; 1.1.1.1 answers 57.129.37.40, which works.
- `gateway.pinata.cloud` answered 429 with a Cloudflare challenge after about 15 MB.

A page opened here failed with `machine.fetch`.

At the owner's request, the released objects of `debian`, `debian-desktop` and `alpine-desktop` and the catalog (`blake3:4c897b82…`) were copied into a Storj bucket, `holo-linux`. They were fetched from Filebase through 1.1.1.1's address, with the owner's yes, and each was held to its BLAKE3 label. The bucket holds 635 objects, 2.7 GB, uploaded in 503 s.

Its public link, which does not expire, is `https://link.storjshare.io/raw/jwzzna5hwljfanr7jjkokbsxelsq/holo-linux/<64 hex>`. It answers with `Access-Control-Allow-Origin: *` and `Cache-Control: public, max-age=31536000, immutable`, and served a 17 MB object in 1.0 s here. Every run below opened the page with `#kappa=` naming that folder, so Storj is the first place asked.

- **One fault seen.** The first share link worked from 15:10 to about 15:19 UTC and then answered 403 "Access denied" to every object, while the bucket stayed intact. The owner made a second, then a third with no expiry. A watcher asked the third every minute from 15:26 to the end of the session, and it answered 200 every time.
- **Not changed.** `shell/machine/sources.json` is not changed by this work. Adding Storj to it is the owner's decision.

## Method

`shell/bench/q-bot-phase0.mjs` drives Playwright's browsers the way the existing tests do. It serves `shell/` on 127.0.0.1, but never `shell/machine/dist/`, so a part can only come from the places the page names. It then opens the page a person opens:

`space.html#app=<holo-linux's label>&holo=./fixtures/holo-linux.holo&os=<debian | debian-desktop | alpine-desktop>`

It writes one JSON line per run. `shell/bench/q-bot-phase0-summary.mjs` turns those lines into the tables below. `shell/bench/serve.mjs` serves the same page for looking at by hand.

Each run records:

- **Prompt answers.** The time from navigation to the page's `machine:ready` event with `answered: true`. That event fires when the guest's shell has run the page's clock command and printed its prompt again, the first moment a person or Q could use it. A run whose shell did not answer within the page's own 120 s is shown as "never".
- **First command answered.** `window.holospace.ask("echo ok-$((6*7))")` returning `ok-42`.
- **First frame.** The page's `machine:screen` event.
- **Click answered.** A right click in the middle of the screen, every 2 s, until the screen redraws more than 40 KB. This is a weak signal: a screenshot did not show a menu, so treat it as "the screen changes after a click", not "the desktop is usable".
- **Cold.** A new browser context: no HTTP cache, no service worker, no storage. Three runs.
- **Warm.** A new page in the context of the last cold run, after the whole machine had streamed in. Three runs.
- **Bytes.** Playwright's response sizes, body and headers, summed per host, up to the prompt.
- **Memory.** The browser's process tree from Windows (`Win32_Process`, once a second): the largest single process's private bytes at peak, and the whole tree's.
- **Key echo.** 40 keys at random gaps of 40 to 80 ms, each written to the console the way a terminal writes one, timed to the first output after it.

## 1. Wake to a usable prompt or desktop

| Machine | Engine | Cache | Prompt answers, s | First command answered, s | First frame, s | Click answered, s |
|---|---|---|---|---|---|---|
| debian | Chromium | cold | 9.0 (8.5 to 9.1), n=3 | 9.5 (9.1 to 9.5) | no display | no display |
| debian | Chromium | warm | 6.6 (5.6 to 8.0), n=3 | 6.9 (5.7 to 8.4) | | |
| debian | Firefox | cold | 70.6 (69.7 to 78.2), n=3 | 71.1 (70.2 to 78.7) | | |
| debian | Firefox | warm | 7.0 (6.8 to 7.0), n=3 | 7.4 (7.3 to 7.5) | | |
| debian | WebKit | cold | 16.4 (11.2 to 26.7), n=7 | 17.4 (11.6 to 28.2) | | |
| debian | WebKit | warm | 10.9 (10.3 to 14.5), n=3 | 10.9 (10.4 to 14.5) | | |
| debian-desktop | Chromium | cold | never (shell silent at 135 to 151 s), n=4 | never within 30 s more | 18.2 (14.6 to 31.0) | 67.7 (59.8 to 158.3), unverified |
| debian-desktop | Chromium | warm | never (129 to 137 s), n=3 | never within 30 s more | 7.1 (6.6 to 16.3) | 63.7 (52.0 to 64.2), unverified |
| alpine-desktop | Chromium | cold | 97.0 (95.2 to 102.1), n=3 | 97.2 (95.4 to 102.5) | 11.7 (11.6 to 12.1) | 98.6 (98.5 to 104.3) |
| alpine-desktop | Chromium | warm | 64.4 (64.2 to 76.0), n=3 | 64.7 (64.4 to 76.2) | 6.3 (4.9 to 7.8) | 76.7 (64.7 to 137.1) |
| debian-desktop | Firefox | cold | never (shell silent at 144 s), n=1 | never within 30 s more | 20.1 | 87.2, unverified |
| debian-desktop | Firefox | warm | never (129 s), n=1 | never within 30 s more | 5.1 | 50.9, unverified |
| debian-desktop | WebKit | cold | failed at 18.5 s with `space.failed`, n=1; a re-run to capture the message was still queued when this was written | | | |
| alpine-desktop | Firefox | cold | 91.5, n=1 | 92.2 | 11.1 | 94.0 |
| alpine-desktop | Firefox | warm | 66.6, n=1 | 67.4 | 3.4 | 68.6 |
| alpine-desktop | WebKit | cold | 26.2, n=1 | 27.1 | 17.5 | 56.4 |
| alpine-desktop | WebKit | warm | 79.1, n=1 | 79.5 | 14.5 | 80.0 |

Firefox and WebKit desktops ran once each, cold and warm, to fit the session; Chromium three times. Firefox stood still 120 s on 691 to 1,034 on-demand pieces in the Debian desktop and 59 to 76 s on 415 to 434 in Alpine's. WebKit's cold Alpine desktop fetched only 24 pieces on demand (7.7 s) and answered at 26 s; its warm run fetched 401 (62 s). Why one run needed so few is not known.

Medians, with the least and most in brackets.

**WebKit's cold runs.** The seven cold runs were taken in two batches, 11.2 to 12.6 s at 15:16 and 16.4 to 26.7 s at 16:47, with more of the machine's memory taken by other work the second time. The spread is the load, not WebKit.

**Firefox's cold wake** took 70 s three times, against 7 s warm. In those runs Firefox's on-demand piece fetches were retried 2 or 3 times, and Chromium's never were. Two hours later, with the same link, Firefox's first wake in the key-echo run answered in 17.1 s. Whether the 70 s comes from Firefox's synchronous range request to Storj failing at first is not settled.

**Inside the Debian desktop:**

- The shell did answer later: during the Firefox ESR run, its first command came back after 86 s more, and the guest's clock was then set.
- The screenshot at "click answered" shows Xfce with Firefox ESR's welcome page and no menu.
- The panel clock still showed the snapshot's time (2026-04-13 20:35), because the page's clock command had not run yet.

**Why the desktops are slow.** Before the prompt, a desktop fetched 388 to 977 pieces on demand, each a synchronous range request that stops the machine until it returns:

| Machine | Pieces fetched on demand before the prompt | Time the machine stood still for them | Wake |
|---|---|---|---|
| alpine-desktop, Chromium, cold | 430 to 432 | 83.1 to 89.2 s | 95.2 to 102.1 s |
| debian-desktop, Chromium, cold and warm | 388 to 977 | not recorded (the field was added after these runs) | over 129 s |
| debian, Chromium, cold | 29 | about 3 to 4 s | 8.5 to 9.1 s |

The hot and warm packs are what the machine touched while it was built (`shell/machine/build-x64.mjs:558-580`): 25 idle chunks, the framebuffer's pages, and three console commands. Nothing in that trace moves the pointer, redraws Xfce or runs Firefox, so on resume the desktop reaches for hundreds of cold pieces at once.

**Why a warm desktop is barely faster.** The warm runs fetched 96 to 304 MB again from Storj. The page fetches cold pieces as `Range` requests from a synchronous XHR (`shell/machine-pieces.mjs:150`). The HTTP cache keeps none of them, and the page keeps no piece of its own between visits.

## 2. Bytes fetched before the prompt, first visit

| Machine | Chromium | Firefox | WebKit |
|---|---|---|---|
| debian, all of it | 59.3 MB (59.3 to 61.9) | 54.4 MB (37.3 to 54.4) | 52.5 MB (51.5 to 55.7) |
| debian, of that from Storj | 54.0 MB | 49.2 MB | 47.1 MB |
| debian, warm | 9.9 MB (2.6 to 22.5) | 15.3 MB | 22.1 MB |
| debian-desktop | 321.0 MB (180.1 to 322.5) | see below | see below |
| alpine-desktop | 153.2 MB (148.5 to 154.8) | see below | see below |

About 5.3 MB of each first visit is the page itself (its modules, the kernels, the app).

**Debian's whole machine** streamed in 5 to 19 s after the prompt, 111 to 151 MB in all. The Debian desktop still had 23,064 of its pages absent after 10 minutes and 913 MB; the Alpine desktop was all in after 279 s and 775 MB.

## 3. Key press to echo, `debian`

| Engine | Median | 90th percentile | Least to most | Keys |
|---|---|---|---|---|
| Chromium | 6.5 ms | 8.9 ms | 4.7 to 25.8 ms | 40 |
| Firefox | 23 ms | 30 ms | 16 to 466 ms | 40 |
| WebKit | 16 ms | 16 ms | 15 to 599 ms | 40 |

Firefox and WebKit round their timers to whole milliseconds. One run per engine.

## 4. Peak tab memory, one machine running

The largest single process's private bytes at its peak, then the whole browser's:

| Machine, state | Chromium | Firefox | WebKit |
|---|---|---|---|
| debian, at the prompt, cold | 2,335 MB (1,592 to 2,335); tree 2,411 MB | 2,677 MB (2,115 to 2,755); tree 3,261 MB | 4,678 MB (3,759 to 5,846); tree 6,056 MB |
| debian, warm | 1,525 MB; tree 1,904 MB | 2,325 MB; tree 2,882 MB | 4,699 MB; tree 6,150 MB |
| debian, all of it in and the workloads run | 3,092 MB; tree 3,363 MB | 3,034 MB; tree 3,614 MB | 4,511 MB; tree 5,146 MB |
| debian-desktop | 2,532 MB; tree 2,621 MB | | |
| debian-desktop with Firefox ESR started in it | 4,593 MB; tree 4,975 MB | | |
| alpine-desktop | 2,341 MB; tree 2,426 MB | | |

Private bytes count the WebAssembly memory the browser reserved and touched, not only what the guest uses: the guest has 1 GiB. WebKit's web process holds two to three times what Chromium's does, for the same machine.

## 5. Bytes stored after a first and a second suspend

**Not possible today for the machines Q would use.** The page that runs a named machine (`space.html`, `shell/space.mjs`) has no suspend at all: the machine runs until the page is closed. Suspend exists only on the kernel console (`console.html`), and only for machines that come as one whole snapshot: the small RISC-V machine, Holo Linux, v64 and Alpine x64.

Those need `shell/machine/dist/machine.json`, which `npm run machine` builds. That build failed here, fetching the Alpine mirror (`ECONNRESET`, the same blocked gateway).

There is a second limit in the emulator itself (hologram-compute at 858e093). `suspendNamed` fetches every absent page first and emits every piece again on every call: it is not incremental (`x64_pager.rs:208-221`, `x64.rs:9572-9583`). A suspend by name would have to filter by label on the page's side, through `suspendNamedTo`.

The repository's own CI run 47513051551 (main at f653241, 2026-12-05, GitHub's Ubuntu runners, not this machine) logged these figures for the console's machines:

| CI, console machines | Chromium | Firefox | WebKit |
|---|---|---|---|
| Small RISC-V Linux, first suspend | 39 MB of 540 MB in 1.9 s | 39 MB of 540 MB in 3.9 s | job failed |
| Small RISC-V Linux, second suspend | 15.6 MB in 1.5 s | 12.7 MB in 3.1 s | 12.7 MB in 1.2 s (an earlier step) |
| Holo Linux (RISC-V), suspend | 108 MB new of 604 MB in 2.4 s | 108 MB new of 604 MB in 6.0 s | |
| Alpine x64, suspend | 180 to 197 MB new of 180 to 211 MB in 3.6 to 3.7 s | the same bytes in 7.4 to 11.8 s | |
| The store | OPFS | OPFS | |

## 6. Firefox ESR inside `debianDesktop`

Run in Chromium only. The snapshot already holds Firefox ESR open on its welcome page, drawn at the first frame (18 s). Restarted from root's shell, it had drawn no window 25 s later in either of two runs (screenshots kept with the results, not in the repository). The first timing loop looked for xdotool or xwininfo, which the image lacks, so its window times are void. A re-run that watches the screen itself was queued but had not finished when this was written. **Not settled:** Firefox ESR's start time and whether it loads a page. It cannot load a network page today: the guest's network refused all 3 connections it tried.

## 7. Speed against native, three workloads in `debian`

**The workloads as asked cannot run.** The `debian` image has no `gcc`, `cc`, `tcc`, `clang`, `make`, `python3`, `git`, `curl` or `wget`, and `apt-get` cannot install them, because the guest has no way out (section 8). It has `perl`, `tar` and `gzip`, so the three workloads are run with what is there, and natively with the same script (`shell/bench/workloads/image.sh`) and the same files:

| Workload asked | Run instead | What it is |
|---|---|---|
| Compile a small C file | `gzip -9` of an 8.4 MB tar | compiled C doing CPU-bound work; the compile is not possible |
| A Python loop | `perl loop.pl` | `loop.py`'s loop: three million iterations, sum 5999999 |
| Unpack an archive | `tar xzf archive.tar.gz` | 400 files, 8.4 MB, 1.1 MB gzipped; `mkarchive.py` makes the same bytes every time |

**Not measured in the guest.** The guest run of `image.sh` was queued in all three engines but had not finished when this was written. The native side is done:

| Native, five runs, median | perl loop | `tar xzf` | `gzip -9` |
|---|---|---|---|
| WSL2 Ubuntu (perl 5.40.1) | 167 ms | 30 ms | 994 ms |
| Windows, Git Bash (perl 5.42.2) | 208 ms | 451 ms | 1,052 ms |

The guest's CPU reports SSE2 and nothing newer: no SSE3, SSSE3, SSE4.1, SSE4.2, POPCNT or AVX. That is the x86-64-v1 baseline, as Holo Linux's `Kernel.Cpu` records. The guest has one CPU and 959 MB of RAM.

The asked workloads, natively, for later comparison (`shell/bench/workloads/run.sh`, five runs, median):

| Native | `gcc -O2` of `w.c` | the compiled program | Python loop | `tar xzf` |
|---|---|---|---|---|
| WSL2 Ubuntu (gcc 15.2.0, Python 3.14.4, GNU tar 1.35) | 387 ms | 450 ms | 295 ms | 24 ms |
| Windows (MinGW gcc 15.2.0, Python 3.11.9, GNU tar 1.35 under Git Bash) | 406 ms | 600 ms | 446 ms | 350 ms |

## 8. The "fully functional" list of section 7.0

Run in `debian` from the page, in Chromium, Firefox and WebKit, with the same result in all three:

| Line | Result | Why |
|---|---|---|
| `apt install` of a package from the network | **fail** | `apt-get update` gets `502 Bad Gateway` for every index from `snapshot.debian.org`. The guest's HTTP goes to the page (`shell/machine-net.mjs`), which can only fetch what answers cross-origin requests, unless the router extension is installed. `debian` has no mirror of its own (Alpine's machines have one). Decision B3's `reach` word is not wired yet. |
| `systemctl is-system-running` answers `running` | **pass** | `running`, no failed units |
| A C program and a Python script build and run | **not possible today** | no compiler and no `python3` in the image, and no way to install them |
| `git clone` over HTTPS | **not possible today** | no `git`, no `curl`, and no way out |
| A file written in `/workspace` appears in the IDE | **pass, in part** | The guest wrote `/workspace/qbot-phase0.txt`; the page's workspace link (`shell/machine-workspace.mjs`) copied it out on its next pass (`copiedOut: 1`). That is the workspace the IDE opens, but the IDE itself was not opened to look. |
| A desktop opens | **pass, slowly** | Both desktops draw their screens: Alpine's at 12 s, Debian's at 18 s. Their shells answer at 97 s and after more than 170 s. |
| A browser in it loads a page | **not settled**: Firefox ESR shows its welcome page from the snapshot; a restarted one drew no window within 25 s; no network page can load (section 6) | |
| A sound plays | **fail** | no sound card: `/dev/snd` holds only `seq` and `timer`, there is no `/proc/asound/cards`, and no `aplay` |
| All of it survives suspend, reload and resume | **not possible today** | the page that runs a named machine has no suspend (section 5) |

Two lines pass, two pass in part or slowly, and the rest fail or cannot run.

## The budgets of section 7.5

| Budget | Chromium | Firefox | WebKit |
|---|---|---|---|
| Wake a suspended machine to a prompt Q can use: 5 s, 15 s, 15 s | **missed**: 9.0 s cold, 6.6 s warm | **missed** cold (70.6 s), **met** warm (7.0 s) | **missed** cold (16.4 s), **met** warm (10.9 s) |
| Wake to a desktop the person can click: 10 s, 30 s, 30 s | **missed**: Alpine's shell 97 s, Debian's never; the screens draw at 12 and 18 s | **missed**: Alpine 91.5 s, Debian never | **met once**: Alpine 26.2 s cold, 79.1 s warm; Debian failed |
| First visit, bytes before a prompt: 60 MB | **met**: 59.3 MB (one run of 61.9 MB) | **met**: 54.4 MB | **met**: 52.5 MB |
| Key press to echo, median: 30 ms, 60 ms, 60 ms | **met**: 6.5 ms | **met**: 23 ms | **met**: 16 ms |
| Tab memory at peak, one machine: 1.5 GB, 1.5 GB, 1.2 GB | **missed**: 2.3 GB at the prompt, 3.1 GB at work | **missed**: 2.7 GB | **missed**: 4.7 GB, up to 6.5 GB |
| Stored per machine after a second suspend: under 1 GB | not measurable: no suspend for named machines | the same | the same |

"Wake a suspended machine" is measured as a resume from the published release, because a suspended named machine cannot be made today. A resume from a store already holding the pieces would be faster, by how much is not measured.

## What the numbers say to build

The owner asked for the leanest, fastest way to give Q a fully working Linux in any browser, serverless, making the most of κ addressing and hologram-compute. The measurements point to six changes, in the order of what they buy. Each is grounded in a number above or in hologram-compute's code at 858e093.

1. **Never fetch a piece twice: one store by κ label, shared by every machine.** A label is the plain BLAKE3 of a piece's 4 KiB (`crates/hologram-space/src/substrate.rs:135`), with no machine or version mixed in, so the same piece is the same label everywhere.
   - Within each machine the published pieces are already unique: no repeats and no zero pages.
   - Across machines they are not stored once. `debian` and `debian-desktop` share 73,727 pieces (302 MB, 68% of `debian`), but they sit in different packs and are fetched twice.
   - Nothing is kept between visits, so a warm desktop wake refetched 96 to 304 MB.
   - The fix is a durable store keyed by label, in OPFS from the machine's worker, checked on read: the page asks it before the network, and a piece fetched once is never fetched again, for any machine or version. hologram-compute already has a per-label OPFS store (`crates/hologram-store/src/opfs/js_api.rs`), but it runs on the main thread only and is not built into `holospaces_web`.
2. **Never stand still on a round trip: hot and warm packs from the machine's real first minutes.** 83 to 89 s of Alpine's desktop wake was the machine stopped on about 430 synchronous fetches.
   - Record, at build time, what the desktop touches while the pointer moves, Xfce redraws and Firefox runs, and put that in the hot and warm packs.
   - Fetch the warm pack in parallel with the resume.
   - Longer term, the emulator needs a page fault that yields and resumes: today a missing page halts the machine for good (`x64_pager.rs:62-86`; `Halt::PageMissing` is sticky).
3. **One emulator.** The three machines use three emulator builds (wasm labels `f55b2b00…`, `109d20c6…`, `9ba32d2f…`), so each is fetched and compiled separately. One build for every machine is fetched and compiled once.
4. **Suspend into the same store, by label, incrementally.** A named machine cannot be suspended today. `suspendNamed` emits every piece every time. Filtering by label through `suspendNamedTo`, writing only pieces the store does not hold, makes a second suspend cost only what changed.
5. **Give Q a channel, not a tty.** Q today would type at the console and read the screen until the prompt string comes back. That costs 0.15 to 0.6 s a command on `debian`, and on the Debian desktop the first command did not come back at all. hologram-compute has a task runner over the shared folder (`crates/hologram-emulator/src/machine.rs:52-111`: `.cmd`, `.out`, `.exit`, `.kill` under `/workspace/.hs-tasks/`). Put it in the Debian image, and Q gets a command's output and exit code without parsing a prompt. Stdout and stderr are merged there today.
6. **A way out that needs no server: a κ-addressed package mirror.** `apt` fails because the guest's HTTP becomes the page's cross-origin fetch.
   - The page already serves the guest a mirror of files named by BLAKE3 (`shell/machine-net.mjs`), and Alpine's machines have one; `debian` does not.
   - Publish the Debian packages a person is likely to want (a compiler, Python, git, curl) into the same store, by label. `apt` checks the signatures itself, so where the bytes come from does not matter.
   - Everything else goes through the `reach` word and the page's own fetch, as decision B3 says.

Unchanged by the numbers: decision B6 (`debian` on the console by default, a desktop only when a task needs a screen) is right by a factor of ten in wake time. The machine is shared and is not a security boundary; the boundary is each agent's grants, as decision B5 says.

Phase 2 (the machine as Q's computer) was started on 2026-12-05 in its own session, stacked on Phase 1's PR #103, with these findings as its brief.

## Holo Linux

`ListAgents` was run twice, at about 14:47 and 15:38 UTC. No session about Holo Linux was listed either time, so the questions of section 14 were not sent and nothing here is Holo Linux's answer. Silence is not agreement.

## What could not be measured

- **A phone.** No phone was available to this session (section 11 asks for one).
- **Suspend of a named machine.** There is no suspend for it (section 5). The console's local build also failed on the blocked gateway.
- **The compile workload and the Python loop as asked.** There is no toolchain in the image (section 7).
- **The desktops' click.** The "click answered" times only show that the screen changed after a right click; no menu was seen on screen.
- **Firefox and WebKit desktops.** One run each, cold and warm; WebKit's Debian desktop failed with `space.failed` and its message was not captured.
- **Clean conditions.** Every figure was taken while other sessions ran browser tests and builds on the same machine.
- **The cause of Firefox's 70 s cold wake.** Not settled (section 1).

## Reproduce

From `shell/`, after `npm run precache`. `K` is the Storj folder, or any place serving the release by label:

```powershell
$K = "kappa=https://link.storjshare.io/raw/jwzzna5hwljfanr7jjkokbsxelsq/holo-linux/"
node bench/q-bot-phase0.mjs wake  --engine chromium --os debian --runs 3 --hash $K --out bench/results.jsonl
node bench/q-bot-phase0.mjs echo  --engine chromium --os debian --hash $K --out bench/results.jsonl
node bench/q-bot-phase0.mjs shell --engine chromium --os debian --script bench/workloads/guest.json --hash $K --out bench/results.jsonl
node bench/q-bot-phase0.mjs shell --engine chromium --os debian --script bench/workloads/guest-image.json --hash $K --out bench/results.jsonl
node bench/q-bot-phase0.mjs esr   --engine chromium --runs 2 --hash $K --shots bench/shots --out bench/results.jsonl
node bench/q-bot-phase0-summary.mjs bench/results.jsonl
```

Natively, from `shell/bench/workloads/`: `sh run.sh . 5` and `sh image.sh . 5` (and the same in WSL). `python mkarchive.py` makes `archive.tar.gz`. `node bench/serve.mjs` serves the page to look at by hand.
