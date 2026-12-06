// The site's root (index.html, home.mjs): the homepage, which boots on a Plymouth theme into a desktop whose buttons
// open the agent-first home (agents.html) and the editor; a link that names something is carried as it was written.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { home, decide, logLine } from "../home.mjs";

const text = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

test("the root with nothing named boots the homepage", () => {
  assert.equal(home({ search: "", hash: "" }), null);
  assert.equal(home({ search: "", hash: "#" }), null);
  assert.equal(home({ search: "?theme=dark", hash: "" }), null);
  assert.equal(home(), null);
});

test("a link to an app is carried whole, query and fragment, to the page that reads it", () => {
  const label = `blake3:${"ab".repeat(32)}`;
  assert.equal(home({ search: "", hash: `#app=${label}&holo=./fixtures/Calculator.holo` }), `./space.html#app=${label}&holo=./fixtures/Calculator.holo`);
  assert.equal(home({ search: `?open=${"cd".repeat(32)}`, hash: "#welcome" }), `./space.html?open=${"cd".repeat(32)}#welcome`);
  assert.equal(home({ search: "", hash: `#holo://${label}` }), `./space.html#holo://${label}`);
});

test("a link written for the kernel console, which the root was before, still opens there", () => {
  const sha = `sha256:${"ef".repeat(32)}`;
  assert.equal(home({ search: "", hash: `#blake3:${"ab".repeat(32)}` }), `./console.html#blake3:${"ab".repeat(32)}`);
  assert.equal(home({ search: "", hash: `#${sha}@https://example.org/app.holo` }), `./console.html#${sha}@https://example.org/app.holo`);
  // Written percent-encoded, as a browser may copy it: read as console.html's openLink reads it.
  assert.equal(home({ search: "", hash: `#${sha}%40https://example.org/app.holo` }), `./console.html#${sha}%40https://example.org/app.holo`);
  // Not such a link, and not decodable: space.html's to refuse.
  assert.equal(home({ search: "", hash: "#blake3:short" }), "./space.html#blake3:short");
  assert.equal(home({ search: "", hash: "#%E0%A4%A" }), "./space.html#%E0%A4%A");
});

test("index.html runs home.mjs and nothing else, under a policy that allows only that, with a link for a browser that runs no script", async () => {
  const html = await text("index.html");
  const policy = /<meta http-equiv="Content-Security-Policy" content="([^"]+)">/.exec(html)[1];
  const directives = Object.fromEntries(policy.split(";").map((part) => part.trim().split(/\s+/)).map(([name, ...sources]) => [name, sources]));
  // frame-src 'self': apps open in windows, each its own page of this site.
  // WebAssembly, workers and blob: for the runtime that verifies the boot app after first paint; beyond this site, only
  // the frame's Unsplash proxy, for the wallpaper's photos, and the default relay and this machine's loopback, which
  // relay.mjs lets a person choose for linking their devices (as space.html admits them).
  assert.deepEqual(directives, { "default-src": ["'none'"], "script-src": ["'self'", "blob:", "'wasm-unsafe-eval'"], "style-src": ["'self'"], "img-src": ["'self'", "https://prism-unsplash.trinity-03d.workers.dev"], "frame-src": ["'self'"], "media-src": ["'self'"], "font-src": ["'self'"], "connect-src": ["'self'", "https://prism-unsplash.trinity-03d.workers.dev", "https://relay.gethologram.ai", "https://huggingface.co", "https://*.huggingface.co", "https://*.hf.co", "https://cdn.jsdelivr.net", "https://unpkg.com", "https://raw.githubusercontent.com", "http://127.0.0.1:*", "http://localhost:*"], "worker-src": ["'self'", "blob:"], "form-action": ["'none'"], "base-uri": ["'none'"], "object-src": ["'none'"], "require-trusted-types-for": ["'script'"], "trusted-types": ["holospace"] });
  assert.deepEqual([...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)].map(([, attributes, body]) => [attributes.trim(), body]), [['type="module" src="./home.mjs"', ""]]);
  // The desktop's two ways in: Log in (login.mjs decides unlock or a new account) and a guest's link to the agent home.
  assert.match(html, /<button class="btn solid" type="button" id="cta-login">Log in<\/button>/);
  assert.match(html, /<a class="guest" id="cta-guest" href="\.\/agents\.html">Continue as guest<\/a>/);
  // The home's IDE link is space.html#new. What #new opens is the kernel's answer to the start page's New Project (HK-16), asked by space.mjs.
  const space = await text("space.mjs");
  assert.match(space, /if \(blank\) await welcome\(\); else await start\(fresh \? beginFresh : undefined\);/);
  assert.match(space, /await startWord\("nothing", setting, "new"\);\s+if \(answer !== "project"\) throw/);
});

test("the pages carry Hologram's mark as their icon and its name as their title; a new project's tab keeps the name", async () => {
  const icon = '<link rel="icon" href="./favicon.svg" type="image/svg+xml">';
  for (const page of ["index.html", "space.html", "console.html", "project.html", "agents.html"]) {
    const html = await text(page);
    assert.ok(html.includes(icon), `${page} names the icon`);
    assert.match(html, /<title>Hologram( project)?<\/title>/, `${page}'s title`);
  }
  // The icon is the loading screen's mark, the same dots, and is a file of the site: published and kept for offline.
  const mark = /<div id="holo-loading"[^>]*><svg[^>]*><g>(.*?)<\/g>/s.exec(await text("space.html"))[1];
  const favicon = await text("favicon.svg");
  assert.ok(favicon.includes(`<g>${mark}</g>`), "the icon is the loading screen's mark");
  assert.ok(!/<script|href=|url\(/i.test(favicon), "the icon loads nothing and runs nothing");
  assert.ok((await text("precache.mjs")).includes('"favicon.svg"'), "kept for offline");
  assert.match(await text("../.github/workflows/pages.yml"), /cp -r index\.html [^\n]*\bfavicon\.svg /, "published");
  // A new project opens the starter, whose own name is "app": the tab is not renamed for it.
  assert.match(await text("space.mjs"), /if \(!asked\.has\("new"\)\) document\.title = opened\.name;/);
});

// The boot's rule is the home/ app's (home/app/src/App.lex.tex): the same answers as its acceptance vectors.
test("decide answers the boot app's own examples", async () => {
  const model = await text("../home/app/src/App.lex.tex");
  const vectors = [...model.matchAll(/request := 0x([0-9a-f]+), response := 0x([0-9a-f]+)/g)].map(([, q, a]) => [Buffer.from(q, "hex"), Buffer.from(a, "hex")]);
  const answered = vectors.filter(([q, a]) => q.length === 3 && a.length === 2);
  assert.ok(answered.length >= 5, "the model carries the boot's examples");
  for (const [[done, allowed, total], [step, greeter]] of answered) assert.deepEqual(decide(done, allowed, total), { step, greeter: greeter === 1 }, `${done}, ${allowed}, ${total}`);
});

test("decide never shows a step ahead of the checks or the clock, and the greeter only at the end", () => {
  for (let total = 1; total <= 16; total += 1) for (let done = 0; done <= total; done += 1) for (let allowed = 0; allowed <= total; allowed += 1) {
    const { step, greeter } = decide(done, allowed, total);
    assert.ok(step <= done && step <= allowed && step <= total);
    assert.equal(greeter, done === total && allowed >= total);
  }
});

test("a boot log line has the kernel's time column and systemd's status", () => {
  assert.deepEqual(logLine(1234.5, "ok", "x"), { t: "[    1.234500]", tag: "[  OK  ]", text: "x" });
  assert.equal(logLine(0, "fail", "x").tag, "[FAILED]");
  assert.equal(logLine(0, "", "x").tag, "");
});
