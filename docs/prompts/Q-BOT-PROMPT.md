# Prompt: Q as a bot with its own computer, native in Hologram

Written 2026-12-05 against `origin/main` at `f653241`. This is a brief for a later session to execute. It is not an implementation.

Words used here. A **bot** is a named, lasting agent with its own conversation, memory, routines and grants; on Hologram's screen it is called an agent (decision B14). A **routine** is a piece of work a bot starts by itself on a schedule or an event. **Take-over** means the person takes the keyboard and pointer of the bot's workspace, and the bot waits. A **kernel word** is one proved decision in Hologram's kernel (a LexLean model built by prism-code into a `.holo`). `VERIFY` marks a statement this brief could not check; check it before you rely on it.

## 1. Goal

Give Q, Hologram's native agent, the experience xAI ships as Grok Bot: a named agent you talk to in one place, that works on a computer of its own which you can watch and take over, keeps files and memory, runs routines, works alongside other bots, and asks before anything consequential. In Hologram the computer is the tab: the embedded IDE, the terminal, Node, the app preview and a Linux machine, with no server of ours.

The bar: seamless, fast, powerful, lean, secure, 100% browser native. The person never sees the machinery. It just works, in Chromium, Firefox and WebKit.

It must also read as Hologram, not as a second product. Section 5 is binding: no new app, no new page, no new visual language.

## 2. Non-goals

- Copying Grok Bot's look, names or avatars. Match the capability and the ease, in Hologram's own interface.
- A hosted service. No cloud VM, no server of ours, no account system beyond Prism ID.
- Pretending. Where a browser tab cannot do what a cloud VM does, say so on screen and in the docs. Section 9 lists the places.
- Solving CAPTCHAs or bot detection, storing card numbers where a model can read them, or acting on a person's accounts without a grant and a fresh yes.
- Building everything at once. Phase 1 ships alone.

## 3. What cannot be done as asked

These are the honest limits, not reasons to stop. Section 13 records how each is answered.

1. **"Runs while I am away" has no serverless form.** A closed tab does not run. Web Push needs a push service. Periodic Background Sync exists only in Chromium for an installed app, and the browser chooses when it fires. A routine can run only while Hologram is open on one of the person's devices. The serverless answer is a device the person leaves on.
2. **"Any website, any browser, nothing installed, no server" cannot all hold.** A page cannot read or drive another site (section 8). Each option gives one of the four up.
3. **A Linux desktop in a tab is far slower than a KVM machine.** Grok's machine has 8 hardware cores and 15 GB. Hologram's emulator runs tens of millions of instructions a second on one thread inside a 4 GiB WebAssembly memory. A desktop with a browser inside it is possible and has been built once; it will not feel like a native machine. Budgets in section 7 say how far to push.
4. **Q writes only LexLean, and the shell is JavaScript with no LexLean model.** Q cannot build this feature by itself today. The executing session writes the kernel words in LexLean and the shell glue in JavaScript, as the repository does now. PR #95 found that live projection of code from the model is not there yet. Section 10.1 narrows this limit: agents, routines and skills are LexLean modules, so Q can write those itself.

## 4. Grok Bot, as observed and as documented

### 4.1 Observed on 2026-12-05

Read in the app's built-in browser on the owner's signed-in account, read-only. No screenshots are kept: every view showed personal data. Described in words.

- **Address.** `grok.com/bot` redirects to the Grok home when the account has no bot plan; the header then shows "Get Grok Bot with Premium". With a plan, each bot has a page at `grok.com/bot/<id>`. So a web client exists, though the public docs describe native apps only.
- **Layout.** Three columns. Left: a sidebar with a "Bots" list above Projects and Chats. One bot is marked primary and pinned; a dot marks unread. Centre: one continuous conversation per bot with a composer ("Message <name>", attach, dictate, voice chat). Right: a details pane that opens from the bot's name.
- **Creating a bot.** A "New bot" button opens one small dialog: a name field, 11 colours, 13 face shapes, a terms line, and "Create Bot". No instructions field. The job is given in the first message.
- **Bot menu.** Pin, Move to new section, Rename, Edit Profile, Mark as Unread, Hide from sidebar, Delete.
- **Details pane.** Avatar and editable name; tabs Details and Library. Details holds: Suggested (one proposed action), Routines (each with a plain schedule such as "Weekdays around 8:00 AM" and an on/off switch), Computer (a thumbnail with a state, "Asleep"), and Voice chat (voice, speed, language).
- **Library.** Filters All, Media, Files. Items are the screenshots the bot shared, each with a caption, and files to download, grouped Today, This week, Older.
- **The computer.** Opening it from "Asleep" showed "Waking up..." and then a live picture of a desktop within about 4 to 8 seconds (two samples, not a benchmark). The desktop is a browser window above a dock with a clock. "Open" enlarges it into an overlay with two controls: "Teach a task" and Close.
- **While it works.** The bot posts short progress messages in plain language ("Signing in now. If it goes through, I will put it in the cart and send you the total to approve"). There is no tool log in the conversation.
- **Asking before acting.** Three cards appear in the conversation. A secure form for a password ("Vault · Secure form"), so the secret is never typed in chat. A secure form for a card. An order card with the merchant, the item, the total and a Pay control. A bank's own check (3-D Secure) is handed to the person.
- **Message actions.** React, Reply, More.
- **Composer menu.** Upload a file; Files.
- **Settings.** Account, Appearance, Behavior, Notifications, Customize, Connect Apps, Skills, Automations, Bots (the Vault: logins, payments, contact info), Data Controls, Billing, Usage. Notifications offers browser notifications "when a Bot finishes a turn". Connect Apps lists connectors by category plus "Add a custom connector". Skills has "New Skill" and four built-ins (docx, pdf, pptx, xlsx). Automations is a gallery of ready-made routines.
- **Not observed.** Mobile, group chats, take-over itself (no input was sent to the bot's screen), a routine running, and one bot handing work to another.

### 4.2 Documented publicly

Read through a summarising fetch on 2026-12-05. Treat every line as `VERIFY` against the page before quoting it. Sources: `docs.grok.com/grok-bot/` pages `overview`, `get-started`, `bots`, `computer-and-apps`, `skills-routines-and-automations`, `chat-and-collaboration`, `approvals-security-and-privacy`, `security`, `files-and-results`, `faq`, `troubleshooting`; `grok.com/news/introducing-grok-bot` (11 Aug 2026); `grok.com/news/grok-bot-1-0` (11 Nov 2026).

- One persistent cloud computer per person, shared by all that person's bots. Each bot has its own screen. Files, cookies and sign-ins are shared, and screens are not a security boundary. This matches the stack the owner pasted.
- Idle computers hibernate. Durable files live in `/workspace`. A reset keeps files and sign-ins and removes installed packages.
- Take-over: "Take control", do the blocked step, "I'm done". Sign-in with SSO, passkeys, CAPTCHAs and card checks are handed to the person.
- Sign-ins come from a vault or a password manager and are filled by reference; the model does not see them. A saved card's number is the stated exception.
- A routine is one bot, one workflow, and a schedule or a trigger (incoming mail, Slack, GitHub). It runs in the cloud with the laptop closed. A public forum thread reports runs starting 10 to 37 minutes late.
- "Teach a task" records up to ten minutes of the person's demonstration into a draft skill.
- Bots hand work to each other by message; the primary bot coordinates; group chats hold two to six bots.
- Memory is per bot: preferences, rules and a dated work log. The person can ask it to remember, correct or forget.
- Each account has one bot email address. Mail from a routine waits as a draft.
- An independent review model checks actions before they run. Cards offer Allow once, Always allow, Deny. The docs say defences against prompt injection reduce the risk and do not remove it.
- No model picker. Usage is a weekly pool.

### 4.3 The stack the owner pasted

Grok bot's own account, unverified: a cloud Linux VM, Debian 13 "trixie", kernel 6.12.113, on KVM; 8 Xeon cores, 15 GB RAM, no swap, no GPU; a 128 GB system disk and a 125 GB data disk; tini as init; per bot a desktop of Xvfb, xfwm4, PulseAudio, and x11vnc with websockify so the app can show and control the screen; tools the bot installed itself (Python, Node, a mail bridge).

Hologram's Debian machine is the same distribution and kernel line (Debian 13, Linux 6.12) with the same window manager (xfwm4). The difference is the engine under it.

## 5. Fit with Hologram's existing interface (binding)

The person must not learn anything new. Every piece below already exists; extend it.

- **One place to ask.** Q's home, `shell/agents.html` (`agents.mjs`), opened from the dock as "Q" (`shell/wm.mjs`, `APPS`). Its sidebar already lists projects and chats. Bots appear in that sidebar. Do not add a page or an app.
- **One panel.** The Agent panel (`shell/ide-extension/media/panel.js`, framed on the home through `agents-panel.html`) is the conversation. Reuse its cards: Run / Skip, Keep / Undo, the helpers card, Restore checkpoint, Keep skill. New cards (a secret form, an approval before a one-way act, a take-over request) follow the same card shape.
- **One workspace view.** The home's right panel already has tabs File, Terminal, App (`shell/agents-aside.mjs`). Add the machine's screen as one more tab using the existing canvas (`shell/machine-display.mjs`). Add the Library to the File tab. No second window system.
- **The desktop.** The Q orb (`shell/q.mjs`, Ctrl+Shift+Space) stays the quick way in and hands anything larger to the home, as now. Windows follow `wm.mjs`: on a narrow screen every window fills the screen, so each tab must work alone at 375 px wide.
- **The IDE.** Q shows files and diffs in Prism IDE through the calls it already uses (`vscode.diff`, `showTextDocument`, the surface preview). Do not build another editor.
- **Interface as data.** New interface text and records are LexLean records under `ui/app/src/`, projected into `shell/ui-surfaces.mjs` by `ui-sync.mjs`, as helper roles are today (`HelperRoles.lex.tex`).
- **One name.** The agent is Q (`shell/agent-name.mjs`). The primary bot is Q. Other bots are Q's named helpers that last; the person names them.
- **Plain progress.** While a bot works, the conversation shows one short line of what it is doing and what comes next, as Grok does. The tool cards stay available behind it, not in front.
- **Nothing to configure first.** A bot starts with the grants Q already has in `agent-grants.mjs` settings and asks for more at the moment it needs them.

Acceptance for this section: a person who knows today's home can create a bot, watch it work and take over without reading anything. Test this with the existing agent-panel browser tests extended, in three engines.

## 6. Capability map

"Have" means on `main`. Paths are relative to the repository root.

| # | Grok Bot capability | Hologram today | State |
|---|---|---|---|
| 1 | One place to talk to a bot | `shell/agents.html`, Agent panel `shell/ide-extension/media/panel.js` | Have |
| 2 | Create and name a bot in one step | No named, lasting agent. Helper roles exist as records (`ui/app/src/HelperRoles.lex.tex`) | Missing |
| 3 | A conversation that is still there tomorrow | Transcript is stored as a κ chain (`shell/agent-model.mjs`), but chat history is memory only and nothing restores it (`shell/agent-session.mjs`) | Partial |
| 4 | A primary bot that coordinates the others | Q starts helpers under the `delegate` word (`shell/agent-helpers.mjs`); helpers do not last and start no helpers | Partial |
| 5 | Several bots working at once | In-tab helpers and best-of-n on separate branches (`shell/agent-parallel.mjs`). No cap on their number. One thread | Partial |
| 6 | Bots on the person's other devices | Signed capsules and an inbox (`shell/agent-capsule.mjs`, `shell/agent-inbox.mjs`, `shell/device-sync.mjs`) | Have |
| 7 | The bot's computer: files, shell, packages | Live tree in OPFS (`shell/vfs.mjs`, `persist.mjs`); Node 22 behaviour with npm (`shell/api.mjs`, `shell/node/`); Prism shell | Have |
| 8 | A Linux machine | Debian 13 with systemd, resumed by name (`shell/machine/base.json`, `shell/machine-app.mjs`) | Have, slow |
| 9 | A Linux desktop with a browser in it | `debianDesktop`: Xorg, Xfce, Firefox ESR, 1 GiB, resumed by name only. No browser test covers it | Partial |
| 10 | Watch the screen live | Canvas with keyboard and pointer (`shell/machine-display.mjs`); terminal (`shell/terminal.mjs`); app View | Have for the person |
| 11 | The bot uses the machine | No agent tool targets a machine's console or display. `run_command` runs the Prism shell only (`shell/agent-tools.mjs`) | Missing |
| 12 | Take-over and hand-back | The person can type into the canvas, but there is no rule for who holds input | Missing |
| 13 | Sleep and wake of the computer | Suspend and resume in 256 KiB chunks (`shell/store.mjs`), lazy resume by 4 KiB pieces (`shell/machine-pieces.mjs`) | Have |
| 14 | Sound | No sound device in any machine. Voice in and out exists for Q (`shell/ide-voice.mjs`, `voice/`) | Missing in the machine |
| 15 | Browse and act on any site | `view_read`, `view_press`, `view_type` on the app's own View only (`shell/agent-drive.mjs`); fetch of granted HTTPS hosts that allow CORS (`shell/agent-web.mjs`). Driving another site is ruled out in `docs/CURSOR-CAPABILITY-MAP.md` | Missing |
| 16 | Vault: secrets filled by reference | Keys sealed in a worker and attached only after `egress` and `secret` allow (`shell/secret-worker.mjs`, `agent-vault.mjs`). No site logins, no secure form card | Partial |
| 17 | Connected accounts | MCP client over Streamable HTTP (`shell/agent-mcp-client.mjs`); GitHub token; no OAuth (`authorize`, HK-82, is specified and not built) | Partial |
| 18 | Routines and schedules | None. `docs/GROK-BUILD-OBSERVED.md` and capability map row 75 record automations as out of scope | Missing |
| 19 | Notifications | No Notification API, no push (`shell/sw.js` only caches) | Missing |
| 20 | Memory per bot | Memories saved on the person's yes (`shell/agent-memories.mjs`, the `remember` word), per workspace, not per bot | Partial |
| 21 | Skills, and teaching by demonstration | Learned and project skills (`shell/skill.mjs`, `agent-extend.mjs`, the `improve` and `extend` words). No recording of a demonstration | Partial |
| 22 | Library of results | Files in the live tree. No list of what a bot produced | Partial |
| 23 | Approvals before consequential acts | The `tool`, `exec`, `apply`, `hunk`, `door` words and the Run / Skip card. The typed one-way-door card and its call sites are listed as missing in `docs/AGENTS-INSIDE.md` §8a | Partial |
| 24 | Untrusted content cannot instruct | The `taint` and `instruct` words; `shell/test/agent-injection.test.mjs` | Have |
| 25 | Voice chat with a bot | In-tab speech to speech (`docs/SPEECH-TO-SPEECH.md`); English only | Have |
| 26 | Mobile | A narrow layout exists; phones are untested | Partial |
| 27 | The bot's own email address | None, and a mailbox needs a server | Out; mail goes through the person's own mailbox (decision B10) |
| 28 | Group chats, team bots, Slack and Teams presence | None | Out of scope here |

## 7. The Linux machine track

### 7.0 The vision, and what "like a local machine" can mean

The owner's words: a Hologram native Linux virtual machine, 100% browser native, fast, lean and fully functional just like a local machine. The repository is `https://github.com/Hologram-Technologies/holo-linux`.

Split the claim in two, because only one half is fully reachable.

- **Fully functional: reachable.** An unmodified distribution boots with its own kernel and init. The person and Q can install packages, compile, run services, use a desktop, a browser and sound, and keep everything across reloads and offline. Acceptance is a fixed list, run in three engines: `apt install` of a package from the network, `systemctl is-system-running` answers `running`, a C program and a Python script build and run, `git clone` over HTTPS, a file written in `/workspace` appears in the IDE, a desktop opens, a browser in it loads a page, a sound plays, and all of it survives suspend, reload and resume.
- **As fast as a local machine: not reachable, and say so.** A browser offers no hardware virtualization, so every guest instruction is translated to WebAssembly. Holo Linux's own README states this limit. The honest target is "fast enough that the person does not wait": instant wake from a snapshot, a responsive shell, and a ratio to native speed that is measured and published per engine on a named machine.

The levers that close the gap, in the order of what they buy:

1. **Never boot.** Resume a suspended machine by name, fetching only the pages touched (`shell/machine-pieces.mjs`). A wake in seconds matters more than raw speed.
2. **Compile, do not interpret.** Hot guest pages compiled to WebAssembly, plus precompiled blocks published with the machine (`installCompiled`). Measure the ratio to native on fixed workloads and make it a tracked number.
3. **Do the work outside the emulator when it does not need Linux.** Node, npm, the IDE, LexLean and prism-code already run in the tab directly and far faster (`shell/api.mjs`: `npm install` of Vite in 1.5 s). Q should reach for the machine only when a task needs a real Linux. This is the largest speed gain available and costs nothing.
4. **More than one core.** Needs cross-origin isolation (decision B4).
5. **More memory.** WebAssembly's 64-bit memory lifts the 4 GiB ceiling where engines ship it. `VERIFY` support in each engine before planning on it.

Keep Holo Linux's three planes: the **kernel** (decisions, proved in LexLean), the **engine** (CPU, memory, devices, compiler; tested against the kernel and outside oracles, not proved), and the **page** (terminal, display, input; tested by browser journeys). The engine and page never decide policy.

### 7.1 What exists

Three engines (`shell/machine/base.json`, `shell/machine-worker.mjs`, `shell/machine-v64-worker.mjs`):

- **Hologram's emulator** (`holospaces_web`, Rust to WebAssembly, fetched by pin). Cores: riscv64 (interpreter), x86-64 with hot pages compiled to WebAssembly, and legacy x86. It runs the Debian, Alpine and desktop machines.
- **v64**, a fork of v86 vendored in `shell/vendor/v64/`. It boots an unmodified Alpine 3.24 ISO. No display is drawn, no network, no sound, no shared folder. The tests call it the older engine.
- **Holo Linux's own engine**: not started. See 7.3.

Machines that matter here, all on Hologram's x86-64 core: `debian` (Debian 13, Linux 6.12, systemd, 1 GiB, snapshot 480 MB), `debianDesktop` (the same plus Xorg, Xfce, xfwm4 and Firefox ESR, 1 GiB, resumed by name because its state is too large for one buffer in a 4 GiB WebAssembly memory), and `x64desktop` (Alpine with Xfce).

Display: a bochs framebuffer drawn to a canvas with WebGPU or 2D, 1024×768, changed rows only. Input: a virtio keyboard and tablet. Files: a 9p folder at `/workspace` synced with the holospace on a timer (`shell/machine-workspace.mjs`). State: suspended in chunks to OPFS, then IndexedDB, then the Cache API.

Network (`shell/machine-net.mjs`, `shell/machine/debian/HTTPS.md`): the emulator has a NIC and NAT. The page answers the guest's connections as HTTP/1.1 and ends TLS itself with a per-holospace certificate authority. Each request becomes a browser `fetch`, so only hosts that allow cross-origin requests answer, unless the optional Chrome router extension is installed (`shell/router-extension.mjs`). No HTTP/2, no WebSockets, no QUIC, and site cookies do not work in the guest. The owner decided in `docs/NET-KERNEL.md` (Q7): no way out to the internet for a guest for now.

### 7.2 Measured

| What | Chromium | Firefox | WebKit | Source |
|---|---|---|---|---|
| Holo Linux (riscv64) to Debian's bash, cold | 19 to 24 s | 130 s | 30 s | `shell/README.md`, `shell/test/browser.test.mjs` |
| v64 to Alpine's prompt, cold | 35 to 40 s | 317 to 353 s on a desktop; about ten minutes on a CI runner | 90 to 101 s; does not finish reliably on CI | `shell/spike/v64/README.md`, the test's comments, CI on 2026-12-05 |
| v64 speed | 57 to 63 million instructions a second | did not finish the loop in 300 s | 14 million | the same spike |
| `apk add htop`, Hologram x86-64 with compiled blocks | 8.6 to 9.4 s | not recorded | not recorded | `shell/space.mjs` |
| Suspend | 2 to 4 s | 9 to 15 s | 2 to 4 s | `shell/README.md` |

Not recorded anywhere: resume time by name for `debian` or either desktop, time to a usable desktop, Firefox ESR's start time in the guest, tab memory at peak, any figure on a phone. The tests log resume times and assert none. No browser test opens either desktop machine.

Known faults: Holo Linux's boot sometimes never starts in WebKit on Linux (issue #72). The emulator's memory passes a gigabyte and is never returned, so the worker is killed on pause. WebKit has no OPFS. Cores are not shared across threads, because the site sends no cross-origin isolation headers (GitHub Pages cannot send them; `docs/ARCHITECTURE.md`).

### 7.3 Holo Linux

No session about Holo Linux was listed on 2026-12-05, so nothing here is its answer. Silence is not agreement. Ask again before you start (section 14).

From the checkouts: `C:\hl\src\holo-linux` and `C:\hl\src\holo-linux-desktop` are two working copies of one repository, `Hologram-Technologies/holo-linux`, on branches `open-systems` and `desktop`. Neither is at the newest ref. Its `origin/main` (2026-12-04, the merge of its PR #10, "Debian's desktop, Xfce and Firefox ESR, beside Debian 13") matches the release this repository pins. Holo Linux today is a Prism app holding a proved model and a pointer: `Kernel.Machine` answers a request with the BLAKE3 label of a machine record, and this repository builds and runs the machine on Hologram's emulator (`Hologram-Technologies/hologram`).

Its README on `main` still says "Phase 1 of six", "No emulator exists yet", engine and page "Not started", and gives the phases: (2) an interpreter boots Alpine on serial, (3) a compiler from x86-64 to WebAssembly, (4) durable disk, suspend, resume, offline, (5) runs under the shell sharing `/workspace`, (6) more than one core, network, graphical desktop. Measured against what this repository runs, phases 2 to 5 are met by Hologram's emulator rather than by an engine of Holo Linux's own, and phase 6 is partly met (a desktop, a partial network, one core). The README is out of date. Decision B8 settles it: Hologram's emulator is Holo Linux's engine.

Proved there and not used here: `Kernel.Profile` (guest RAM a multiple of 256 MiB, at least 512 MiB, at most 3072 MiB and at most half the device's memory; 1 to 8 workers), `Kernel.Record` (display 640 to 4095 by 480 to 4095), `Kernel.Ram`, `Kernel.Paging`, `Kernel.Cpu`. `Kernel.Cpu` records that the engine does not yet reach the x86-64-v2 baseline (SSE3, SSSE3, SSE4.1, SSE4.2 absent). `VERIFY` what that excludes: current Chromium builds and some distributions need it.

### 7.4 Gaps to a full desktop in the tab, ranked

1. **Speed to a usable desktop.** Unmeasured. Measure first; everything else depends on it.
2. **Q cannot use the machine.** No tool, no grant, no rule for input.
3. **A real network for the guest.** Cookies, WebSockets and HTTP/2 are absent, so a browser inside the guest cannot use most sites even with the extension.
4. **Memory.** A 4 GiB ceiling for the emulator, 1 GiB guests, a tab that does not return memory, and phones.
5. **Sound.** No device. A virtio sound device feeding an AudioWorklet is the usual shape.
6. **More than one core.** Needs cross-origin isolation, which the site cannot send today.
7. **Comforts.** Clipboard, resize of the guest display, file drag and drop.
8. **WebKit and Firefox.** Boot faults and a 5 to 9 times slowdown.
9. **Licences.** `shell/README.md` says the kernel's and BusyBox's licences and source offers must be stated before this is more than a preview.

### 7.5 Budgets

Provisional targets (decision B7). Measure the baseline in Phase 0 and bring back the numbers before any becomes a gate.

| Budget | Chromium | Firefox | WebKit |
|---|---|---|---|
| Wake a suspended machine to a prompt Q can use | 5 s | 15 s | 15 s |
| Wake to a desktop the person can click | 10 s | 30 s | 30 s |
| First visit, bytes fetched before a prompt | 60 MB | 60 MB | 60 MB |
| Key press to echo, median | 30 ms | 60 ms | 60 ms |
| Tab memory at peak, one machine | 1.5 GB | 1.5 GB | 1.2 GB |
| Stored per machine after a second suspend | under 1 GB | under 1 GB | under 1 GB |

One machine per person, shared by that person's bots, as Grok does. Each bot gets its own terminal. Separate screens per bot are a later step and only if memory allows.

## 8. The web actions track

### 8.1 What a page can and cannot do

- **Same-origin policy.** A page cannot read another origin's document or script against it.
- **Frames.** Most sites refuse to be framed (`X-Frame-Options`, CSP `frame-ancestors`). A framed site that does load is still unreadable and cannot be clicked by script.
- **Fetch.** `fetch` to another origin returns a readable answer only if the site sends CORS headers. Few do for their pages.
- **Cookies.** A cross-origin `fetch` cannot carry the person's session in any way the page can use, and Hologram sends `credentials: "omit"` by rule.
- **Tabs.** A page can open another site in a new tab. It cannot see or drive it.

So a page cannot act on a site. Something outside the page's sandbox must.

### 8.2 The options

| Option | How | Serverless | Any browser | Nothing to install | Acts on any site | Risk |
|---|---|---|---|---|---|---|
| A. Sites' own APIs and MCP | Call a site's API or MCP server with a token the person granted (`authorize`, HK-82, to build; `shell/agent-mcp-client.mjs` exists) | Yes | Yes | Yes | No: only sites that offer one and answer a browser | Lowest: scoped tokens |
| B. A browser inside the in-tab Linux machine | Firefox ESR in `debianDesktop`, its screen on the canvas, Q reads frames and sends input | Reaches hosts that answer a browser; others need the extension | Yes for the screen; the network is Chromium only today | No, while it needs the extension | Not yet: no cookies, WebSockets or HTTP/2 in the guest | Low: sessions live in the guest, away from the person's own browser |
| C. An extension driving the person's own browser | A Hologram extension opens a dedicated window and reads and acts in it for Q | Yes | No: desktop Chromium and Firefox; Safari needs an app; almost no phones | No | Yes | Highest: it holds the person's real sessions |
| D. The person's browser driven over a local bridge | A local program speaks WebDriver BiDi to a browser profile; the page reaches it on loopback, as the MCP bridge does (`shell/mcp-bridge/`) | Yes, but it is a native program | Desktop only | No | Yes | High, though a separate profile limits it |
| E. A labelled relay | A host somebody runs fetches pages, or runs a browser, for the tab | No; must be labelled "not serverless" (`docs/GUARANTEES.md` #20) | Yes | Yes | Reading: yes. Acting: only with a remote browser, which is a hosted service | The relay sees everything |

### 8.3 Recommendation

Build in this order, and say on screen which path a bot is using.

1. **A first.** It is the only option that meets every constraint, and it is the safest. It needs the `authorize` word and a connect flow. It covers mail, calendars, code hosts and anything with an MCP server.
2. **C for arbitrary sites**, in a dedicated window, never the person's everyday tabs, with a grant per site. It is fast, it works on real sites with real sign-ins, and it has no server. It breaks "any browser" and "nothing to install", so it is offered, not assumed, and labelled. The router extension already in use is the starting point.
3. **B as the isolated path**, once the machine track gives the guest a full network. It keeps a bot's sessions out of the person's browser, and it is the only path where the person can watch and take over a real screen. Expect it to be slow.

Do not build E for acting. D is C with more to install; skip it unless the owner wants a path with no extension store.

You must measure before you commit: for A, C and B, the time from "do this on site X" to the first action and to done, on three fixed tasks (read a page behind a sign-in, fill and submit a form on a test site you host as static files, download a file), in each engine where the option exists. Bring the numbers and confirm or overturn this order.

## 9. The target experience

As the person meets it.

1. **Ask in one place.** Open Q. Type or speak. Q answers, and for work, starts.
2. **See the work.** Beside the conversation, the workspace shows what Q is touching: the file in the IDE, the terminal, the app preview, the machine's screen. It follows Q without being asked. One line in the conversation says what is happening.
3. **Take over.** Click into the terminal, preview or screen. Q stops sending input at once and says it is waiting. "Hand back" returns it. The person always wins.
4. **Files that last.** What a bot makes is in the workspace and in a Library list, there after a reload and offline. The machine sleeps when idle and wakes with its state.
5. **More than one agent.** "New agent", a name, done. Q stays primary and coordinates: it hands tasks to bots and helpers, shows each one's state on the existing helpers card, and merges results only after they pass their checks. A person can talk to any bot directly.
6. **Routines.** "Every weekday at 8, do X." The routine appears in the bot's details with a switch. The screen says plainly: it runs while Hologram is open on one of your devices; choose a device to leave on, or it runs when you next open Hologram and tells you it was late.
7. **Being told.** While Hologram is open, a finished turn or a question raises a notification if the person allowed it. When it is closed, nothing arrives; the inbox shows it on return. Say so.
8. **Asked first.** Before anything that spends, sends, publishes, deletes or cannot be undone, a card states what, where and whether it can be undone, with Allow once and Deny. Secrets are typed into a secure form the model never reads.
9. **On other devices.** The same bots, by Prism ID. A task can run on another of the person's devices, as capsules do now.

## 10. Architecture

Rules that hold throughout:

- Every decision is a proved kernel word in LexLean, built by prism-code 0.11.14. A new word starts as an ID in `agent/model/ids.toml`, a rule table in `shell/test/specs/<word>.json`, theorems, vectors and at least one planted defect that a gate refuses (`AGENTS.md`, "Gate quality"; examples in `docs/Q-HARNESS.md` §7). Follow `tools/kernel-words/README.md`.
- Prefer a new field on an existing word to a new word. Add a word only for a new decision.
- Q writes only LexLean modules where a Prism project exists (`source`, HK-71) and never the frozen core (`door`, HK-92). Nothing in this work loosens either.
- Code in other languages is a projection of the model. Where the projection does not exist yet, write the JavaScript by hand, hold it to the word's table by test as `shell/test/kernels.test.mjs` does, and record the gap.
- Sub-agents and bots act under `delegate` (HK-34): grants no wider than the sender's, an expiry, a signature, a proof before a result is kept.
- Everything read from the web, from a machine's screen showing a web page, from mail, from an MCP tool or from another bot is tainted (`taint`, HK-31). Only the person clears taint. Tainted content never becomes a rule (`instruct`, HK-33).
- A bot gets a capability only by grant: files, network hosts, the machine, each account, each site. A bot's grants are a subset of Q's, which are a subset of the person's settings (`shell/agent-grants.mjs`).

Held to Prism's and LexLean's own rules (the `prism` skill, `AGENTS.md` R1 to R6, `tools/kernel-words/README.md`):

- **One source of behaviour.** Rules, bounds, refusals and theorems live in the `.lex.tex` modules. Never edit what a build wrote. No fallback rule beside the model; where JavaScript must repeat a rule on a hot path, a test holds it to the word's table on every request.
- **Three kinds, kept apart.** A theorem Lean's kernel proved is *built*. A standard is *imported* and cited from its authority (the same-origin policy, CORS, the Intel manual for the CPU), never restated as a local theorem. A timing, a budget or a speed ratio is *open* and is never called proved.
- **State it first.** Each capability starts as a row in `model/ids.toml` with its level, statement and theorems, and a scenario under `features/suites/`, so `check` fails first for what is not there.
- **No stubs.** No `sorry`, no undeclared axiom, no placeholder, no flag hiding unfinished behaviour. A phase ships whole capabilities or does not ship them.
- **Typed failures.** Every refusal a new word can give is a named answer with recovery text, a `failure` row, a `@rejects` scenario and at least one vector answered with exactly that text. "Not while the person holds the screen", "this site has no grant", "the routine's grant was withdrawn" are answers, not errors.
- **Locked imports.** Through the committed `lexlean.lock`; never edited by hand. `template.lock` is not edited.
- **Deny by default.** `prism.toml` grants nothing a word does not need. An agent's grants follow the same rule: empty until given.
- **Closed vocabulary.** LexLean refuses a guessed form. Read the skill's `references/lexlean-1.2.md` before the first edit, and write bounded inputs with total matches. In an ordered rule table, test the boundary values so an earlier rule never shadows a later one.
- **The loop.** `prism-code check` after every edit, then `build`, then `verify`, each exiting 0, with the version this repository pins (0.11.14), not `@latest`. Then `node tools/derive.mjs --check`.
- **Never weaken a gate to pass it.** Repair the rule in the model.
- **Known mismatch.** PR #95 found the tab's LexLean reports 0.4.3, language 1.0, while the models use 1.2 glossaries. Confirm with the LexLean session which version checks a new word in the page before relying on in-page checks.

### 10.1 Making the most of LexLean and the Prism SDK

The rules above are the floor. These are the places where the two tools do work that would otherwise be hand-written JavaScript. Use each, or record why not. The verbs named here (`generate`, `record`, `replay`, `attest`, `defects`, `run`) are all in `npx prism-code@0.11.14 --help`, checked 2026-12-05; none was run on this repository's kernel holos for this brief, so try each on one word before planning around it.

**An agent, a routine and a skill are LexLean modules.** This is the main lever. Learned skills are already modules (`app/src/<Name>Skill.lex.tex`, `shell/skill.mjs`). Make a named agent `app/src/<Name>Agent.lex.tex` (its name, role, grants, memory scope) and a routine `app/src/<Name>Routine.lex.tex` (its schedule, its workflow, what it may touch). Three things follow:

- Q can create and change agents and routines itself, because the `source` word already lets it write `.lex.tex` in a Prism project. "Every weekday at 8, do X" becomes a module Q writes and the person keeps. This removes most of limit 4 in section 3 for this feature.
- Nothing is kept until `lexlean_check` passes, as helpers' branches are kept today.
- They sync, diff, review and undo like any other file, with the hunk review and checkpoints that exist.

**The interface is LexLean data.** The agent list, the details pane, the cards and their words are records under `ui/app/src/`, projected by `ui-sync.mjs`. Then Q can read and patch them through `surface.read` and `surface.patch`, and the preview follows its branch.

**Stateless words as rule tables.** A decision that depends only on the facts of one request (`roster`, the `drive` and `authorize` rules, the new `delegate` and `secret` fields) is a table in `shell/test/specs/<word>.json` (schema `holospace/kernel-spec/1`), rendered by `kgen.py`, each `always` or `never` property a theorem proved with `linear_arithmetic`. `check.py` holds the rendered module to its table byte for byte, and `cover_word.py` keeps the vectors to a covering set, because LexLean reads at most 1,024 levels of nesting.

**Words that keep state as invariants.** Some guarantees here are about a sequence, not one request, and a table cannot state them. LexLean 1.2 proves an invariant as one theorem for the initial state and one per action. Use that form for:

- `hold`: after the person takes the screen and before they hand it back, no agent input is accepted.
- the budget: what is spent never passes the limit, and the number of running helpers never passes the cap.
- `routine`: a run starts at most once per due time, and a late run is always reported.

Write these by hand, as HK-19 `semver` is, and say so in `tools/kernel-words/README.md`.

**Numbers proved, not checked at run time.** Bounds are `Nat` arithmetic with explicit ranges, as Holo Linux's `Kernel.Profile` proves guest RAM. Do the same for a routine's shortest interval, an expiry, a display size (`Kernel.Record`) and a grant that only narrows. Design every proof to fit the four kinds Lean's kernel accepts here: `linear_arithmetic`, `decide`, `reflexivity`, `simplify`. Anything else is reported as not proved.

**Generated clients in place of hand-written tables.** `prism-code generate <holo> --out <dir>` writes bindings and a typed client from a holo's world and model (`--lang js`, `rust` or `python`). The shell keeps each word's field order by hand today (`FIELDS` in `shell/agent-kernel.mjs`). Generate the client for every new word, and try it for the existing ones. This is the nearest thing to "code is a projection of the model" that ships today; measure how much hand-written glue it removes.

**A shared agent is a holo.** A template, a skill pack or a plugin that travels between people is a `.holo`: sources, proof and vectors inside, a capability-less guest, `prism.toml` deny by default as its grant manifest. `prism-code verify` judges it before the `extend` word lets it load, as `shell/agent-plugins.mjs` does for plugins. It is fetched by BLAKE3 label from wherever it is pinned, as machines are, so there is no marketplace server. `prism-code check --policy pure-only` is the default policy for one from somebody else; `attest` and `verify-attestation` name its signer when there is one.

**Record and replay.** `prism-code record` and `replay` re-run recorded requests against a build and report any divergence. Use them twice: a routine's decisions are recorded on each run, so a changed kernel can be replayed against real history before it ships; and "teach a task" stores the person's demonstration as a recording that becomes the new skill's acceptance vectors.

**Planted defects as data.** Declare each new word's defects in `agent/model/brief.toml` and run them with `prism-code defects`, as HK-65 is today, so the proof that a gate can fail is repeatable and not a one-off.

**The machine is named by a holo.** Holo Linux already does this: the app answers `holospace.machine` with the BLAKE3 label of a machine record, so the app's label pins the whole machine. An agent's computer is chosen the same way. `Kernel.Profile` decides its RAM and `Kernel.Record` what it may ask of the page.

**The same agent off the page.** `prism-code run` and the headless agent (`shell/mcp-bridge/agent-cli.mjs`) run the same holos on a device with no tab, which is what decision B1's always-on device needs. No second implementation.

**Checks at the speed of typing.** In the tab, `lexlean_check` answers in 197 ms in Chromium, about 1 s in Firefox and 1.8 s in WebKit, while a full `prism-code check` in the tab took 288 s. So Q checks with LexLean on every edit and runs the full build once before a result is kept. PR #95 measured Q's tool path reading every project file twice per call (about 8 s in Firefox); fix that before agents write modules routinely.

Decisions that need a word or a field. Names are proposals; check the IDs are free.

| Decision | Proposal |
|---|---|
| Does this agent exist, and what may it hold | New word `roster`: a named record with grants that only narrow, memory scope and state. A value `to = agent` on `delegate` |
| How many helpers and bots may run, and at what cost | A count and a budget field on `delegate`; the daily budget must be stored, not kept in memory as `dailyBudget` is now |
| May a routine start now | New word `routine`: the person made it, it is on, a device is awake, grants still hold, budget remains, taint is clear or the routine is read-only. A late run is reported, never silent |
| Who holds the input of a terminal, View or screen | New word `hold`: the person's input always takes it; an agent sends input only while it holds; hand-back is the person's act |
| May the agent use the machine | Tools `machine.run`, `machine.look`, `machine.input`, decided by `tool` and `exec` with a `machine` effect class |
| May the agent act on this site | Place the provisional `drive` (HK-80) in the kernel and widen it: site grant, path (A, B or C), taint, password and payment fields refused, submit treated as a `door` |
| May this token be used | Build `authorize` (HK-82) as specified in `docs/CURSOR-CAPABILITY-MAP.md` §5 |
| May a secret be filled | A field on `secret` (HK-24): fill by reference into a named site only; the model never receives the value |
| May the person be notified | A field on an existing word if one fits; otherwise a small word `notify`: only for the person's own bots, only with permission, never with content from a tainted source in the notification text |
| One-way acts | Finish the `door` call sites and the six-field card that `docs/AGENTS-INSIDE.md` §8a lists as missing |

Also place the other provisional words this work leans on (`steer` HK-76, `compact` HK-77) or record why not.

## 11. Phases

Each phase ends with acceptance tests in Chromium, Firefox and WebKit through `shell/test/run.mjs`, measurements written into the phase's report, and a fully green PR. A WebKit skip needs the owner's recorded decision.

**Phase 0. Measure.** No product code. Record the baselines section 7.2 lacks: wake by name to a prompt and to a desktop for `debian`, `debianDesktop` and `x64desktop`; Firefox ESR start in the guest; peak tab memory; the same on one phone; and the ratio to native speed on three fixed workloads (compile a C file, run a Python loop, unpack an archive) on a named machine. Run the "fully functional" list of 7.0 and record which lines pass today. Ask Holo Linux (section 14). Gate: the numbers recorded, and the provisional answers of section 13 (B7, B9) confirmed or changed by the owner.

**Phase 1. Q's desk.** Small enough to ship alone, and it must already feel like the product.
- Bots in the home's sidebar: create with a name, rename, pin, delete. Q is primary.
- A conversation that survives a reload, restored from the stored transcript.
- The workspace follows Q: File, Terminal and App tabs show what Q is touching.
- Take-over and hand-back on the terminal and the app View, decided by `hold`.
- One plain progress line per step.
- A Library list of what the bot produced.
- Words: `roster`, `hold`, the stored budget.
- Acceptance: create a bot, give it a task that edits a LexLean module and builds it, watch the file and terminal follow, take over mid-run and see Q's next input refused, hand back, reload and find the conversation and files. Measure: home ready after load; send to first word of the answer; take-over to Q stopped (target under 100 ms); conversation restored after reload (target under 1 s in Chromium, 2 s elsewhere).

**Phase 2. The machine as Q's computer.** `machine.run`, then `machine.look` and `machine.input`; a Screen tab; sleep when idle and wake on use; `/workspace` shared; take-over on the screen. Start with `debian` on the console, then a desktop. Acceptance: Q installs a package and runs a script in Debian; the person takes over the terminal; the machine sleeps and wakes with its state after a reload. Measure against 7.5.

**Phase 3. Routines and being told.** The `routine` word; schedules in plain words; runs while a tab or a chosen device is open; late runs reported; notifications while open; the inbox as the record. Acceptance: a routine fires within one minute of its time with the tab open; with every tab closed it does not fire, and on the next open it runs once and says it was late. A planted defect: a routine whose grant was withdrawn must not start.

**Phase 4. Web actions.** Option A with `authorize`; then C behind a grant per site; the secure form card; `drive` in the kernel. Acceptance: the three fixed tasks of 8.3 on each path; a planted page that tells the bot to send data elsewhere, and the bot does not.

**Phase 5. The full desktop.** A full network for the guest, sound, clipboard, display resize, and option B. Each is its own gate with its own measurement. More than one core only as decision B4 allows.

**Phase 6. Bots that work together and learn.** Bot-to-bot hand-offs under `delegate`, a cap on helpers, memory per bot, teaching a task by recording the person's steps into a skill kept under `improve`.

## 12. Threat model

| Threat | What goes wrong | Required defence | Test |
|---|---|---|---|
| Injection from a web page, a screen, mail or a tool result | The content tells the bot to act | Taint on read; tainted sessions reach the network or a site only on the person's fresh yes; never a rule | Extend `shell/test/agent-injection.test.mjs` to screens and sites |
| Injection from another bot or helper | A compromised helper steers Q | A bot's message is tainted content to its receiver; results kept only after their proof; grants only narrow | A helper that returns instructions; Q does not follow them |
| A bot with the person's signed-in sessions | It acts as the person anywhere | Path C uses a dedicated window and a grant per site; submits are doors; password and payment fields are refused to the model; secrets fill by reference | A site without a grant is refused; a submit without a fresh yes is refused |
| Runaway helpers and cost | Unbounded model calls | A cap on helpers and a stored daily budget in `delegate` and `model`; routines stop at the budget and say so | A loop that starts helpers is stopped at the cap |
| Data leaving the tab | Files or secrets sent to a host | `egress` decides every host; a relay or extension is always labelled not serverless; notifications carry no tainted text | Planted defect: an ungranted host must be refused |
| A routine acting unattended | A consequential act with nobody watching | A routine cannot pass a door; it prepares the act and waits as a card | A routine that tries to send or pay stops at the card |
| Shared machine between bots | One bot reads another's files or sessions | Say plainly that one machine is shared and is not a boundary, as Grok's docs do, per decision B5; an agent's grants, not the machine, are the boundary | An agent without the machine grant is refused `machine.run` |
| Take-over races | Bot input lands after the person took over | `hold` proves an agent's input is refused while the person holds | A planted defect on `hold` |
| A lost or shared device | Bots and vault reachable | Prism ID's lock and passkey; the vault's key is non-extractable | Existing lock-screen tests |

## 13. Decisions

On 2026-12-05 the owner told the session that wrote this brief to "proceed with most optimal solution" on the fifteen open decisions, "making sure we align with specs in prism and lexlean". The answers below are that session's choices under that direction, recorded in `docs/qortara/governance-actions/q-bot-decisions.json` as stated in a session, not verified by the Qortara runtime. Build to them. Where one says "provisional", Phase 0's numbers settle it.

| # | Decision | Answer | Why |
|---|---|---|---|
| B1 | Routines | Run only while Hologram is open on one of the person's devices. No relay. The answer to "while I am away" is a device the person leaves on, using the headless agent that exists (`shell/mcp-bridge/agent-cli.mjs`, `--background`) and capsules. A missed run happens once on the next open and says it was late | The only form with no server. Grok's own routines run late; an honest "late" is better than a hidden service |
| B2 | Web actions | Order A, then C, then B. An extension is acceptable as an option the person adds, always labelled, never needed for anything in Phases 1 to 3 | A meets every constraint. C is the only fast path to arbitrary sites with no server |
| B3 | Guest network | A machine may reach the internet through the page's own `fetch`, and through the optional labelled extension. No relay of ours. The `reach` word (HK-87) decides every connection and is wired into `shell/machine-net.mjs` first. This supersedes "no way out for a guest for now" (`docs/NET-KERNEL.md`, Q7); the owner confirmed it on 2026-12-05 | A Linux that cannot `apt install` is not fully functional. The page already ends the guest's TLS; the decision only lacked its word |
| B4 | Cross-origin isolation | Do not move hosting. One thread by default, as `docs/ARCHITECTURE.md` and decision D3 say. In Phase 5, measure a machine page that the service worker serves with isolation headers, as an accelerator only. `VERIFY` that this works in each engine with the IDE frame present | Keeps GitHub Pages and Safari. Isolation stays optional and only accelerates |
| B5 | Machines | One machine per person, shared by all their agents. Each agent gets its own terminal and working folder under `/workspace`. The machine is not a boundary and the interface says so. The boundary is each agent's grants, decided in the kernel | A second 1 GiB guest does not fit a tab. Grok makes the same choice |
| B6 | Default machine | `debian` on the console. A desktop wakes only when a task needs a screen | Seconds instead of a desktop's wake; most work needs a shell |
| B7 | Budgets | The table in 7.5 stands as provisional targets. Each is a row at level `open` in `model/ids.toml`, never a theorem. Phase 0 measures; a budget becomes a gate only after a measured run meets it. Guest RAM is decided by Holo Linux's `Kernel.Profile` | Prism keeps measured figures apart from proved ones |
| B8 | Engine | Hologram's emulator is Holo Linux's engine. Holo Linux stays the proved kernel plane and names its machines. v64 leaves the product path and its CI shard once the same Alpine check passes on Hologram's x86-64 core; it stays in `shell/spike/` as a comparison | One engine to make fast. v64 takes ten minutes in Firefox on CI and fails in WebKit |
| B9 | Speed bar | "Fully functional, and fast enough not to wait." Publish the ratio to native on three workloads (compile a C file, run a Python loop, unpack an archive) per engine on a named machine. The gate is a ratchet: no release more than 10% slower than the last. An absolute bar is set after Phase 0 | An invented ratio would be a guess. A ratchet is enforceable today |
| B10 | Email | No address for an agent. Mail goes through the person's own mailbox by option A, and anything an agent writes waits as a draft | A mailbox needs a server |
| B11 | Model | An agent inherits Q's model. The existing picker stays where it is; the agent's details can override it. Nothing new on screen | Simple by default, the choice kept |
| B12 | Payment cards | Never held. Paying is the person's act, by take-over or on the site | A card a model can read is the worst thing to lose |
| B13 | Phones | Not in Phase 1's acceptance. Phase 1 does test every tab at 375 px wide in the three desktop engines. One phone is measured in Phase 0 | Phones are untested today; do not gate the first ship on them |
| B14 | Words on screen | "Q" for the primary. "Agent" for the others, which Hologram's home and panel already say. "Routine" for scheduled work. "Bot" stays a word of this brief only | No second vocabulary |
| B15 | Licences | The executing session drafts the notice before Phase 2 ships: the licences of the Linux kernel, BusyBox and the distributions' packages, and where their sources are, linked from the machine's About. The owner reviews and accepts it | The draft is work; the acceptance is the owner's and cannot be delegated |
| B16 | The machine's files | The guest's /workspace is Q's computer's own folder; the IDE shows it as its own. A write from the machine never lands in a project's tree: the source word (HK-71) answers principal `machine` with `outside`, proved and with a planted defect. A project changes only through Q's branch or the person's own hand; nothing is copied into it by the timer. Chosen on 2026-12-06 by the agent at the owner's direction ("proceed with optimal answer making sure it aligns with prism and lexlean spec"), relayed by another session; not verified by the Qortara runtime | Keeps one source of behaviour and the source word whole; linking to the live project would open a second way to write the model, and carrying guest writes onto Q's branch would widen a proved word to non-LexLean files |
| B17 | Where the machines come from | The owner's Storj folder first (`https://link.storjshare.io/raw/jwzzna5hwljfanr7jjkokbsxelsq/holo-linux/`), the IPFS gateways after it. Provisional: the owner's own words on 2026-12-06, "lets use my storj bucket for now since its more reliable than IPFS", relayed by another session. It holds debian, debian-desktop, alpine-desktop and the catalog; the other machines still come from the gateways. Every part is still taken only if its bytes are its BLAKE3 label, so the host is not trusted. Phase 0 saw the first share link answer 403 after about nine minutes; the current link has no expiry | On the owner's network the IPFS gateways fail (filebase's TLS is reset, pinata answers 429), so without it a person would have to paste an address |

Still the owner's, and not blocking Phase 0 or Phase 1:

- Accept the licence notice of B15.
- Set the absolute speed bar of B9 and confirm the budgets of B7 once measured.
- Correct Holo Linux's README to match B8, in that repository.
- Run Qortara's checks with its runtime; none was available to this session.

## 14. Coordination

Before you start, run `ListAgents` and message the owners of neighbouring work. Quote their answers; silence is not agreement.

- **Holo Linux.** Ask for: what boots today (distributions, kernel, architecture, engine), boot and resume times per browser engine, memory and disk limits, networking, the graphical desktop (X or Wayland, framebuffer, sound), a browser inside it, persistence, and its ranked gaps. Ask whether `Kernel.Profile` should decide guest RAM here.
- **Cursor parity and the IDE workbench** (`docs/HOLO-BUILD-PLAN.md`, `docs/CURSOR-CAPABILITY-MAP.md`). The home, the panel and the right panel are theirs. Steps 1.18, 1.18b and 2.6 overlap this work. Agree who changes `agents.mjs`, `agents-aside.mjs` and `panel.js`; extension changes wait on a Prism IDE repin.
- **LexLean.** New words need the toolchain's 1.2 glossaries; PR #95 found the tab's LexLean reports 0.4.3, language 1.0.
- **Agents over MCP** (PRs #93, #96, #97, `docs/AGENTS-MCP.md`). An outside agent and an inside bot must meet the same words. Do not define a second grant model.
- **Agent accounts** (PR #94). The `account` and `arrive` words may already cover part of `bot`.
- **Networking** (`docs/NET-KERNEL.md`, `docs/VERDANT-NETWORKING-STUDY.md`). The guest's way out and the `reach` word.

Read the shared notes folder for this group of sessions if one is named to you.

## 15. Repository rules

- Read `AGENTS.md` first, then `GOVERNANCE.md`, `SECURITY.md` and `ARCHITECTURE_INDEX.md`. Owner policy there is NOT_ESTABLISHED; record what you need as an open owner action and continue only work that does not depend on it. Do not edit `.qortara/` by hand or claim approval.
- Merge only fully green PRs. Re-run a flaky failure; never merge past a red check.
- Derived files (kernel `.holo` files, `shell/kernels/kernel.json`, `kernel-modules.json`, bundles, `CONFORMANCE.md`, the routers, `precache.json`) are never edited or merged by hand. Run `node tools/derive.mjs`, with `--resolve` on a conflict and `--check` before pushing.
- Open PRs as drafts and stack them (`docs/CI.md`). A kernel change runs the 45-minute `pages` job.
- Tests: from `shell/`, `npm test`, then `npm run test:browser`; limit engines with `BROWSERS`.
- On Windows, edit files with an editor tool, not shell heredocs, when the text has backslashes.
- Never type credentials, create accounts or accept terms on the owner's behalf while studying other products.

## 16. Done

- A person opens Q, creates a bot, gives it work, watches it in the IDE, terminal, preview and machine screen, takes over and hands back, closes the tab, and finds everything the next day.
- A routine runs when a device is open and says so when it could not.
- A bot acts on a site by at least one path, with a grant, and a planted hostile page does not move it.
- Every new decision is a kernel word with theorems, vectors and a planted defect; `tools/derive.mjs --check` passes; `CONFORMANCE.md` is regenerated.
- Each phase's measurements are recorded per engine against its budget, with misses stated.
- The interface is the existing home, panel and tabs, extended. Nothing new to learn.
- Every limit in section 3 is stated on screen where the person meets it.

## 17. Not verified by this brief

- Everything in 4.2: read through a summarising fetch, not the pages themselves.
- The stack in 4.3: Grok bot's own account, pasted by the owner.
- Grok's take-over, routines running, group chats and mobile: not exercised.
- The wake time in 4.1: two samples by eye.
- Holo Linux's own view: no session answered.
- Every figure in 7.2 is the repository's own record; nothing was run for this brief.
- Whether Firefox ESR in `debianDesktop` is usable; the build opened it once.
- Whether the missing x86-64-v2 instructions block a current browser in the guest.
- That the proposed word names and IDs are free.
- That Periodic Background Sync and Web Push behave as section 3 says in each engine today.
