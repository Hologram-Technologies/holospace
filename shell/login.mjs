// The sign-in screen and the account menu: what a person sees of account.mjs. After the boot, someone this browser
// knows sees their name and one Unlock button; someone new types a name and makes an account with their fingerprint,
// face or device PIN; anyone may continue as a guest. Lock (the power menu or the account menu) locks for real:
// coming back asks for the fingerprint, face or PIN again. No company's name appears: it is the person's own device.
import * as account from "./account.mjs";
import { qr, drawQr } from "./qr.mjs";

const $ = (id) => document.getElementById(id);
const GUEST = "holo.guest";
/** Whether this tab chose to be a guest. */
const isGuest = () => { try { return sessionStorage.getItem(GUEST) === "1"; } catch { return false; } };

/** Fill an avatar element for an account (or a guest). */
export function paintAvatar(element, record) {
  element.textContent = record ? account.initials(record.name) : "";
  element.classList.toggle("guest", !record);
  element.style.setProperty("--hue", String(record?.hue ?? 220));
  if (!record) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("class", "ic person");
    const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
    use.setAttribute("href", "#i-user");
    svg.append(use);
    element.append(svg);
  }
}

/** What a failed ceremony means, in a sentence a person can act on. */
export function reasonOf(error) {
  const name = error?.name ?? "";
  if (error?.code?.startsWith?.("account.")) return error.message;
  if (name === "NotAllowedError" || name === "AbortError") return "That didn't go through. Try again when you're ready.";
  if (name === "InvalidStateError") return "This device already has an account here. Unlock it instead.";
  if (name === "NotReadableError" || name === "UnknownError") return "Your device couldn't confirm it's you. Try again.";
  if (name === "SecurityError") return "Sign-in needs a secure page (https).";
  if (error?.code === "qr.long") return "That link is too long to show as a code. Copy it instead.";
  if (error?.code === "net.peer") return "This device's network settings don't allow linking.";
  if (name === "NotSupportedError") return "This device can't unlock with a fingerprint, face or PIN here. You can continue as a guest.";
  return "Something went wrong. Try again, or continue as a guest.";
}

export function startLogin({ onChange = () => {}, openApp = () => location.assign("./agents.html") } = {}) {
  const screen = $("login");
  let busy = false;
  let state = { account: account.saved(), signedIn: account.unlockedHere() };

  const say = (text) => { $("login-error").hidden = !text; $("login-error").textContent = text ?? ""; };
  const menu = () => {
    const me = state.signedIn ? state.account : null;
    paintAvatar($("me-avatar"), me);
    paintAvatar($("me-big"), me);
    $("me-name").textContent = me ? me.name : "Guest";
    $("me-kind").textContent = me ? "Logged in on this device" : "Not logged in";
    $("me-add").parentElement.hidden = !me;
    account.loadKit().then((kit) => { $("me-kit").parentElement.hidden = !(me && kit); });
    $("me-in").hidden = Boolean(me);
    $("me-btn").setAttribute("aria-label", me ? `Account: ${me.name}` : "Account: guest");
    cta();
    // A session is someone logged in on this tab, or a guest: either has a desktop of their own.
    onChange({ ...state, guest: !state.signedIn && isGuest() });
  };

  // The screen's modes: "unlock" (someone this browser knows), "new" (make an account), "join" (this device joins an
  // account another device offered) and "restore" (from a recovery kit).
  let mode = "new";
  // Where the person goes once in: the desktop's Log in takes them on into Hologram; Lock and the menu stay here.
  let onward = null;
  const show = (next, { then = null } = {}) => {
    say("");
    mode = next;
    onward = then;
    const known = account.saved();
    const returning = mode === "unlock" && known;
    paintAvatar($("login-avatar"), returning ? known : null);
    $("login-title").textContent = returning ? `Welcome back, ${known.name}` : { new: "Create your account", join: "Add this device", restore: "Restore your account" }[mode] ?? "Create your account";
    $("login-sub").textContent = returning ? "Unlock with your fingerprint, face or PIN."
      : mode === "join" ? "On your other device, open your account menu and choose Add a device. Scan its code, or paste its link here."
      : mode === "restore" ? "Choose the recovery kit you saved. Your other devices will be signed out."
      : "Type your name, then confirm with your fingerprint, face or PIN. No email, no password. Your account stays on your devices.";
    $("login-new").hidden = Boolean(returning);
    $("join-link").hidden = mode !== "join";
    $("kit-pick").hidden = mode !== "restore";
    $("join-code").hidden = true;
    $("help-box").hidden = true;
    $("login-unlock").hidden = !returning;
    $("login-unlock").textContent = "Unlock";
    $("login-create").textContent = { join: "Join", restore: "Restore" }[mode] ?? "Create account";
    $("login-join").hidden = returning || mode !== "new";
    $("login-restore").hidden = returning || mode !== "new";
    $("login-back").hidden = mode === "new" || returning;
    screen.hidden = false;
    screen.classList.remove("leaving");
    document.body.classList.add("signing");
    (returning ? $("login-unlock") : mode === "join" ? $("join-link") : $("login-name")).focus();
  };
  const hide = () => {
    screen.classList.add("leaving");
    document.body.classList.remove("signing");
    setTimeout(() => { screen.hidden = true; screen.classList.remove("leaving"); }, 450);
  };
  const done = (result) => {
    state = { account: result.account, signedIn: true, keys: result.keys };
    try { sessionStorage.removeItem(GUEST); } catch { /* fine */ }
    menu();
    if (onward) { hide(); openApp(onward); return; }
    hide();
  };
  const run = async (ceremony) => {
    if (busy) return;
    busy = true;
    say("");
    screen.setAttribute("aria-busy", "true");
    try { done(await ceremony()); } catch (error) { say(reasonOf(error)); } finally { busy = false; screen.removeAttribute("aria-busy"); }
  };

  $("login-new").addEventListener("submit", (event) => {
    event.preventDefault();
    const name = $("login-name").value;
    if (mode === "join") {
      run(() => account.join($("join-link").value, name, { onCode: (digits) => {
        $("join-code").textContent = digits;
        $("join-code").hidden = false;
        $("login-sub").textContent = "Type these six digits on your other device.";
      } }));
    } else if (mode === "restore") {
      const file = $("kit-file").files[0];
      if (!file) { say("Choose your recovery kit first."); return; }
      run(async () => account.restore(await file.text(), name, { onHelp: ({ link, code }) => {
        $("login-sub").textContent = "This kit also needs your guardian. Send them this link; when they open Help someone recover in their account, read them this code.";
        $("help-link").value = link;
        $("help-box").hidden = false;
        $("join-code").textContent = code;
        $("join-code").hidden = false;
      } }));
    } else run(() => account.create(name));
  });
  $("help-copy").addEventListener("click", () => navigator.clipboard?.writeText($("help-link").value).then(() => { $("help-copy").textContent = "Copied"; setTimeout(() => { $("help-copy").textContent = "Copy"; }, 1500); }, () => $("help-link").select()));
  $("kit-file").addEventListener("change", () => { $("kit-name").textContent = $("kit-file").files[0]?.name ?? "Choose your recovery kit"; });
  $("login-join").addEventListener("click", () => show("join"));
  $("login-restore").addEventListener("click", () => show("restore"));
  $("login-back").addEventListener("click", () => show("new"));
  // A link opened from the other device's address (#join=…) starts here, filled in. `?join=` is still read for a
  // code an older page drew (it lives five minutes), though that one reached the server's logs.
  const fromHash = account.joinOf(location.hash);
  const fromQuery = new URLSearchParams(location.search).get("join");
  const asked = fromHash ?? fromQuery;
  if (asked) {
    // The link holds a one-time secret: it leaves the address bar and the history as soon as it is read.
    const query = new URLSearchParams(location.search);
    query.delete("join");
    history.replaceState(null, "", location.pathname + (query.size ? `?${query}` : "") + (fromHash ? "" : location.hash));
  }
  let pendingJoin = asked;
  $("login-unlock").addEventListener("click", () => run(() => account.unlock()));
  const asGuest = () => { try { sessionStorage.setItem(GUEST, "1"); } catch { /* asks again next time */ } };
  $("login-guest").addEventListener("click", () => {
    asGuest();
    state = { account: account.saved(), signedIn: false };
    menu();
    if (onward) { hide(); openApp(onward); return; }
    hide();
  });

  // The desktop's two ways in. Log in finds out what it should be: unlock for someone this device knows, otherwise
  // make an account (with joining another device's account or restoring one a tap away). Either way in lands on the
  // desktop itself, as a computer does: a first visit and a guest see it clear, and someone who has been here before
  // gets back the windows they left. Q is a click or a key away.
  const HOME = "assistant";
  // The sign-in screen, as a computer shows it: someone this device knows sees their own name and signs in with one
  // press (their fingerprint, face or PIN); anyone else sees HOLOGRAM and makes an account, or goes on as a guest.
  const cta = () => {
    const known = !state.signedIn ? account.saved() : null;
    $("cta-login").textContent = state.signedIn ? "Open Hologram" : known ? "Sign in" : "Log in";
    $("cta-guest").hidden = state.signedIn;
    const who = $("who-name");
    if (who) {
      who.hidden = !known;
      who.textContent = known?.name ?? "";
      document.querySelector(".login .wordmark")?.toggleAttribute("hidden", Boolean(known));
      who.textContent = known ? `Welcome back, ${known.name}` : "";
      $("who-sub").hidden = !known;
      $("who-sub").textContent = known ? "Sign in with your fingerprint, face or PIN." : "";
    }
  };
  $("cta-login").addEventListener("click", () => {
    if (state.signedIn) { openApp(HOME); return; }
    if (account.saved()) { show("unlock"); $("login-unlock").click(); return; }
    show("new");
  });
  // Pricing's Community tier starts the same way as Log in.
  $("tier-free").addEventListener("click", () => { try { $("pricing").hidePopover(); } catch { /* closed */ } $("cta-login").click(); });
  $("cta-guest").addEventListener("click", (event) => { event.preventDefault(); asGuest(); menu(); });
  // Lock ends a guest's session too: the welcome screen comes back after the clock.
  $("lock-btn").addEventListener("click", () => { try { sessionStorage.removeItem(GUEST); } catch { /* fine */ } menu(); });

  const lockNow = () => {
    account.lock();
    state = { ...state, signedIn: false, keys: null };
    menu();
  };
  $("lock-btn").addEventListener("click", () => { if (state.signedIn) lockNow(); });
  // The clock screen gone, a locked account asks for its unlock at once: the key or click that dismissed the clock is
  // the gesture the browser needs, so the fingerprint, face or PIN prompt opens without a second press. Cancelling it
  // leaves the Unlock button.
  document.addEventListener("desktop:unlocked", () => {
    if (!account.saved() || state.signedIn) return;
    show("unlock");
    run(() => account.unlock());
  });
  // The recovery kit: the one file that brings the account back if every device is lost. Saved once, then forgotten here.
  $("me-kit").addEventListener("click", async () => {
    // A sealed kit may ask for the fingerprint, face or PIN once; cancelled, the kit stays here to save later.
    const file = await account.recoveryKit().catch(() => null);
    if (!file) return;
    const link = Object.assign(document.createElement("a"), { href: URL.createObjectURL(file), download: "recovery-kit.json" });
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    await account.forgetKit();
    $("me").hidePopover();
    menu();
  });
  $("me-in").addEventListener("click", () => { $("me").hidePopover(); show(account.saved() ? "unlock" : "new"); });

  // Add a device: a link for the other device, then the six digits it shows.
  const pair = $("pair");
  let offer = null;
  const pairSay = (text) => { $("pair-error").hidden = !text; $("pair-error").textContent = text ?? ""; };
  const closePair = () => { offer?.stop(); offer = null; pair.hidden = true; };
  $("me-add").addEventListener("click", async () => {
    $("me").hidePopover();
    pairSay("");
    $("pair-form").hidden = true;
    $("pair-link").value = "";
    $("pair-status").textContent = "Making a link…";
    pair.hidden = false;
    try {
      offer = await account.offerDevice({ onRequest: () => {
        $("pair-status").textContent = "A device asked to join. Type the six digits it shows.";
        $("pair-form").hidden = false;
        $("pair-code").focus();
      } });
      const address = account.joinAddress(offer.link);
      $("pair-link").value = address;
      drawQr($("pair-qr"), qr(address));
      $("pair-status").textContent = "Waiting for your other device…";
    } catch (error) { $("pair-status").textContent = ""; pairSay(reasonOf(error)); }
  });
  $("pair-copy").addEventListener("click", async () => {
    try { await navigator.clipboard.writeText($("pair-link").value); $("pair-copy").textContent = "Copied"; setTimeout(() => { $("pair-copy").textContent = "Copy"; }, 1500); }
    catch { $("pair-link").select(); }
  });
  $("pair-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    pairSay("");
    try {
      await offer.accept($("pair-code").value);
      $("pair-form").hidden = true;
      $("pair-status").textContent = "Device added. It unlocks with its own fingerprint, face or PIN.";
      offer = null;
    } catch (error) { pairSay(reasonOf(error)); }
  });
  $("pair-close").addEventListener("click", closePair);

  menu();
  return {
    /** After the boot: the desktop's buttons are the way in; only a link from another device opens a screen itself. */
    greet() {
      if (!pendingJoin) return;
      show("join");
      $("join-link").value = pendingJoin;
      pendingJoin = null;
      $("login-name").focus();
    },
    state: () => state,
  };
}
