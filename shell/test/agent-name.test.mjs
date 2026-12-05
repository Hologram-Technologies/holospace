// The agent's name (the owner's word: Hologram's own agent is named Q, everywhere). One name, said the same way in
// every place a person or a model meets it: agent-name.mjs, and the two files that cannot import it, the chat
// panel's script and the editor's extension, each held here to the same word. The mode called "Agent" keeps its name.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { AGENT_NAME } from "../agent-name.mjs";

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

test("the name is Q, and the panel and the extension say the same one", async () => {
  assert.equal(AGENT_NAME, "Q");
  for (const path of ["ide-extension/media/panel.js", "ide-extension/extension.js"]) {
    const said = /^\s*const AGENT = "([^"]+)";/m.exec(await read(path))?.[1];
    assert.equal(said, AGENT_NAME, path);
  }
});

test("where the agent is titled, it is titled by its name", async () => {
  assert.match(await read("ide-extension/media/panel-html.js"), new RegExp(`<title>${AGENT_NAME}</title>`));
  assert.match(await read("agents-panel.html"), new RegExp(`<title>${AGENT_NAME}</title>`));
  assert.match(await read("agents.html"), new RegExp(`<iframe id="chat" title="${AGENT_NAME}">`));
  const pkg = JSON.parse(await read("ide-extension/package.json"));
  assert.equal(pkg.contributes.viewsContainers.activitybar[0].title, AGENT_NAME);
  assert.equal(pkg.contributes.views["holospace-agent"][0].name, AGENT_NAME);
  // The extension's own name and its commands too; the ids that code and keys are bound to are not names and stay.
  assert.equal(pkg.displayName, AGENT_NAME);
  assert.equal(pkg.name, "holospace-agent");
  const titles = Object.fromEntries(pkg.contributes.commands.map((c) => [c.command, c.title]));
  assert.deepEqual([titles["holospace.newAgent"], titles["holospace.toggleAgent"], titles["holospace.inbox"]], [`New Chat with ${AGENT_NAME}`, `Toggle ${AGENT_NAME}`, `${AGENT_NAME}'s Inbox`]);
  assert.deepEqual(pkg.contributes.commands.map((c) => c.title).filter((x) => /Agent/.test(x)), [], "no command is still titled by the word Agent");
});

test("no sentence a person reads in the panel or the extension still says \"the agent\"; the mode is still Agent", async () => {
  // Strings only: what is between quotes or backticks on a line, comments left out.
  const strings = (text) => text.split("\n").filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line)).flatMap((line) => line.replace(/\/\/ .*$/, "").match(/"[^"\n]*"|`[^`\n]*`/g) ?? []);
  for (const path of ["ide-extension/media/panel.js", "ide-extension/extension.js"]) {
    const left = strings(await read(path)).filter((s) => /\bthe agent\b/i.test(s));
    assert.deepEqual(left, [], path);
  }
  assert.match(await read("ide-extension/media/panel.js"), /\{ id: "agent", name: "Agent"/);
});

test("a model is told who it is by the same name", async () => {
  const session = await read("agent-session.mjs");
  // One sentence says who answers (WHO), and both prompts begin with it: Ask and the agent's run. A named agent's own
  // sentence names Q too, as the agent it works under.
  assert.equal(session.split("`You are ${AGENT_NAME}, Hologram's own agent. `").length - 1, 1, "said once");
  assert.equal(session.split("(await WHO())").length - 1, 2, "Ask and the agent's run");
  assert.match(session, /you work under \$\{AGENT_NAME\}, Hologram's own agent/);
});
