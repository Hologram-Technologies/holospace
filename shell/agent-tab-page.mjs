// The page agent.html: opens the agent's Hologram in this tab (agent-tab.mjs) and offers it as `hologram.mcp`, and to a
// browser that lets pages offer tools to its agent (WebMCP, `navigator.modelContext`), as those tools too. Nothing is
// decided here.
const state = document.getElementById("state");
const said = (text) => { state.textContent = text; };
let resolve, reject;
const ready = new Promise((ok, no) => { resolve = ok; reject = no; });
ready.catch(() => {});
// Set before anything opens, so an agent that finds the page early waits on `ready` rather than finding nothing.
Object.defineProperty(globalThis, "hologram", { value: Object.freeze({ ready, mcp: async (message) => (await ready).mcp(message) }), enumerable: true });
try {
  const t0 = performance.now();
  const { openAgentTab } = await import("./agent-tab.mjs");
  const tab = await openAgentTab();
  resolve(tab);
  said(`Ready in ${Math.round(performance.now() - t0)} ms: holospace "${tab.space}". Call hologram.mcp(message).`);
  // WebMCP, where the browser has it: each tool offered to the browser's own agent, called as an outside agent calls it.
  const context = globalThis.navigator?.modelContext;
  if (context && typeof context.registerTool === "function") {
    for (const tool of await tab.list()) {
      try {
        context.registerTool({ name: tool.name, description: tool.description, inputSchema: tool.inputSchema, execute: async (args) => {
          const out = await tab.call(tool.name, args ?? {});
          const text = out.answer === "ok" ? JSON.stringify(out.result) : `the holospace's kernel answered ${out.answer}`;
          return { content: [{ type: "text", text }], isError: out.answer !== "ok" || typeof out.result?.error === "string" };
        } });
      } catch { /* a browser that refuses one tool refuses only that one */ }
    }
  }
} catch (error) {
  reject(error);
  said(`Hologram could not open here: ${error?.message ?? error}`);
}
