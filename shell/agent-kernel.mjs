// The agent kernel's words, as the agent surface asks them (docs/CURSOR-PARITY.md, section 7).
//
// Each word is one request line: the word, then its fields in order, each one of the values the kernel admits.
// This module only puts facts in the kernel's order and reads its one-word answer: it decides nothing. A fact the
// caller did not give, or gave as something the kernel does not know, is not guessed: the line goes to the kernel as
// it is and the kernel answers `invalid`, which every caller here treats as a refusal (fail closed).
//
// The field order is the wire format of HK-23 to HK-29, HK-34 to HK-39, HK-60 to HK-68, HK-71, HK-79, HK-92, HK-93, HK-94, HK-95, HK-96 and HK-97 (test/specs/<word>.json); the rules are only
// in the kernel.

export const FIELDS = Object.freeze({
  egress: ["host", "scheme", "cors", "relay", "pack"],
  secret: ["principal", "action", "host", "consent"],
  model: ["grant", "pack", "privacy", "provider", "weights", "budget"],
  context: ["place", "ignored", "kind", "grant", "origin", "fetch", "size"],
  tool: ["granted", "live", "signed", "bound", "scoped", "effect", "allowed", "offline", "tainted", "consent", "machine"],
  bridge: ["key", "signature", "nonce", "time", "session", "channel", "frame"],
  apply: ["principal", "action", "target", "base", "accept", "grant"],
  memo: ["inputs", "step", "source", "signed", "rederived"],
  toolchain: ["files", "integrity", "version", "approval", "chooser", "pins"],
  hunk: ["principal", "action", "state", "base"],
  ghost: ["version", "cursor", "cancelled", "pack", "model"],
  instruct: ["source", "kind", "matched", "mention"],
  exec: ["mode", "listed", "network", "inside", "tainted", "consent"],
  taint: ["state", "event", "principal"],
  index: ["place", "ignored", "kind", "grant", "target", "privacy"],
  claim: ["verdict", "tree", "toolchain", "scope"],
  remember: ["principal", "consent", "tainted"],
  weights: ["table", "pieces", "engine", "licence", "approval"],
  review: ["action", "target", "effect"],
  policy: ["signer", "signature", "change"],
  delegate: ["stage", "to", "grant", "expiry", "signature", "shape", "proof"],
  ingest: ["source", "ignored", "kind", "format", "parser", "size"],
  extract: ["extractor", "privacy", "budget", "consent"],
  ground: ["cites", "held", "found", "by", "origin"],
  cite: ["refs", "held", "quote", "base"],
  publish: ["host", "privacy", "sealed", "consent"],
  curate: ["principal", "consent", "action"],
  source: ["path", "principal", "mode"],
  door: ["reversible", "core", "principal", "consent", "checks", "alternative"],
  extend: ["kind", "origin", "pin", "trust", "reach", "proof", "consent"],
  improve: ["proposer", "checks", "heldout", "seen", "target", "standing", "consent"],
  roster: ["action", "principal", "target", "name", "reach", "consent"],
  hold: ["holder", "event", "principal"],
  account: ["act", "kind", "presence", "signature", "by", "grant", "expiry"],
  arrive: ["party", "proof", "revoked", "scope", "consent"],
  voice: ["principal", "action", "engine", "privacy", "consent"],
  turn: ["state", "event"],
  relay: ["step", "mark", "waiting", "text"],
  place: ["engine", "gpu", "canary"],
  hear: ["device", "opened"],
  speak: ["threads", "check"],
  end: ["quiet", "sounds"],
  manner: ["cue", "loaded"],
  pack: ["lacking", "store"],
});

/** What each word answers when the call may go ahead. Anything else is not "go ahead". */
export const GO = Object.freeze({ egress: ["direct", "relay"], secret: ["allow"], model: ["call"], context: ["admit", "untrusted"], tool: ["ok"], bridge: ["admit"], apply: ["apply"], memo: ["reuse"], toolchain: ["run"], hunk: ["accepted", "rejected", "pending"], ghost: ["show"], instruct: ["include"], exec: ["run"], taint: ["clean", "tainted"], index: ["index"], claim: ["verified"], remember: ["save"], weights: ["run"], review: ["admit"], policy: ["apply"], delegate: ["send", "run", "keep"], ingest: ["ingest"], extract: ["extract"], ground: ["admit", "mark"], cite: ["grounded"], publish: ["push"], curate: ["apply"], source: ["write"], extend: ["load"], improve: ["keep"], roster: ["allow"], hold: ["agent", "person"], budget: ["spend", "start", "finish"], door: ["go"], account: ["go"], arrive: ["pair"], voice: ["allow"], turn: ["idle", "listening", "hearing", "transcribing", "thinking", "speaking", "stay"], relay: ["send", "speak"], place: ["gpu", "try"], hear: ["large"], speak: ["stream", "try"], end: ["end"], manner: ["lively", "gentle"], pack: ["held", "ranges", "whole"] });

const WORD = /^[a-z]+$/;
const refuse = (code, message, extra = {}) => { throw Object.assign(new Error(message), { code, ...extra }); };

/** The request line for `word` from `facts` ({ field: value }). A missing or malformed fact makes a line the kernel refuses. */
export function lineOf(word, facts) {
  const fields = FIELDS[word] ?? refuse("agent.word", `${JSON.stringify(word)} is not a word of the agent kernel`);
  return fields.map((name) => {
    const value = facts?.[name];
    return typeof value === "string" && WORD.test(value) ? value : "?";
  }).join(" ");
}

/** Asks one word. Gives the kernel's answer word, "invalid" included. */
export async function ask(kernels, word, facts) {
  const kernel = kernels?.[word] ?? refuse("agent.kernel", `the agent kernel's ${word} word is not open`);
  return kernel.decide(lineOf(word, facts));
}

/** Asks many words at once (one turn's calls), answers in the same order: the kernel opens once and answers each. */
export const askAll = (kernels, asks) => Promise.all(asks.map(([word, facts]) => ask(kernels, word, facts)));

/**
 * Asks and demands a go-ahead: gives the answer when it is one of GO[word] (or one of `go`), and otherwise throws
 * `agent.<word>` with the kernel's answer as `answer` and the line asked as `line`.
 */
export async function demand(kernels, word, facts, go = GO[word]) {
  const answer = await ask(kernels, word, facts);
  if (!go.includes(answer)) refuse(`agent.${word}`, `the agent kernel's ${word} word answered ${answer} for ${word} ${lineOf(word, facts)}`, { answer, line: `${word} ${lineOf(word, facts)}` });
  return answer;
}
