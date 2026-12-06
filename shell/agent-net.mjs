// The agent's network tools (holo-build-verdant-networking-prompt.md, non-negotiable 6): an agent never writes code
// that reaches another device. What it has are three words it asks.
//
//   net.devices   which of the person's devices are here, each "direct" or "relayed"
//   net.preview   propose that a port's preview be opened on another device
//   net.share     propose that the project be offered to the person's other devices
//
// Each call is the tool word's first (HK-27), as every tool is: net.devices in class read, the other two in class
// network. Then the peer word (HK-83) is asked with `asker` agent, which it never answers `open`: it answers `ask`. So
// the two that would reach another device answer `ask` and do nothing. Inside a turn that is the IDE's own approval
// card (Run / Skip, as for any tool that asks): the agent's loop calls again with the person's consent for that call,
// which is the person's act, put to the peer word with `asker` person, and only then done. A proposal the person was
// not there for stays listed (`proposals`) to accept or dismiss later. A model's reply, a tool's output or a page's
// text can therefore propose a share and never make one. What will be exposed, and that it is to the person's own
// devices, is in the call's input, since the card draws its body from that.
import { askAll } from "./agent-kernel.mjs";
import { mcpToolList } from "./agent-tools.mjs";

const DEVICES = Object.freeze({
  name: "net.devices",
  description: "List the person's other devices that are here now, each reached \"direct\" or \"relayed\". Reads only.",
  inputSchema: { type: "object", properties: {}, additionalProperties: false },
  annotations: { readOnlyHint: true, openWorldHint: false },
});
const PREVIEW = Object.freeze({
  name: "net.preview",
  description: "Propose opening the preview of a port on another of the person's devices. Nothing is shared until the person accepts the proposal.",
  inputSchema: { type: "object", properties: { port: { type: "integer", description: "the port the server listens on" } }, required: ["port"], additionalProperties: false },
  annotations: { readOnlyHint: false, openWorldHint: true },
});
const SHARE = Object.freeze({
  name: "net.share",
  description: "Propose offering this project to the person's other devices. Nothing is offered until the person accepts the proposal.",
  inputSchema: { type: "object", properties: { name: { type: "string", description: "a name for the project" } }, additionalProperties: false },
  annotations: { readOnlyHint: false, openWorldHint: true },
});
export const NET_TOOLS = Object.freeze([DEVICES, PREVIEW, SHARE]);
const EFFECT = Object.freeze({ [DEVICES.name]: "read", [PREVIEW.name]: "network", [SHARE.name]: "network" });
const refuse = (code, message, extra = {}) => { throw Object.assign(new Error(message), { code, ...extra }); };

/**
 * `tools` (agentTools, or withAgentRun's) with the three network tools added. Given:
 *   net       the net kernel's asker (net-kernel.mjs)
 *   devices   () -> [{ device, path }]: device sync's peers
 *   acts      { preview(port), share(name) }: what accepting a proposal does, run only by `proposals.accept`
 *   privacy   the holospace's class
 * Gives the tools, and `proposals`: { list(), accept(id), dismiss(id) }, the person's side.
 */
export function withNetTools(tools, { kernels, net, devices = () => [], acts = {}, privacy = "open" }) {
  // A tool whose act this holospace cannot do is not offered: an agent is not shown a word that can only be refused.
  const OFFERED = NET_TOOLS.filter((tool) => tool.name === DEVICES.name || typeof acts[tool.name === PREVIEW.name ? "preview" : "share"] === "function");
  const NAMES = new Set(OFFERED.map((tool) => tool.name));
  const waiting = new Map(); // id -> { id, kind, port?, name?, at }
  const peerFacts = (asker) => ({ party: "device", proof: "valid", invite: "none", fresh: "yes", privacy, asker });

  async function call(calls, caller) {
    const mine = calls.filter((c) => NAMES.has(c.name));
    const rest = calls.filter((c) => !NAMES.has(c.name));
    const theirs = rest.length ? await tools.call(rest, caller) : [];
    const decided = await askAll(kernels, mine.map((c) => ["tool", {
      granted: caller.granted ? "yes" : "no", live: caller.live ? "yes" : "no", signed: caller.signed ? "yes" : "no", bound: caller.bound ? "yes" : "no",
      scoped: caller.scope === "all" || caller.scope?.has?.(c.name) ? "yes" : "no", effect: EFFECT[c.name],
      allowed: ["read", "write", "network"].includes(caller.allowed) ? caller.allowed : "?", offline: tools.session?.offline ? "yes" : "no",
      tainted: tools.session?.tainted ? "yes" : "no", consent: caller.consent?.has?.(c.id) ? "fresh" : "none", machine: "no",
    }]));
    const ran = [];
    for (const [i, c] of mine.entries()) {
      if (decided[i] !== "ok") { ran.push({ id: c.id, name: c.name, answer: decided[i] }); continue; }
      if (c.name === DEVICES.name) {
        ran.push({ id: c.id, name: c.name, answer: "ok", result: { devices: devices().map((p) => ({ name: p.device.slice(7, 13), path: p.path === "direct" ? "direct" : p.path === "relay" ? "relayed" : "not reached" })) } });
        continue;
      }
      const port = c.input?.port;
      if (c.name === PREVIEW.name && !(Number.isInteger(port) && port > 0 && port < 65536)) { ran.push({ id: c.id, name: c.name, answer: "refuse" }); continue; }
      const proposal = c.name === PREVIEW.name ? { kind: "preview", port } : { kind: "share", name: String(c.input?.name ?? "").slice(0, 200) || "project" };
      const id = `net-${c.id}`;
      // The person said Run to this very call (the approval card): their act. The peer word is asked as the person.
      if (caller.consent?.has?.(c.id)) {
        waiting.delete(id);
        const yes = await net.ask("peer", peerFacts("person"));
        if (yes !== "open") { ran.push({ id: c.id, name: c.name, answer: yes }); continue; }
        const act = proposal.kind === "preview" ? acts.preview : acts.share;
        if (typeof act !== "function") { ran.push({ id: c.id, name: c.name, answer: "refuse" }); continue; }
        ran.push({ id: c.id, name: c.name, answer: "ok", result: await act(proposal.kind === "preview" ? proposal.port : proposal.name) });
        continue;
      }
      // The agent began it, so the peer word is asked as the agent: it answers ask, or refuses (a local holospace).
      const word = await net.ask("peer", peerFacts("agent"));
      if (word !== "ask") { ran.push({ id: c.id, name: c.name, answer: word === "open" ? "refuse" : word }); continue; }
      waiting.set(id, Object.freeze({ id, ...proposal, at: Date.now() }));
      ran.push({ id: c.id, name: c.name, answer: "ask", result: { proposal: id, waiting: "the person's yes" } });
    }
    return calls.map((c) => [...theirs, ...ran].find((r) => r.id === c.id));
  }

  const proposals = Object.freeze({
    list: () => [...waiting.values()],
    dismiss: (id) => waiting.delete(id),
    /** The person's yes (this call is it): the peer word asked as the person, then the act. */
    async accept(id) {
      const proposal = waiting.get(id) ?? refuse("net.proposal", `${id} is not a proposal waiting here`);
      await net.demand("peer", peerFacts("person"));
      waiting.delete(id);
      const act = proposal.kind === "preview" ? acts.preview : acts.share;
      if (typeof act !== "function") refuse("net.act", "this holospace cannot do that here");
      return act(proposal.kind === "preview" ? proposal.port : proposal.name);
    },
  });
  const listed = () => [...(tools.mcpList?.() ?? mcpToolList()), ...OFFERED];
  return Object.freeze({ ...tools, call, mcpList: listed, proposals });
}
