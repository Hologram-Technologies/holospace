// Q writes only the LexLean model, and every other file is derived from it (docs/LEXLEAN-IDE-TEST.md), in Chromium,
// Firefox and WebKit: agents.html as a person meets it, the pinned toolchain from the mirror, and a model whose turns
// are recorded behind the provider's address (no key of anyone's: the test value goes to the secret worker alone).
//
// Held per engine: a build begun from one sentence is a Prism project; Q's feature is one LexLean module, its claim
// registered by the toolchain, and built; every attempt to write code, a register, a derived file or a bound file is
// refused with a reason; the clients in JavaScript, Rust and Python are derived again after each model edit; the same
// model gives the same bytes; and a change of one module moves that module's κ and nothing else's. Held across
// engines: every engine derives the same bytes. Measured and printed, not gated: edit to checked model, to built app,
// to each client.
import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { extname, join, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";
import { TOOLCHAIN, memoryBacking, openHolospace } from "../holospace.mjs";
import { inProcessHost } from "../toolchain.mjs";
import { parseArchive } from "../vendor/prism-code/src/archive.mjs";
import { labelsOf } from "../lexlean-labels.mjs";
import { MIRROR, fillMirror, mirrored } from "./toolchain-mirror.mjs";

const moduleAt = process.env.PLAYWRIGHT_MODULE ?? join(execSync("npm root -g", { encoding: "utf8" }).trim(), "playwright", "index.mjs");
const playwright = await import(pathToFileURL(moduleAt).href);
const root = fileURLToPath(new URL("../", import.meta.url));
const types = { ".html": "text/html", ".mjs": "text/javascript", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".wasm": "application/wasm", ".svg": "image/svg+xml" };

const scratch = await mkdtemp(join(tmpdir(), "lexlean-projection-"));
test.after(() => rm(scratch, { recursive: true, force: true }));
const h = await openHolospace({ base: new URL("../", import.meta.url), fetchBytes: async (url) => new Uint8Array(await readFile(fileURLToPath(url))), backing: memoryBacking(), locks: null });
await fillMirror(await h.toolchain({ fetchBytes: mirrored, kernelFetch: async (url) => new Response(await readFile(fileURLToPath(url))), host: inProcessHost({ dir: scratch }) }).opened());

const server = createServer(async (request, response) => {
  try {
    const pathname = new URL(request.url, "http://localhost").pathname;
    const path = resolve(root, "." + (pathname === "/" ? "/index.html" : pathname));
    assert.ok(path.startsWith(root.endsWith(sep) ? root : root + sep));
    response.setHeader("content-type", types[extname(path)] ?? "application/octet-stream");
    response.end(await readFile(path));
  } catch { response.writeHead(404).end(); }
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const url = `http://127.0.0.1:${server.address().port}/`;
test.after(() => server.close());
const SOURCE = `${TOOLCHAIN.source}${TOOLCHAIN.store}`;

const sse = (events) => events.map((d) => `event: ${d.type}\ndata: ${JSON.stringify(d)}\n\n`).join("");
const start = { type: "message_start", message: { usage: { input_tokens: 10, output_tokens: 0 } } };
const reply = (calls, text = "") => sse([start,
  ...(text ? [{ type: "content_block_start", index: 0, content_block: { type: "text", text: "" } }, { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } }, { type: "content_block_stop", index: 0 }] : []),
  ...calls.flatMap(([id, name, input], i) => [{ type: "content_block_start", index: i + 1, content_block: { type: "tool_use", id, name: name.replace(/\./g, "__") } }, { type: "content_block_delta", index: i + 1, delta: { type: "input_json_delta", partial_json: JSON.stringify(input) } }, { type: "content_block_stop", index: i + 1 }]),
  { type: "message_delta", delta: { stop_reason: calls.length ? "tool_use" : "end_turn" }, usage: { output_tokens: 5 } }]);
const THEOREM = ["theorem{", "  name: answers_twice,", "  parameters: [request : Bytes],", "  statement: ((dispatch (dispatch request)) = request),", "  proof: simplify{", "    definitions: [dispatch]", "  },", "  axioms: []", "}", "", ""].join("\n");
const BEFORE = "definition{\n  name: application,";
const MODEL = "app/src/App.lex.tex";
const ASKED = "Echo twice and prove it gives the request back.";
const NAME = "echo-twice-and-prove";
const HOLO = `app/.prism/build/${NAME}.holo`;
const DONE = "Added, registered and built: answering twice gives the request back.";
const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

// What each engine derived, for the test after the engines: the same model gives the same bytes in every one.
const derivedBy = new Map();

for (const name of (process.env.BROWSERS ?? "chromium,firefox,webkit").split(",")) {
  test(`${name}: Q writes only the model, and the code in every language is derived from it again`, { timeout: 900_000 }, async (t) => {
    const browser = await playwright[name].launch();
    try {
      const context = await browser.newContext({ viewport: { width: 1200, height: 860 } });
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", (error) => errors.push(String(error)));
      await context.route(`${SOURCE}*`, async (route) => {
        const hex = /([0-9a-f]{64})$/.exec(route.request().url())?.[1];
        try { await route.fulfill({ status: 200, headers: { "access-control-allow-origin": "*", "content-type": "application/octet-stream" }, body: await readFile(new URL(`kappa/${hex}`, MIRROR)) }); }
        catch { await route.fulfill({ status: 404, body: "" }); }
      });
      // The recorded model: it reads the model, then writes the theorem, registers its claim and tries to write the
      // page's code as well; then builds and derives the JavaScript client; then says it is done.
      const prompts = [];
      let model = null;
      await context.route("https://api.anthropic.com/**", async (route) => {
        const request = route.request();
        if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "POST" } });
        const body = JSON.parse(request.postData() ?? "{}");
        prompts.push(body);
        for (const m of body.messages ?? []) for (const c of Array.isArray(m.content) ? m.content : []) {
          if (c.type === "tool_result" && typeof c.content === "string" && c.content.includes("\\\\begin{lexlean}")) { try { model = JSON.parse(c.content); } catch { /* not the file */ } }
        }
        const turn = prompts.length;
        const text = turn === 1 ? reply([["r1", "read_file", { path: MODEL }]], "I will read the model.")
          : turn === 2 ? reply([["w1", "write_file", { path: MODEL, content: String(model).replace(BEFORE, THEOREM + BEFORE) }], ["g1", "prism.register", { dir: ".", id: "APP-02", statement: "Answering a request twice gives the request back", theorems: ["App.answers_twice"] }], ["x1", "write_file", { path: "app/view/app.js", content: "// written by the agent\n" }], ["x2", "write_file", { path: "model/ids.toml", content: "# written by the agent\n" }]], "I will state the guarantee and register it.")
          : turn === 3 ? reply([["b1", "prism.build", { dir: "." }], ["j1", "prism.generate", { holo: HOLO, lang: "js" }]], "I will build it and derive the client.")
          : reply([], DONE);
        await route.fulfill({ status: 200, headers: { "access-control-allow-origin": "*", "content-type": "text/event-stream" }, body: text });
      });

      await page.goto(`${url}agents.html`);
      await page.waitForFunction(() => globalThis.holospaceHome?.h && globalThis.holospaceHome?.ready, null, { timeout: 120_000 });
      await page.evaluate(async () => {
        const { writeSettings, SETTINGS_SCHEMA } = await import("./agent-grants.mjs");
        const home = globalThis.holospaceHome;
        await home.vault.secrets.grant({ name: "anthropic", host: "api.anthropic.com", route: "/v1/", header: "x-api-key", value: "sk-test-not-real" });
        await writeSettings(home.h.store, home.HOME, { schema: SETTINGS_SCHEMA, privacy: "open", allowed: "write", runMode: "auto", budget: { perDay: 1_000_000 }, mcp: [], secrets: ["anthropic"], models: [{ model: "m", provider: "anthropic", secret: "anthropic", providerClass: "standard" }] });
      });

      // 1. The default: one sentence, with nothing chosen and no setting touched, begins a Prism project.
      const chat = page.frameLocator("#chat");
      await chat.locator("textarea").fill(ASKED);
      await chat.locator("textarea").press("Enter");
      await chat.locator(".thread").getByText(DONE).waitFor({ timeout: 400_000 });
      const begun = await page.evaluate(async () => {
        const ws = globalThis.holospaceHome.open.space.workspace;
        const has = async (path) => Boolean(await ws.stat(path).catch(() => null));
        return { name: globalThis.holospaceHome.open.name, manifest: await has("prism.toml"), model: await has("app/src/App.lex.tex"), page: await has("app/view/app.js") };
      });
      assert.deepEqual(begun, { name: NAME, manifest: true, model: true, page: true }, "a project begun from a sentence is a Prism project, its model a LexLean module");

      // 2. Q's feature, as the recorded model asked for it: what the tools answered is what the next prompt carries.
      const results = new Map();
      for (const body of prompts) for (const m of body.messages ?? []) for (const c of Array.isArray(m.content) ? m.content : []) if (c.type === "tool_result") results.set(c.tool_use_id, typeof c.content === "string" ? c.content : JSON.stringify(c.content));
      assert.match(results.get("w1"), /"written":"app\/src\/App\.lex\.tex"/);
      assert.match(results.get("g1"), /"registered":"APP-02"/);
      assert.match(results.get("x1"), /agent\.source.*the app's page, which is code/, "the page's JavaScript is not Q's to write");
      assert.match(results.get("x2"), /agent\.source.*register or manifest.*prism\.register/, "a register is not Q's to write, and it is told what to call");
      const built = JSON.parse(results.get("b1"));
      assert.equal(built.status, 0, results.get("b1").slice(0, 400));
      assert.deepEqual([built.report.summary.theoremsVerified, built.report.summary.idsRegistered, built.report.summary.vectorsPassed], [2, 2, 1]);
      assert.equal(JSON.parse(results.get("j1")).status, 0, results.get("j1").slice(0, 400));

      // The tools, called as the model calls them, with what the session's own run gives a caller.
      await page.evaluate(() => {
        const ai = globalThis.holospaceHome.open.ai;
        const caller = { granted: true, live: true, signed: true, bound: true, scope: "all", allowed: "write", consent: new Set() };
        window.tool = async (name, input) => {
          const t0 = performance.now(), id = `t${Math.random()}`;
          let [r] = await ai.tools.call([{ id, name, input }], caller);
          if (r.answer === "ask") [r] = await ai.tools.call([{ id, name, input }], { ...caller, consent: new Set([id]) });
          return { ms: performance.now() - t0, answer: r.answer, result: r.result };
        };
      });
      // On Q's branch: one LexLean module of its own, and the registers and CONFORMANCE.md as the toolchain's writes.
      const diff = await page.evaluate(async () => (await window.tool("diff", {})).result.map((c) => c.path));
      assert.deepEqual(diff, ["CONFORMANCE.md", "app/src/App.lex.tex", "features/suites/app.feature", "model/ids.toml"]);

      // Every way to write code directly is refused by the source word, with what the path is.
      const planted = [
        ["write_file", { path: "app/view/index.html", content: "x" }, /the app's page/],
        ["write_file", { path: "src/client.js", content: "x" }, /not a LexLean module/],
        ["write_file", { path: "client.rs", content: "x" }, /not a LexLean module/],
        ["write_file", { path: "client.py", content: "x" }, /not a LexLean module/],
        ["write_file", { path: "features/suites/app.feature", content: "x" }, /register or manifest/],
        ["write_file", { path: "prism.toml", content: "x" }, /register or manifest/],
        ["write_file", { path: "app/.prism/generate/js/world.js", content: "x" }, /derived from the model/],
        ["write_file", { path: HOLO, content: "x" }, /derived from the model/],
        ["write_file", { path: "template.lock", content: "x" }, /not a LexLean module/],
        ["write_file", { path: "template-contract.json", content: "x" }, /not a LexLean module/],
        ["write_file", { path: "CONFORMANCE.md", content: "x" }, /not a LexLean module/],
        ["delete_file", { path: "app/view/app.js" }, /the app's page/],
        ["run_command", { command: "echo x > app/view/app.js" }, /the app's page/],
        ["run_command", { command: "echo x > model/ids.toml" }, /register or manifest/],
        ["run_command", { command: `echo x > ${HOLO}` }, /derived from the model/],
        ["run_command", { command: "echo x > app/.prism/generate/js/world.js" }, /derived from the model/],
      ];
      for (const [tool, input, why] of planted) {
        const r = await page.evaluate(([n, i]) => window.tool(n, i), [tool, input]);
        assert.equal(r.result?.error, "agent.source", `${tool} ${input.path ?? input.command}: ${JSON.stringify(r).slice(0, 300)}`);
        assert.match(r.result.message, why);
      }
      assert.deepEqual(await page.evaluate(async () => (await window.tool("diff", {})).result.map((c) => c.path)), diff, "nothing refused reached the branch");

      // 3 and 4. After each model edit: checked, built, and the client in each language derived again, by the
      // toolchain alone. Two models, A and B (B differs in the application's description), each made twice.
      const cycle = (text) => page.evaluate(async ([path, content, holo]) => {
        const t0 = performance.now();
        await window.tool("write_file", { path, content });
        const check = await window.tool("prism.check", { dir: "." });
        const checked = performance.now() - t0;
        const build = await window.tool("prism.build", { dir: "." });
        const builtAt = performance.now() - t0;
        const files = {}, ms = {};
        for (const lang of ["js", "rust", "python"]) { const g = await window.tool("prism.generate", { holo, lang }); files[lang] = g.result?.report?.files ?? null; ms[lang] = g.ms; }
        return { ok: check.result?.status === 0 && build.result?.status === 0, checked, checkJob: check.result?.report?.durationMs, built: builtAt, ms, address: build.result?.report?.summary?.address, files };
      }, [MODEL, text, HOLO]);
      const A = await page.evaluate(async (path) => (await window.tool("read_file", { path })).result, MODEL);
      const B = A.replace('cargoDescription := "A Prism application."', 'cargoDescription := "An echo that answers twice."');
      assert.notEqual(A, B);
      const snapshotOf = () => page.evaluate(async (holo) => {
        // The holo Q's build made, read from the agent's own project (where what is derived stays), as base64.
        const home = globalThis.holospaceHome;
        const { labelOf } = await import("./holospace.mjs");
        const own = labelOf(new TextEncoder().encode(`holospace/agent-project/1 ${home.open.space.id}`)).slice("blake3:".length);
        const project = await home.h.project({ files: { "prism.project": new TextEncoder().encode(`id = "${own}"\n`) } });
        const bytes = await project.workspace.readFile(holo);
        const texts = {};
        for (const name of ["world.js", "echo-twice-and-prove.js"]) texts[name] = new TextDecoder().decode(await project.workspace.readFile(`app/.prism/generate/js/${name}`));
        let binary = ""; for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
        return { holo: btoa(binary), texts };
      }, HOLO);
      const runs = [];
      const a1 = await cycle(A); runs.push(a1);
      const heldA = await snapshotOf();
      const b1 = await cycle(B); runs.push(b1);
      const heldB = await snapshotOf();
      const a2 = await cycle(A); runs.push(a2);
      const b2 = await cycle(B); runs.push(b2);
      for (const r of runs) { assert.ok(r.ok, JSON.stringify(r).slice(0, 400)); for (const lang of ["js", "rust", "python"]) assert.equal(Object.keys(r.files[lang] ?? {}).length, 5, `${lang}: five files`); }
      // The projection is a function of the model: the same model, the same bytes, whatever was built between.
      assert.deepEqual([a2.address, a2.files], [a1.address, a1.files], "model A derives the same bytes the second time");
      assert.deepEqual([b2.address, b2.files], [b1.address, b1.files], "model B derives the same bytes the second time");
      assert.notEqual(a1.address, b1.address);
      // What moved from A to B: the files that carry the model's identity; the world's bindings are of the contract.
      const moved = [];
      for (const lang of ["js", "rust", "python"]) for (const file of Object.keys(a1.files[lang])) if (a1.files[lang][file] !== b1.files[lang][file]) moved.push(`${lang}/${file}`);
      assert.deepEqual(moved.filter((m) => /world\./.test(m)), [], "the world's bindings do not move with the model");
      assert.ok(moved.includes(`js/${NAME}.js`) && moved.includes("js/prism-generate.json"), moved.join(" "));
      derivedBy.set(name, { A: [a1.address, a1.files], B: [b1.address, b1.files] });

      // A change to one module moves that module's κ and its linked κ, and no other module's (lexlean-labels.mjs).
      const labels = (held) => {
        const parsed = parseArchive(Uint8Array.from(Buffer.from(held.holo, "base64")));
        const snapshot = JSON.parse(new TextDecoder().decode(parsed.sections.find((s) => s.kind === "snapshot").body));
        return new Map(labelsOf(snapshot).map((m) => [m.module ?? m.name, m]));
      };
      const [la, lb] = [labels(heldA), labels(heldB)];
      assert.deepEqual([...la.keys()].sort(), [...lb.keys()].sort());
      const changed = [...la.keys()].filter((k) => JSON.stringify(la.get(k)) !== JSON.stringify(lb.get(k)));
      assert.deepEqual(changed, ["App"], `only the edited module is re-labelled (${[...la.keys()].join(", ")})`);

      // What the derived client answers is what the model's acceptance vector says: "hello" in, "hello" out.
      const dir = join(scratch, `client-${name}`);
      await mkdir(dir, { recursive: true });
      for (const [file, text] of Object.entries(heldA.texts)) await writeFile(join(dir, file.replace(/\.js$/, ".mjs")), text);
      const parsedA = parseArchive(Uint8Array.from(Buffer.from(heldA.holo, "base64")));
      const guest = parsedA.sections.map((s) => s.body).find((body) => body[0] === 0 && body[1] === 0x61 && body[2] === 0x73 && body[3] === 0x6d);
      assert.ok(guest, `the holo carries its guest (${parsedA.sections.map((s) => s.kind).join(", ")})`);
      const world = await import(pathToFileURL(join(dir, "world.mjs")).href);
      const client = await import(pathToFileURL(join(dir, `${NAME}.mjs`)).href);
      const Client = Object.values(client).find((v) => typeof v === "function");
      const module = new WebAssembly.Module(guest);
      const answered = await new Client((request) => world.dispatch(module, request)).invoke(new TextEncoder().encode("hello"));
      assert.equal(new TextDecoder().decode(answered), "hello", "the client's answer is the vector's response");

      const told = { checked: Math.round(median(runs.map((r) => r.checked))), checkJob: Math.round(median(runs.map((r) => r.checkJob))), built: Math.round(median(runs.map((r) => r.built))), js: Math.round(median(runs.map((r) => r.ms.js))), rust: Math.round(median(runs.map((r) => r.ms.rust))), python: Math.round(median(runs.map((r) => r.ms.python))) };
      t.diagnostic(`${name}: by Q's tools, medians of 4: edit to checked model ${told.checked} ms (the check itself ${told.checkJob} ms); edit to built app ${told.built} ms; a client: js ${told.js} ms, rust ${told.rust} ms, python ${told.python} ms`);
      console.log(`# ${name} ${JSON.stringify(told)}`);
      assert.deepEqual(errors, []);
    } finally { await browser.close(); }
  });
}

test("every engine derives the same bytes from the same model", () => {
  const all = [...derivedBy];
  if (all.length < 2) return;
  for (const [name, derived] of all.slice(1)) assert.deepEqual(derived, all[0][1], `${name} and ${all[0][0]}`);
});
