// The AI settings panel in Chromium, Firefox and WebKit, under the shell page's own policy (Trusted Types required):
// a key typed into it is sealed in the secret worker and the field is emptied at once; no key is ever in the page's
// markup again; a model is granted through that key and kept as settings; a remote MCP server is refused unless HTTPS;
// removing the key removes every model that used it; keying Featherless offers its models and its key. Settings
// survive a reload of the page.
import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, join, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";

const moduleAt = process.env.PLAYWRIGHT_MODULE ?? join(execSync("npm root -g", { encoding: "utf8" }).trim(), "playwright", "index.mjs");
const playwright = await import(pathToFileURL(moduleAt).href);
const root = fileURLToPath(new URL("../", import.meta.url));
const KEY = "sk-panel-test-not-real-0123456789";
// space.html's own directives for scripts, workers and Trusted Types (the store starts its worker from a blob: it made).
const POLICY = "default-src 'none'; script-src 'self' blob: 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; connect-src 'self'; worker-src 'self' blob:; require-trusted-types-for 'script'; trusted-types holospace";
const server = createServer(async (request, response) => {
  try {
    const pathname = new URL(request.url, "http://localhost").pathname;
    if (pathname === "/panel-test.html") { response.setHeader("content-type", "text/html"); response.setHeader("content-security-policy", POLICY); return response.end("<!doctype html><meta charset=\"utf-8\"><title>panel</title><div id=\"root\"></div>"); }
    const path = resolve(root, "." + pathname);
    assert.ok(path.startsWith(root.endsWith(sep) ? root : root + sep));
    response.setHeader("content-type", { ".mjs": "text/javascript", ".js": "text/javascript", ".wasm": "application/wasm", ".json": "application/json" }[extname(path)] ?? "application/octet-stream");
    response.end(await readFile(path));
  } catch { response.writeHead(404).end(); }
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const url = `http://127.0.0.1:${server.address().port}/panel-test.html`;
test.after(() => server.close());

const open = (page) => page.evaluate(async () => {
  const { onDemandOf, openKernels } = await import("./kernel.mjs");
  const { bestBacking, openStore } = await import("./store.mjs");
  const { scriptURL } = await import("./trusted-types.mjs");
  const { agentPanel, secretsOf } = await import("./agent-panel.mjs");
  const bytes = async (p) => new Uint8Array(await (await fetch(p)).arrayBuffer());
  const pinned = await (await fetch("kernels/kernel.json")).json();
  const kernels = await openKernels({ holoBytes: await bytes(pinned.holo), pin: pinned.blake3, sha256: pinned.sha256, vectors: pinned.vectors, onDemand: onDemandOf(pinned, bytes) });
  const store = openStore(await bestBacking(), kernels);
  const secrets = secretsOf(new Worker(scriptURL("./secret-worker.mjs"), { type: "module" }));
  globalThis.panel = await agentPanel({ root: document.getElementById("root"), secrets, store, space: `blake3:${"cd".repeat(32)}` });
});
const settled = (page) => page.waitForFunction(() => document.getElementById("agent-status")?.textContent !== "" || document.querySelectorAll("#agent-keys li").length > 0, null, { timeout: 30_000 });

for (const name of (process.env.BROWSERS ?? "chromium,firefox,webkit").split(",")) {
  test(`${name}: the panel seals a key, grants a model through it, and never shows the key again`, { timeout: 180_000 }, async () => {
    const browser = await playwright[name].launch();
    try {
      const context = await browser.newContext();
      const page = await context.newPage();
      const violations = [];
      // Firefox has no Trusted Types and warns that it does not know their directives: a warning, not a violation.
      page.on("console", (m) => { if (/trusted|content security policy|refused/i.test(m.text()) && !/unknown directive/i.test(m.text())) violations.push(m.text()); });
      await page.goto(url);
      await open(page);
      await page.fill("#agent-key-name", "anthropic");
      await page.fill("#agent-key-value", KEY);
      await page.click("#agent-key-form button[type=submit]");
      await page.waitForFunction(() => /Kept sealed/.test(document.getElementById("agent-status").textContent), null, { timeout: 30_000 });
      assert.equal(await page.inputValue("#agent-key-value"), "", "the field is emptied");
      await page.waitForSelector("#agent-model-key option[value=anthropic]", { state: "attached" });
      await page.fill("#agent-model-id", "claude-opus-5-5");
      await page.click("#agent-model-form button[type=submit]");
      await page.waitForFunction(() => /may be called/.test(document.getElementById("agent-status").textContent));
      await page.fill("#agent-mcp-url", "http://mcp.example.com/mcp");
      await page.click("#agent-mcp-form button[type=submit]");
      await page.waitForFunction(() => /only over HTTPS/.test(document.getElementById("agent-status").textContent));
      const html = await page.content();
      assert.ok(!html.includes(KEY), "the key is nowhere in the page's markup");
      const settings = await page.evaluate(() => globalThis.panel.settings());
      assert.deepEqual(settings.models, [{ model: "claude-opus-5-5", provider: "anthropic", secret: "anthropic", providerClass: "standard" }]);
      assert.deepEqual(settings.secrets, ["anthropic"]);
      assert.ok(!JSON.stringify(settings).includes(KEY));
      // A reload: the settings and the key's name come back; the key itself never does. Playwright's WebKit on Windows
      // keeps nothing in the Cache API across a reload (shell README, Known limits), so there the panel starts empty.
      await page.reload();
      await open(page);
      if (name !== "webkit") {
        await page.waitForSelector("#agent-keys li", { state: "attached" });
        assert.match(await page.textContent("#agent-models"), /claude-opus-5-5/);
      } else {
        await page.fill("#agent-key-name", "anthropic"); await page.fill("#agent-key-value", KEY);
        await page.click("#agent-key-form button[type=submit]");
        await page.waitForSelector("#agent-keys li", { state: "attached" });
      }
      assert.ok(!(await page.content()).includes(KEY));
      // Removing the key removes the model that used it.
      await page.click("#agent-keys button[data-key=anthropic]");
      await page.waitForFunction(() => /removed/.test(document.getElementById("agent-status").textContent));
      assert.deepEqual((await page.evaluate(() => globalThis.panel.settings())).models, []);
      // Featherless, as a Cursor user picks a model: keying the provider turns the model form to it, offers its models
      // and picks its key, so granting one is a choice and a click. The key is sealed for api.featherless.ai only.
      await page.selectOption("#agent-key-provider", "featherless");
      await page.fill("#agent-key-name", ""); // a name left typed would name this key; empty, it is the provider's
      await page.fill("#agent-key-value", KEY);
      await page.click("#agent-key-form button[type=submit]");
      await page.waitForFunction(() => /Kept sealed as featherless, for api.featherless.ai only/.test(document.getElementById("agent-status").textContent), null, { timeout: 30_000 });
      await page.waitForSelector("#agent-model-key option[value=featherless]", { state: "attached" });
      await page.waitForFunction(() => document.getElementById("agent-model-key").value === "featherless");
      assert.equal(await page.inputValue("#agent-model-provider"), "featherless");
      assert.ok((await page.$$eval("#agent-model-suggest option", (o) => o.map((x) => x.value))).includes("zai-org/GLM-5.3"));
      await page.fill("#agent-model-id", "zai-org/GLM-5.3");
      await page.click("#agent-model-form button[type=submit]");
      await page.waitForFunction(() => /GLM-5.3 may be called/.test(document.getElementById("agent-status").textContent));
      assert.deepEqual((await page.evaluate(() => globalThis.panel.settings())).models, [{ model: "zai-org/GLM-5.3", provider: "featherless", secret: "featherless", providerClass: "standard" }]);
      assert.ok(!(await page.content()).includes(KEY));
      await page.click("#agent-keys button[data-key=featherless]");
      await page.waitForFunction(() => /featherless removed/.test(document.getElementById("agent-status").textContent));
      assert.deepEqual((await page.evaluate(() => globalThis.panel.settings())).models, []);
      // The model in the tab (agent-local-chat.mjs): granted with no key, its size said; no key is offered for it.
      assert.ok(!(await page.$$eval("#agent-key-provider option", (o) => o.map((x) => x.value))).includes("local"));
      await page.selectOption("#agent-model-provider", "local");
      assert.equal(await page.inputValue("#agent-model-id"), "qwen2.5-coder-1.5b-instruct");
      await page.click("#agent-model-form button[type=submit]");
      await page.waitForFunction(() => /runs in this tab: its 986 MB are fetched once/.test(document.getElementById("agent-status").textContent));
      assert.deepEqual((await page.evaluate(() => globalThis.panel.settings())).models, [{ model: "qwen2.5-coder-1.5b-instruct", provider: "local", secret: null, providerClass: "local" }]);
      // Publishing: an IPFS node that is not loopback over plain HTTP is refused; a loopback one is kept, then dropped.
      await page.fill("#agent-ipfs-api", "http://ipfs.example:5001");
      await page.click("#agent-ipfs-form button[type=submit]");
      await page.waitForFunction(() => /Not kept/.test(document.getElementById("agent-status").textContent));
      await page.fill("#agent-ipfs-api", "http://127.0.0.1:5001");
      await page.click("#agent-ipfs-form button[type=submit]");
      await page.waitForFunction(() => /publishes to the IPFS node/.test(document.getElementById("agent-status").textContent));
      assert.deepEqual((await page.evaluate(() => globalThis.panel.settings())).publish, { ipfs: "http://127.0.0.1:5001" });
      assert.match(await page.textContent("#agent-ipfs-now"), /publishes to the IPFS node at http:\/\/127.0.0.1:5001/);
      await page.click("#agent-ipfs-clear");
      await page.waitForFunction(() => /nothing is published/.test(document.getElementById("agent-status").textContent));
      assert.equal((await page.evaluate(() => globalThis.panel.settings())).publish, undefined);
      // Cursor's sections, in its order, and under Agents the run mode a Cursor user looks for: how the agent's
      // commands run, and the names that run at once. A name that is not a command's name is not kept.
      assert.deepEqual(await page.$$eval("#root h2", (nodes) => nodes.map((n) => n.textContent)), ["Agents", "Models", "Customize", "Publishing"]);
      assert.equal(await page.getAttribute("#root > div", "data-surface-id"), "settings", "the screen is drawn from Hologram's interface model");
      assert.equal(await page.inputValue("#agent-run-mode"), "ask", "asked every time until the person says otherwise");
      await page.selectOption("#agent-run-mode", "allowlist");
      await page.fill("#agent-allowlist", "check, build  verify");
      await page.click("#agent-limits button[type=submit]");
      // (The run mode was kept when it was chosen, and says "Saved." too: the allowlist kept by Save is waited for.)
      await page.waitForFunction(() => globalThis.panel.settings().allowlist?.length === 3);
      const ran = await page.evaluate(() => globalThis.panel.settings());
      assert.deepEqual([ran.runMode, ran.allowlist], ["allowlist", ["check", "build", "verify"]]);
      await page.fill("#agent-allowlist", "check ls;rm");
      await page.click("#agent-limits button[type=submit]");
      await page.waitForFunction(() => /Not saved/.test(document.getElementById("agent-status").textContent));
      assert.deepEqual((await page.evaluate(() => globalThis.panel.settings())).allowlist, ["check", "build", "verify"], "what was kept is unchanged");
      // A choice is kept when it is made, with no Save pressed (found in the built-in browser: "open" chosen, never kept).
      await page.fill("#agent-allowlist", "check build verify");
      const was = (await page.evaluate(() => globalThis.panel.settings())).privacy;
      const other = was === "open" ? "private" : "open";
      await page.selectOption("#agent-privacy", other);
      await page.waitForFunction((want) => globalThis.panel.settings().privacy === want, other, { timeout: 10_000 });
      // A change to the model (as Q's surface.patch makes one) redraws the screen around the live controls: the words
      // change, Customize moves above Models, and what the person was typing stays where it was, with the focus.
      await page.fill("#agent-model-id", "half-typed");
      await page.focus("#agent-model-id");
      const redrawn = await page.evaluate(async () => {
        const { SURFACES } = await import("./ui-surfaces.mjs");
        const { applyPatch } = await import("./surface.mjs");
        const next = applyPatch(SURFACES.AiSettingsSurface, [{ set: "intro", field: "text", value: "Changed by the model." }, ...["customize", "mcp-title", "agent-mcp-form", "mcp-list", "plugins-title", "plugins-about", "agent-plugin-actions", "plugin-list", "skills-title", "skills-about", "agent-skill-search", "skill-results", "skill-list", "web-title", "agent-web-form", "web-list", "search-title", "agent-search-form"].reverse().map((id) => ({ move: id, parent: "settings", after: "bridge" }))]);
        const drawn = globalThis.panel.surface(next);
        return { drawn, intro: document.querySelector('[data-surface-id="intro"]').textContent, headings: [...document.querySelectorAll("#root h2")].map((n) => n.textContent), titles: [...document.querySelectorAll("#root h2, #root h3")].map((n) => n.textContent).join(" | "), order: JSON.stringify([...document.querySelectorAll("#root [data-surface-id]")].map((n) => n.getAttribute("data-surface-id"))) === JSON.stringify(next.map((e) => e.id)), value: document.getElementById("agent-model-id").value, focused: document.activeElement?.id };
      });
      assert.equal(redrawn.intro, "Changed by the model.");
      assert.deepEqual(redrawn.headings, ["Agents", "Customize", "Models", "Publishing"]);
      assert.ok(redrawn.order, "the page's elements are in the model's order");
      assert.match(redrawn.titles, /^Agents \| Approvals and execution \| (Outside agents \| )?Customize \| MCP servers \| Plugins \| Skills \| Web pages \| Web search \| Models \| Keys \| Models \| Publishing$/);
      assert.equal(redrawn.value, "half-typed");
      assert.equal(redrawn.focused, "agent-model-id");
      assert.equal(redrawn.drawn.created, 0, "nothing made again: the screen was changed in place");
      // The health window: a version of the model that drops a form the panel answers does not hold. The page draws
      // the last version that held again, says so, and keeps the failed one's label in a quarantine that survives a
      // reload, so it is refused at once the next time.
      const broken = await page.evaluate(async () => {
        const { SURFACES } = await import("./ui-surfaces.mjs");
        const { applyPatch } = await import("./surface.mjs");
        const bad = applyPatch(SURFACES.AiSettingsSurface, { remove: "agent-key-form" });
        const first = globalThis.panel.surface(bad);
        const still = Boolean(document.getElementById("agent-key-form")) && document.getElementById("agent-model-id").value === "half-typed";
        const said = document.getElementById("agent-status").textContent;
        const again = globalThis.panel.surface(bad);
        return { first, still, said, again, kept: JSON.parse(localStorage.getItem("hologram-ui-quarantine") ?? "[]").length };
      });
      assert.equal(broken.first.rolledBack, true);
      assert.deepEqual(broken.first.missing, ["agent-key-form"]);
      assert.ok(broken.still, "the screen is back as it was, with what the person typed");
      assert.match(broken.said, /did not hold \(missing: agent-key-form\); it is back as it was/);
      assert.deepEqual(broken.again, { refused: "quarantined" });
      assert.equal(broken.kept, 1);
      assert.deepEqual(violations, []);
    } finally { await browser.close(); }
  });
}
