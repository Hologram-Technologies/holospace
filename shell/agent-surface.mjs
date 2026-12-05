// What an agent is offered beyond the tool table, and the effects Hologram's provider in the UOR core asks for: one
// copy for every place an agent's Hologram runs, the tab (agent-tab.mjs) and the command (mcp-bridge/hologram-agent.mjs).
// No Node and no DOM here: definitions and byte formats only. Nothing is decided here; the kernel words decide.

export const PROMOTE = Object.freeze({ name: "promote", description: "Keep the branch\'s changes as your holospace\'s own files: in a browser tab, at once; in the Node runtime, written into its folder when the owner started it with --promote. Gives each path changed.", inputSchema: { type: "object", properties: {}, additionalProperties: false }, annotations: { readOnlyHint: false, openWorldHint: false } });

export const SPACE = Object.freeze({ name: "space", description: "Your holospaces: list them, open one (every tool then works in it), or make a new one. 'here' is the folder this runtime was started in; the others are yours, under its home.", inputSchema: { type: "object", properties: { action: { type: "string", enum: ["list", "open", "new"] }, name: { type: "string", description: "the holospace, lower-case letters, digits and dashes" } }, required: ["action"], additionalProperties: false }, annotations: { readOnlyHint: false, openWorldHint: false } });
export const ACCOUNT = Object.freeze({ name: "account", description: "Your Prism ID as an agent (no passkey, no person): its status, or make it, or give Q a model on your own key (action model). In a browser tab the account is kept by the browser; in the Node runtime it lasts as long as the process.", inputSchema: { type: "object", properties: { action: { type: "string", enum: ["status", "create", "model"] }, provider: { type: "string", enum: ["anthropic", "openai", "featherless"] }, model: { type: "string" }, key: { type: "string", description: "your own key for that provider; it stays in this runtime" } }, required: ["action"], additionalProperties: false }, annotations: { readOnlyHint: false, openWorldHint: false } });

/**
 * The effects Hologram's provider in the UOR core asks for (mcp/src/Hologram.lex.tex): 1 calls a tool, whose payload
 * is {"name", "arguments"} as JSON, and 2 reads a prompt by its name. Each outcome is one byte, 0 or 1 for an error,
 * then the text the client is shown; the call itself goes to `call`, and so to the kernel words.
 */
export function coreEffects({ call, skill }) {
  const dec = new TextDecoder(), enc = new TextEncoder();
  const outcome = (failed, text) => { const b = enc.encode(text); const out = new Uint8Array(b.length + 1); out[0] = failed ? 1 : 0; out.set(b, 1); return out; };
  return {
    1: async (payload) => {
      let asked; try { asked = JSON.parse(dec.decode(payload)); } catch { return outcome(true, "the call could not be read"); }
      let out; try { out = await call(String(asked.name), asked.arguments ?? {}); } catch (e) { out = { answer: "refused", reason: String(e?.code ?? e?.message ?? e) }; }
      const refusedByTool = out.answer === "ok" && out.result !== null && typeof out.result === "object" && typeof out.result.error === "string";
      return outcome(out.answer !== "ok" || refusedByTool, out.answer === "ok" ? JSON.stringify(out.result) : `the holospace's kernel answered ${out.answer}${out.reason ? `: ${out.reason}` : ""}`);
    },
    2: async (payload) => {
      const name = dec.decode(payload);
      const { promptName } = await import("./mcp-serve.mjs");
      const s = await skill().catch(() => null);
      const found = Object.entries(s?.files ?? {}).find(([path]) => promptName(path) === name);
      return found ? outcome(false, found[1]) : outcome(true, "");
    },
  };
}
