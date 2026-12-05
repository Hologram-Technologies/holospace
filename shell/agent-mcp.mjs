// The tab's end of the MCP bridge (docs/CURSOR-PARITY.md 1.10, 6.5; HK-28, HK-27).
//
// An external agent (Claude Code, any MCP client) speaks MCP over stdio to holospace-mcp-bridge, a small program the
// person runs on their own machine (mcp-bridge/). The tab connects out to it over a WebSocket on loopback (a browser
// cannot listen), so nothing of Holospace's own is a server. Pairing is the person's: the bridge sends its public key,
// the shell shows its full fingerprint, and only the person's yes (`approve`) makes a pairing, with the effect class it
// allows. Every call after is a frame signed by the paired key, with a fresh nonce and a time within the window; the
// bridge word decides whether it is admitted, then the tool word whether the tool runs. Every answer is signed by the
// tab's key, which the bridge pins. Anything the kernel cannot be asked about is refused (fail closed).
import { ask } from "./agent-kernel.mjs";
import { NONCE, WINDOW_MS, b64, fingerprint, importPublic, nonce, rawPublic, sign, unb64, verify } from "./mcp-frame.mjs";
import { mcpToolList } from "./agent-tools.mjs";
import { labelOf } from "./store.mjs";

const dec = new TextDecoder();

/**
 * `tools` is agentTools(...). `keys` the tab's P-256 pair. `pairings` a storage { get(fp), set(fp, v) }. `approve(fp)`
 * asks the person, in the shell's own UI, and gives null (no) or { allowed: "read" | "write" | "network", scope }.
 * `skill()` gives the Prism skill of the pinned release, path -> bytes (the toolchain's template().skill(), which
 * holds SKILL.md to the release's pin), or null: an outside agent is handed it on asking, so it needs no file of its
 * own to learn how a Prism app is written. The skill is only read out; it is never an instruction to this tab.
 * `arrive` (agent-account.mjs `arrival`) decides a key that shows an account; without it every key is the person's to pair.
 * Gives { attach(socket) } for a socket-like { send(text), addEventListener("message") , close() }.
 */
export function mcpTab({ kernels, tools, keys, pairings, approve, now = () => Date.now(), channel = "loopback", skill = null, arrive = null }) {
  // A pairing made for an account ends when its delegation does; after that the bridge word hears a revoked session.
  const ended = (record) => Number.isFinite(record?.expires) && now() > record.expires;
  const seen = new Map(); // nonce -> time, kept for the window
  const prune = () => { const t = now(); for (const [n, at] of seen) if (t - at > 2 * WINDOW_MS) seen.delete(n); };

  function attach(socket) {
    let paired = null; // { fp, key, allowed, scope, live }
    const reply = async (kind, body) => socket.send(JSON.stringify({ t: kind, body, sig: await sign(keys.privateKey, kind, body) }));

    socket.addEventListener("message", async (event) => {
      let msg; try { msg = JSON.parse(typeof event.data === "string" ? event.data : ""); } catch { return; }
      try {
        if (msg.t === "key") {
          const raw = unb64(String(msg.key ?? "")); if (raw.length !== 65) return socket.close();
          const fp = await fingerprint(raw);
          let record = await pairings.get(fp);
          // A pairing that ended with its delegation is no pairing: the key may arrive again with a new one. One the
          // person revoked stays revoked.
          if (record?.live && ended(record) && msg.account) record = null;
          if (!record) {
            // A key that shows an account is put to the arrive word (HK-95, agent-account.mjs `arrival`): the
            // runtime's own id and a delegate inside its delegation are paired with no press, another id's agent
            // only after the person's yes, and anything else is refused without the person being asked. A key that
            // shows no account is the person's to pair, as before.
            let yes = null;
            if (msg.account && arrive) {
              const asked = ["read", "write", "network"].includes(msg.allowed) ? msg.allowed : "read";
              const first = await arrive(fp, msg.account, asked);
              if (first.answer === "pair") yes = first.grant;
              else if (first.answer === "ask") {
                // The person's yes names the class, as for any key; it is never wider than what the word paired.
                const said = await approve(fp);
                const second = said ? await first.again("fresh") : null;
                if (second?.answer === "pair") yes = { ...second.grant, allowed: said.allowed, scope: said.scope ?? second.grant.scope };
              }
            } else yes = await approve(fp);
            if (!yes) { await reply("refused", { reason: "not paired" }); return socket.close(); }
            record = { fp, key: b64(raw), allowed: yes.allowed, scope: yes.scope ?? "all", live: true, ...(yes.expires ? { expires: yes.expires } : {}), ...(yes.prism ? { account: { prism: yes.prism, device: yes.device } } : {}) };
            await pairings.set(fp, record);
          }
          if (!record.live || ended(record)) { await reply("refused", { reason: "revoked" }); return socket.close(); }
          paired = { ...record, publicKey: await importPublic(raw) };
          await reply("hello", { tab: b64(await rawPublic(keys.publicKey)), bridge: fp, nonce: nonce(), at: now() });
          return;
        }
        if (msg.t !== "call" && msg.t !== "list" && msg.t !== "skill") return;
        const body = msg.body ?? {};
        prune();
        const shape = (body.id !== undefined && (typeof body.id === "string" || Number.isSafeInteger(body.id)) && Number.isFinite(body.at)
          && (msg.t !== "call" || (typeof body.tool === "string" && body.args !== null && typeof body.args === "object" && !Array.isArray(body.args))));
        const signatureOk = paired !== null && typeof msg.sig === "string" && await verify(paired.publicKey, msg.t, body, msg.sig);
        const fresh = typeof body.nonce === "string" && NONCE.test(body.nonce) ? (seen.has(body.nonce) ? "seen" : "fresh") : "malformed";
        const current = paired === null ? null : await pairings.get(paired.fp);
        const admitted = await ask(kernels, "bridge", {
          key: paired ? "paired" : "unknown", signature: signatureOk ? "valid" : "invalid", nonce: fresh,
          time: Number.isFinite(body.at) && Math.abs(now() - body.at) <= WINDOW_MS ? "within" : "stale",
          session: current?.live && !ended(current) ? "live" : "revoked", channel, frame: shape ? "admitted" : "refused",
        });
        if (admitted !== "admit") { await reply("result", { id: body.id ?? null, answer: "refused", reason: `bridge ${admitted}` }); return; }
        seen.set(body.nonce, now());
        if (msg.t === "list") { await reply("tools", { id: body.id, tools: tools.mcpList?.() ?? mcpToolList() }); return; }
        if (msg.t === "skill") {
          // Asked like any call: only a paired, admitted frame is answered. The text files of the skill, and the
          // label of its SKILL.md, so the agent can say which skill it was given.
          const files = skill ? await skill() : null;
          const main = files?.get("SKILL.md") ?? null;
          await reply("skill", { id: body.id, skill: main ? { name: "prism", label: labelOf(main), files: Object.fromEntries([...files].filter(([path]) => path.endsWith(".md")).map(([path, bytes]) => [path, dec.decode(bytes)])) } : null });
          return;
        }
        const [out] = await tools.call([{ id: String(body.id), name: body.tool, input: body.args }], {
          granted: true, live: current.live, signed: true, bound: true,
          scope: current.scope === "all" ? "all" : new Set(current.scope), allowed: current.allowed, consent: new Set(),
        });
        await reply("result", { id: body.id, answer: out.answer, result: out.result ?? null, label: out.label ?? null });
      } catch (error) {
        await reply("result", { id: msg?.body?.id ?? null, answer: "refused", reason: String(error?.code ?? "error") }).catch(() => {});
      }
    });
    return { close: () => socket.close() };
  }

  /** Ends a pairing: the next call from that key is refused (the bridge word answers refuse for a revoked session). */
  async function revoke(fp) { const r = await pairings.get(fp); if (r) await pairings.set(fp, { ...r, live: false }); }

  return Object.freeze({ attach, revoke });
}
