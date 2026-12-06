// index.html's script: the site's root boots like an operating system. The mark appears and stays (Plymouth's
// flicker-free handoff); behind the splash the page checks what this browser can do, and each check is a line of the
// boot log, which Esc shows (as Plymouth's details view does). When the checks are done the mark glides into the
// greeter, whose buttons open the agent-first home (agents.html) and the editor (space.html#new). Every log line is
// the result of a real check in this tab; none is decoration. A file, not inline: the page's policy runs no inline script.
//
// A link that names an app after # is carried as it is. One written for the page the root was before, the kernel
// console ("#blake3:…" or "#sha256:…@https://…", console.html's openLink), still opens there; anything else that
// names something is space.html's to read, and it refuses what it does not know. space.html with nothing named is
// still the start page with Recent on it. A deeplink ("#link=prompt&text=…", agent-link.mjs) is the agent's to read,
// so it goes to the home with the rest.
import { loadTheme, play } from "./plymouth.mjs";
import { startDesktop } from "./desktop.mjs";
import { startGetApp } from "./get-app.mjs";
import { startWallpaper } from "./wallpaper.mjs";
import { startLogin } from "./login.mjs";
import { holospace } from "./account.mjs";
import { startWindows } from "./wm.mjs";
import { startDesk } from "./desk.mjs";
import { startQ } from "./q.mjs";
import { desktopLocks } from "./polite-locks.mjs";
import { welcome } from "./lockscreen.mjs";
import { paintAvatar } from "./login.mjs";
import { startPanels, PANELS, BEFORE_SESSION } from "./panels.mjs";
import { device, deviceRows } from "./device.mjs";
import { startEnterprise } from "./enterprise.mjs";
import { startFeedback } from "./feedback.mjs";

const CONSOLE_LINK = /^#(blake3:[0-9a-f]{64}|sha256:[0-9a-f]{64}@https:\/\/[^\s@]{1,2000})$/;

/** Where the root sends a visit that names something, with its query and fragment unchanged; null boots the homepage. */
export function home({ search = "", hash = "" } = {}) {
  let name = hash;
  try { name = decodeURIComponent(hash); } catch { /* not a console link */ }
  if (hash === "" || hash === "#") return null;
  if (/^#link=[a-z]+(&|$)/.test(hash)) return `./agents.html${search}${hash}`;
  return `./${CONSOLE_LINK.test(name) ? "console.html" : "space.html"}${search}${hash}`;
}

/** Each dot of the mark: when it surfaces (by its distance from the centre) and when the sweep passes it (by height). */
export function markTiming(cx, cy) {
  return { d: `${(Math.hypot(cx, cy) / 104 * 0.9).toFixed(3)}s`, y: `${((cy + 104) / 208 * 0.9).toFixed(3)}s` };
}

/**
 * The boot's rule, as home/app/src/App.lex.tex states it and Lean's kernel proves it (HOME-01, HOME-02): the step the
 * splash may show is the least of the checks done, the steps the clock allows and the checks in all; the greeter
 * appears only when every check has answered and that step is the last. verifyBoot holds every decision the page made
 * to the verified app's own answers.
 */
export function decide(done, allowed, total) {
  const step = done <= allowed ? Math.min(done, total) : Math.min(allowed, total);
  return { step, greeter: done === total && step === total };
}

/** The boot app's pin: where its holo is, and its BLAKE3 label (home/app.holo.json, written by prism-code build). */
export const BOOT_APP = "./home/";

/**
 * After first paint: load the Holospace runtime, admit the boot app only if its bytes have the pinned label, have the
 * kernel judge it and Lean's kernel prove its theorems again, then send it every request the boot made and require
 * each answer to be the decision the page acted on. Each result is a line of the boot log; `badge` shows the outcome.
 */
export async function verifyBoot(decisions, write, badge, { runtime = () => import("./holospace.bundle.mjs"), fetch = globalThis.fetch } = {}) {
  const say = (state, text) => { if (badge) { badge.dataset.state = state; badge.dataset.text = text; badge.setAttribute("aria-label", `System status: ${text}`); badge.title = text; } };
  say("busy", "Verifying");
  const t = performance.now();
  try {
    const [{ openHolospace }, pin, bytes] = await Promise.all([
      runtime(),
      fetch(new URL("app.holo.json", new URL(BOOT_APP, location.href)), { cache: "no-cache" }).then((r) => r.json()),
      fetch(new URL("app.holo", new URL(BOOT_APP, location.href))).then(async (r) => new Uint8Array(await r.arrayBuffer())),
    ]);
    const { labelOf } = await runtime();
    const label = labelOf ? labelOf(bytes) : null;
    if (label && label !== pin.holo) throw new Error(`the boot app's bytes are ${label}, not the pinned ${pin.holo}`);
    // The desktop only reads here: the store's lock is the apps' (polite-locks.mjs), given back once checked.
    const h = await holospace(() => openHolospace({ reprove: "pinned", locks: desktopLocks }));
    const opened = await h.open(bytes);
    if (opened.verdict !== "verified") throw new Error(`the kernel's verdict on the boot app is ${opened.verdict}${opened.error ? ` (${opened.error})` : ""}`);
    write("ok", `Verified boot app ${pin.holo.slice(0, 19)}… with the Holospace kernel: ${opened.vectors?.length ?? 0} examples replayed.`);
    if (!opened.proved) throw new Error(`Lean's kernel did not prove the boot app's theorems again: ${opened.reproved?.reason ?? "no proof record"}`);
    write("ok", `Lean's kernel proved the boot app's ${opened.reproved.theorems?.length ?? 0} theorems again in this tab.`);
    let same = 0;
    for (const { request, step, greeter } of decisions) {
      const answer = new Uint8Array(await opened.dispatch(Uint8Array.from(request)));
      if (answer.length !== 2 || answer[0] !== step || answer[1] !== (greeter ? 1 : 0)) throw new Error(`the boot app answers ${request.join(", ")} with ${[...answer].join(", ")}; the page showed step ${step}${greeter ? " and the greeter" : ""}`);
      same += 1;
    }
    write("ok", `Every boot decision (${same}) is the verified app's own answer. ${Math.round(performance.now() - t)} ms after first paint.`);
    say("ok", "Verified");
    desktopLocks.release();
    return { verified: true, decisions: same };
  } catch (error) {
    desktopLocks.release();
    write("fail", `Boot not verified: ${error?.message ?? error}`);
    say("fail", "Not verified");
    return { verified: false, reason: String(error?.message ?? error) };
  }
}

/** A boot log line: the time since the page began, in the kernel's form, then systemd's status column. */
export function logLine(ms, status, text) {
  const t = `[${(ms / 1000).toFixed(6).padStart(12)}]`;
  const tag = { ok: "[  OK  ]", fail: "[FAILED]", info: "[ INFO ]" }[status] ?? "";
  return { t, tag, text };
}

const gb = (bytes) => `${(bytes / 1e9).toFixed(bytes >= 1e10 ? 0 : 1)} GB`;

/** The checks, in boot order. Each answers [status, text]; one that throws is a FAILED line. */
export const CHECKS = [
  async () => ["ok", `Detected ${navigator.hardwareConcurrency || 1} logical CPU${navigator.hardwareConcurrency === 1 ? "" : "s"}.`],
  async () => (navigator.deviceMemory ? ["ok", `Detected at least ${navigator.deviceMemory} GB of memory.`] : ["info", "This browser does not report its memory."]),
  async () => {
    const empty = new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]);
    if (!WebAssembly.validate(empty)) throw new Error("WebAssembly did not validate an empty module.");
    await WebAssembly.compile(empty);
    return ["ok", "Started WebAssembly engine."];
  },
  async () => {
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode("hologram")));
    return ["ok", `Started SHA-256 (Web Crypto): ${[...digest.slice(0, 4)].map((b) => b.toString(16).padStart(2, "0")).join("")}….`];
  },
  async () => ("Worker" in globalThis ? ["ok", "Found Web Workers."] : ["fail", "Web Workers are not available."]),
  async () => {
    const { quota = 0, usage = 0 } = (await navigator.storage?.estimate?.()) ?? {};
    if (!quota) return ["info", "This browser does not report its storage."];
    return ["ok", `Mounted storage: ${gb(quota - usage)} available.`];
  },
  async () => {
    if (!navigator.storage?.getDirectory) return ["fail", "No origin private file system."];
    await navigator.storage.getDirectory();
    return ["ok", "Mounted origin private file system."];
  },
  async () => (navigator.serviceWorker?.controller ? ["ok", "Started offline cache (service worker)."] : ["info", "Offline cache not installed on this device yet."]),
  async () => {
    const answer = await fetch("./kernels/kernel.json", { cache: "no-cache" });
    if (!answer.ok) throw new Error(`kernels/kernel.json answered ${answer.status}.`);
    const kernel = await answer.json();
    const more = (kernel.onDemand ?? []).map((k) => k.name);
    return ["ok", `Found Holospace kernel ${String(kernel.blake3).slice(0, 19)}… (${kernel.vectors} examples)${more.length ? `; ${more.length} on demand: ${more.join(", ")}` : ""}.`];
  },
  async () => ("gpu" in navigator ? ["ok", "Found WebGPU."] : ["info", "No WebGPU in this browser."]),
  async () => (navigator.onLine ? ["ok", "Reached target Network."] : ["info", "Offline."]),
];

function boot() {
  const body = document.body;
  const log = document.getElementById("log");
  const details = document.getElementById("details");
  const mark = document.getElementById("mark");
  const slot = document.getElementById("slot");
  const t0 = performance.timeOrigin ? 0 : performance.now();
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  let seen = false;
  try { seen = sessionStorage.getItem("holo.booted") === "1"; } catch { /* storage refused: boot in full */ }
  const quick = seen || reduced;
  if (quick) body.classList.add("quick");

  for (const dot of mark.querySelectorAll("circle")) {
    const { d, y } = markTiming(Number(dot.getAttribute("cx")), Number(dot.getAttribute("cy")));
    dot.style.setProperty("--d", d);
    dot.style.setProperty("--y2", y);
  }

  const tally = { ok: 0, fail: 0, info: 0, greeter: 0 };
  const write = (status, text, cls) => {
    if (status in tally) tally[status] += 1;
    const { t, tag } = logLine(performance.now() - t0, status, text);
    const line = document.createElement("span");
    const time = Object.assign(document.createElement("span"), { className: "t", textContent: `${t} ` });
    line.append(time);
    if (tag) line.append(Object.assign(document.createElement("span"), { className: status === "ok" ? "ok" : status === "fail" ? "fail" : "note", textContent: tag }), " ");
    line.append(Object.assign(document.createElement("span"), { className: cls ?? "", textContent: text }), "\n");
    log.append(line);
    if (!details.hidden) details.scrollTop = details.scrollHeight;
  };
  const brand = navigator.userAgentData?.brands?.find((b) => !/Not.?A.?Brand|Chromium/i.test(b.brand));
  write("", `Booting Hologram in ${brand ? `${brand.brand} ${brand.version}` : "this browser"} at ${location.host || "a local file"}.`);

  const toggle = (show = details.hidden) => {
    details.hidden = !show;
    if (show) details.scrollTop = details.scrollHeight;
  };
  // Esc shows the boot log while booting, as under Plymouth, and closes it; after the boot it is the menus' Esc.
  addEventListener("keydown", (event) => { if (event.key === "Escape" && (body.classList.contains("booting") || !details.hidden)) { event.preventDefault(); toggle(); } });
  details.addEventListener("click", () => toggle(false));

  // The splash: a Plymouth theme (./plymouth/<name>/<name>.plymouth; ?theme=<name> picks another), its progress the
  // share of checks done. Without one, the vector mark draws its own entrance instead.
  const asked = new URLSearchParams(location.search).get("theme");
  const themeName = /^[a-z0-9_-]{1,64}$/.test(asked ?? "") ? asked : "hologram";
  let done = 0;
  const total = CHECKS.length;
  const started = performance.now();
  const least = quick ? 450 : 2600;
  let skipAt = Infinity;
  addEventListener("pointerdown", () => { skipAt = performance.now(); }, { once: true });
  // Every step the splash shows, and the greeter, is decided by the boot app's rule (decide, home/'s model), and each
  // decision is kept so the verified app can answer it again after first paint (verifyBoot).
  const decisions = new Map();
  let decision = { step: 0, greeter: false };
  const allowedNow = () => (performance.now() > skipAt ? total : Math.min(total, Math.floor(total * (performance.now() - started) / least)));
  const target = () => {
    const allowed = allowedNow();
    decision = decide(done, allowed, total);
    decisions.set(`${done},${allowed}`, { request: [done, allowed, total], ...decision });
    return decision.step / total;
  };
  let shown = 0;
  const progress = () => shown;
  let player = null;
  const splash = (async () => {
    try {
      const theme = await loadTheme(new URL(`./plymouth/${themeName}/${themeName}.plymouth`, location.href));
      body.classList.add("player");
      player = play(theme, document.getElementById("screen"), { progress });
      const frames = theme.progress.length || theme.loop.length || theme.throbber.length;
      write("ok", `Started Plymouth boot splash: theme ${theme.name}, ${theme.module}, ${frames} frames of ${theme.progress[0]?.width ?? theme.loop[0]?.width ?? theme.throbber[0]?.width}px.`);
      return theme;
    } catch (error) {
      write("fail", `Plymouth boot splash: ${error?.message ?? error}`);
      return null;
    }
  })();

  const checks = (async () => {
    for (const check of CHECKS) {
      try { const [status, text] = await check(); write(status, text); }
      catch (error) { write("fail", String(error?.message ?? error)); }
      done += 1;
    }
  })();

  const place = () => {
    const box = slot.getBoundingClientRect();
    mark.style.setProperty("--x", `${box.left + box.width / 2 - innerWidth / 2}px`);
    mark.style.setProperty("--y", `${box.top + box.height / 2 - innerHeight / 2}px`);
    mark.style.setProperty("--size", `${box.width}px`);
  };
  const finished = new Promise((resolve) => {
    let over = false, frameAt = performance.now();
    const advance = (eased = true) => {
      const goal = target();
      // Eased while frames are drawn; with none (nothing paints the page), straight to where the boot is.
      shown = !eased || (goal >= 1 && shown > 0.97) ? goal : shown + (goal - shown) * 0.14;
      if (!over && shown >= 1 && decision.greeter) { over = true; clearInterval(keeper); resolve(); }
    };
    const step = () => { frameAt = performance.now(); advance(); if (!over) requestAnimationFrame(step); };
    // Frames stop when nothing paints the page; the boot keeps going on a timer then, so it never waits on painting.
    const keeper = setInterval(() => { if (performance.now() - frameAt > 200) advance(false); }, 100);
    requestAnimationFrame(step);
  });
  Promise.all([splash, checks, finished]).then(async ([theme]) => {
    write("ok", "Reached target Greeter.");
    tally.greeter = performance.now();
    log.append(Object.assign(document.createElement("span"), { className: "tip", textContent: "Esc or click to return." }));
    try { sessionStorage.setItem("holo.booted", "1"); } catch { /* the next visit boots in full again */ }
    // The theme's last frame is the whole mark, so the vector mark takes its place in the same frame, then glides.
    if (theme) body.classList.add("settled");
    // The next painted frame, or a moment when nothing paints: the handoff never waits on painting.
    const nextFrame = () => new Promise((resolve) => { requestAnimationFrame(() => resolve()); setTimeout(resolve, 120); });
    await nextFrame();
    await nextFrame();
    body.classList.remove("booting");
    player?.stop();
    nextFrame().then(() => {
      place();
      body.classList.add("up");
      // The desktop's Log in and Continue as guest are the way in; a link from another device opens its screen.
      setTimeout(() => login.greet(), 700);
      // A logged-in person's windows come back as they left them, once the desktop is up.
      setTimeout(() => { const where = desktopKey(); if (where && where !== restoredFor) { restoredFor = where; windows.restore(); } }, 900);
    });
    addEventListener("resize", place);
    // Right after first paint: the runtime verifies the boot app and answers every decision the boot just made.
    const later = globalThis.requestIdleCallback ?? ((fn) => setTimeout(fn, 200));
    later(() => verifyBoot([...decisions.values()], write, document.getElementById("proof")));
  });

  const brandName = brand ? `${brand.brand} ${brand.version}` : (navigator.userAgent.match(/(Firefox|Edg|Chrome|Safari)\/[\d.]+/)?.[0]?.replace("Edg", "Edge").replace("/", " ") ?? "This browser");
  // Enterprise's Contact sales: a request sealed to the team's key, sent as a GitHub issue (enterprise.mjs).
  startEnterprise();
  document.getElementById("tier-sales").addEventListener("click", () => {
    try { document.getElementById("pricing").hidePopover(); } catch { /* closed */ }
    document.getElementById("enterprise").hidden = false;
    document.querySelector("#enterprise-form input").focus();
  });
  document.getElementById("enterprise-close").addEventListener("click", () => { document.getElementById("enterprise").hidden = true; });
  const wallpaper = startWallpaper();
  // Apps open in windows over the desktop; the Applications menu and the dock open them, and so do Log in and Guest.
  // The desktop is kept per account: a logged-in person's windows come back when they log in; a guest's are not kept.
  let who = null; // the login state, as login.mjs last told it
  const keyOf = (now) => (now?.signedIn && now.account?.prism ? `holo.windows:${now.account.prism}` : null);
  const desktopKey = () => keyOf(who);
  const windows = startWindows({ layer: document.getElementById("windows"), dock: null, key: desktopKey, bar: () => (document.body.classList.contains("in-session") ? 32 : 0), onChange: (count) => document.body.classList.toggle("has-windows", count > 0) });
  let restoredFor = null;
  let wasIn = null;
  // The desktop's icons: apps, folders and a Trash, kept per account like the windows (desk.mjs).
  const desk = startDesk({
    layer: document.getElementById("desk"),
    windows,
    key: () => (keyOf(who) ? keyOf(who).replace("holo.windows:", "holo.desktop:") : null),
    actions: {
      // Each opens its window (panels, below, made once the desktop is up).
      about: () => panels.open("about"),
      pricing: () => panels.open("pricing"),
      feedback: () => panels.open("feedback"),
      wallpaper: () => panels.open("wallpaper"),
      "boot-log": () => panels.open("boot-log"),
    },
  });
  const login = startLogin({
    openApp: (id) => windows.launch(id),
    onChange: (now) => {
      who = now;
      // In a session (logged in, or a guest) the welcome steps away and the desktop is the person's own.
      const inSession = Boolean(now.signedIn || now.guest);
      // Someone who has just come in from the sign-in screen sees a moment of Welcome, as on a computer.
      if (inSession && wasIn === false && document.body.classList.contains("up")) {
        welcome({ name: now.signedIn ? now.account.name : "Guest", paint: (el) => paintAvatar(el, now.signedIn ? now.account : null) });
      }
      wasIn = inSession;
      // The Earth behind the sign-in page plays only there, and not for someone who asks for less motion.
      const earth = document.getElementById("signin-video");
      if (earth) { if (inSession || matchMedia("(prefers-reduced-motion: reduce)").matches) earth.pause(); else earth.play().catch(() => {}); }
      document.body.classList.toggle("in-session", inSession);
      // The wallpaper is there from the sign-in page on, and stays for the desktop.
      wallpaper.session(true);
      desk.load();
      const where = keyOf(now);
      if (where && where !== restoredFor && document.body.classList.contains("up")) { restoredFor = where; windows.restore(); }
    },
  });
  // The Window menu: the window in front (minimise, maximise, snap, close), Show desktop, and every open window.
  const windowMenu = document.getElementById("m-window");
  windowMenu.addEventListener("beforetoggle", (event) => {
    if (event.newState !== "open") return;
    const none = !windows.front();
    for (const item of windowMenu.querySelectorAll("[data-win]")) item.disabled = item.dataset.win === "desktop" ? windows.count() === 0 : none;
    const list = document.getElementById("window-list");
    list.replaceChildren(...windows.list().map((w) => {
      const li = document.createElement("li");
      const button = Object.assign(document.createElement("button"), { type: "button", className: w.front ? "front" : "" });
      button.append(Object.assign(document.createElement("b"), { textContent: w.title }));
      button.addEventListener("click", () => { windowMenu.hidePopover(); windows.launch(w.id); });
      li.append(button);
      return li;
    }));
    document.getElementById("window-list-sep").hidden = windows.count() === 0;
  });
  windowMenu.addEventListener("click", (event) => {
    const item = event.target.closest("[data-win]");
    if (!item) return;
    windowMenu.hidePopover();
    const id = windows.front();
    const act = item.dataset.win;
    if (act === "desktop") windows.showDesktop();
    else if (!id) return;
    else if (act === "minimise") windows.minimise(id);
    else if (act === "maximise") windows.toggleMax(id);
    else if (act === "close") windows.close(id);
    else windows.snapTo(id, act);
  });
  // View's Show desktop is the same act.
  document.querySelector('#m-view [data-win="desktop"]').addEventListener("click", () => { document.getElementById("m-view").hidePopover(); windows.showDesktop(); });
  for (const link of document.querySelectorAll("#app-list a[data-app]")) {
    link.addEventListener("click", (event) => {
      event.preventDefault();
      try { document.getElementById("apps").hidePopover(); } catch { /* closed */ }
      windows.launch(link.dataset.app);
    });
  }
  // What this device can do (device.mjs), found once: the GPU, the display's pixels, range and refresh.
  let deviceFacts = null;
  device().then((facts) => { deviceFacts = facts; }).catch(() => {});
  const systemFacts = () => {
      const proof = document.getElementById("proof").dataset;
      return [
        ["Boot steps", `${tally.ok} OK${tally.fail ? `, ${tally.fail} failed` : ""}${tally.info ? `, ${tally.info} notes` : ""}`, tally.fail ? "fail" : "ok"],
        ["Started in", tally.greeter ? `${(tally.greeter / 1000).toFixed(2)} s` : "starting"],
        ["Verification", proof.text ?? "Waiting", proof.state === "ok" ? "ok" : proof.state === "fail" ? "fail" : ""],
        ["Account", login.state().signedIn ? login.state().account.name : "Guest"],
        ["Browser", brandName],
        ["Processors", String(navigator.hardwareConcurrency || 1)],
        ...(navigator.deviceMemory ? [["Memory", `${navigator.deviceMemory} GB or more`]] : []),
        ["Screen", `${screen.width} × ${screen.height} at ${devicePixelRatio}×`],
        ...deviceRows(deviceFacts),
      ];
  };
  startDesktop({ showLog: () => toggle(true), status: systemFacts });
  for (const link of document.querySelectorAll(".get-app-link")) startGetApp(link);
  // The menus' own items open in windows of their own once the desktop is the person's (panels.mjs).
  const panels = startPanels({ windows, facts: systemFacts, prepare: { wallpaper: () => wallpaper.prepare() } });
  // About: five pages, each a screen, turned by its arrows, its dots or the arrow keys; never a scroll.
  const turnAbout = (about, to) => {
    const slides = [...about.querySelectorAll(".about-slide")];
    const page = Math.max(0, Math.min(slides.length - 1, to));
    about.dataset.page = String(page);
    slides.forEach((slide, i) => { slide.hidden = i !== page; });
    about.querySelectorAll(".about-dots button").forEach((dot, i) => dot.toggleAttribute("aria-current", i === page));
    about.querySelector('[data-about="prev"]').disabled = page === 0;
    about.querySelector('[data-about="next"]').disabled = page === slides.length - 1;
  };
  // Each page fits its window: the type steps down from its full size until nothing overflows, and back up when the
  // window grows. Never below 60%; below that the window is too small to read in, and it scrolls instead.
  const fitAbout = (about) => {
    const box = about.closest(".panel-win");
    if (!box || !box.clientHeight) return;
    let k = 1;
    about.style.setProperty("--k", "1");
    while (box.scrollHeight > box.clientHeight + 1 && k > 0.6) { k = Math.round((k - 0.04) * 100) / 100; about.style.setProperty("--k", String(k)); }
  };
  const aboutPage = document.querySelector(".about");
  if (aboutPage && typeof ResizeObserver === "function") new ResizeObserver(() => fitAbout(aboutPage)).observe(aboutPage);
  document.addEventListener("click", (event) => {
    const control = event.target.closest?.("[data-about]");
    const about = control?.closest(".about");
    if (!about) return;
    const page = Number(about.dataset.page || 0), to = control.dataset.about;
    turnAbout(about, to === "next" ? page + 1 : to === "prev" ? page - 1 : Number(to));
    fitAbout(about);
  });
  document.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
    const about = document.querySelector(".panel-about .about");
    if (!about || about.closest(".win")?.hidden || event.target.closest?.("input, textarea")) return;
    turnAbout(about, Number(about.dataset.page || 0) + (event.key === "ArrowRight" ? 1 : -1));
    fitAbout(about);
  });
  // About's Open Hologram: the page closes, and the way in as a guest is taken, as on the homepage.
  document.addEventListener("click", (event) => {
    if (!event.target.closest?.("[data-guest]")) return;
    event.preventDefault();
    windows.close("panel:about");
    document.getElementById("cta-guest").click();
  });
  const pop = (id) => { if (PANELS[id] && (document.body.classList.contains("in-session") || BEFORE_SESSION.includes(id))) panels.open(id); else try { document.getElementById(id).showPopover(); } catch { /* open */ } };
  // Q, the voice assistant: its orb in the corner, and the desktop's acts in its hands (q.mjs).
  startQ({
    desktop: { windows, desk, wallpaper, panels, facts: systemFacts, pop, click: (selector) => document.querySelector(selector)?.click() },
    runtime: () => holospace(() => import("./holospace.bundle.mjs").then((m) => m.openHolospace({ reprove: "pinned", locks: desktopLocks }))),
  });
  // Feedback: a short sheet, finished as a filled-in GitHub issue (feedback.mjs).
  startFeedback({ facts: systemFacts });
}

if (typeof location === "object" && typeof document === "object") {
  const to = home(location);
  if (to) location.replace(to);
  else if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot, { once: true });
  else boot();
}
