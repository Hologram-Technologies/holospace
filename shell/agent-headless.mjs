// The headless agent (docs/CURSOR-PARITY.md 2.8): the in-tab agent, run on a goal by a client outside the tab (the
// `holospace-agent` CLI over holospace-mcp-bridge, or CI), as one more tool on the MCP inbound side: `agent.run`.
// The call is the tool word's like any other (class write: it writes the agent's branch, never the live tree); the
// session runs its loop with every model call and tool call decided as in the tab. The answer names what was made by
// its κ: the branch's checkpoint (the tree, as a manifest in the store), the tree's κ, and the transcript's head.
import { askAll } from "./agent-kernel.mjs";
import { mcpToolList } from "./agent-tools.mjs";

export const RUN = Object.freeze({
  name: "agent.run",
  description: "Run the holospace's own agent on a goal, on its branch (never the live tree). Gives the answer, the branch's checkpoint and the transcript, each by its BLAKE3 label.",
  inputSchema: { type: "object", properties: { goal: { type: "string", description: "what the agent should do" }, mode: { type: "string", enum: ["agent", "plan", "ask"], description: "Agent (default), Plan or Ask" } }, required: ["goal"], additionalProperties: false },
  annotations: { readOnlyHint: false, openWorldHint: false },
});

// 3.3, from the CLI: the CLI holds no Prism ID, so it asks the person's paired tab to sign and send the task to their
// other devices (agent-inbox.mjs). Class network: the branch's files leave this tab, sealed, for the person's devices.
const DELEGATE = Object.freeze({
  name: "agent.delegate",
  description: "Send a task to run in the background on another of the person's devices, starting from the agent's branch as it is; its result comes back as a branch to keep. Gives the capsule's BLAKE3 label.",
  inputSchema: { type: "object", properties: { task: { type: "string", description: "what the agent should do there" }, allowed: { type: "string", enum: ["read", "write"], description: "what it may do there: read, or write its own branch (default)" } }, required: ["task"], additionalProperties: false },
  annotations: { readOnlyHint: false, openWorldHint: true },
});

/** `tools` (agentTools) with `agent.run` added, run by `session` (agentSession) on its branch; with `inbox`, `agent.delegate` too. */
export function withAgentRun(tools, session, { kernels, maxTurns = 12, inbox = null }) {
  const NAMES = new Set([RUN.name, ...(inbox ? [DELEGATE.name] : [])]);
  async function call(calls, caller) {
    const mine = calls.filter((c) => NAMES.has(c.name));
    const rest = calls.filter((c) => !NAMES.has(c.name));
    const theirs = rest.length ? await tools.call(rest, caller) : [];
    const decided = await askAll(kernels, mine.map((c) => ["tool", {
      granted: caller.granted ? "yes" : "no", live: caller.live ? "yes" : "no", signed: caller.signed ? "yes" : "no", bound: caller.bound ? "yes" : "no",
      scoped: caller.scope === "all" || caller.scope?.has?.(c.name) ? "yes" : "no", effect: c.name === DELEGATE.name ? "network" : "write",
      allowed: ["read", "write", "network"].includes(caller.allowed) ? caller.allowed : "?", offline: tools.session?.offline ? "yes" : "no",
      tainted: tools.session?.tainted ? "yes" : "no", consent: caller.consent?.has?.(c.id) ? "fresh" : "none", machine: "no",
    }]));
    const ran = [];
    for (const [i, c] of mine.entries()) {
      if (decided[i] !== "ok") { ran.push({ id: c.id, name: c.name, answer: decided[i] }); continue; }
      if (c.name === DELEGATE.name) {
        const sent = await inbox.send({ live: session.branch.vfs, task: String(c.input?.task ?? "").slice(0, 8000), grants: { allowed: c.input?.allowed === "read" ? "read" : "write" }, to: { kind: "device", account: inbox.me } });
        ran.push({ id: c.id, name: c.name, answer: "ok", result: { capsule: sent.label, base: sent.capsule.base } });
        continue;
      }
      const goal = String(c.input?.goal ?? "");
      const mode = ["agent", "plan", "ask"].includes(c.input?.mode) ? c.input.mode : "agent";
      const out = await session.run(goal, { mode, maxTurns });
      const point = await session.branch.checkpoint(`agent.run: ${goal}`.slice(0, 200));
      ran.push({ id: c.id, name: c.name, answer: "ok", result: { answer: out.answer, turns: out.turns, stopped: out.stopped ?? null, branch: point.label, tree: point.tree, changed: session.branch.diff().map((d) => d.path), transcript: await session.transcript.head() } });
    }
    return calls.map((c) => [...theirs, ...ran].find((r) => r.id === c.id));
  }
  return Object.freeze({ ...tools, call, list: tools.list, mcpList: () => [...mcpToolList(), RUN, ...(inbox ? [DELEGATE] : [])] });
}
