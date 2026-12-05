// The words of Q's desk (docs/Q-BOT-PHASE1.md), read from Hologram's model, ui/app/src/AgentDesk.lex.tex: the agents
// list, take-over and hand-back, the Library, one plain line per step, and what the person reads beside each refusal
// of the roster, hold and budget words. Each word is a record: its key, its text ({name} and {what} are filled in by
// the page), and whether it is a refusal's. The module is read in its one form and nothing else, as the helpers'
// roles are (helper-roles.mjs); Lean's kernel proves there how many refusals have words.

const refuse = (code, message) => { throw Object.assign(new Error(message), { code }); };
const STRING = String.raw`"(?:[^"\\]|\\.)*"`;
const RECORD = new RegExp(String.raw`\(record DeskWord \{key := (${STRING}), text := (${STRING}), refusal := ([01])\}\)`, "g");
const unliteral = (s) => s.slice(1, -1).replace(/\\(["\\])/g, "$1");

/** True when `text` is the desk's module (by its definition). */
export const isDesk = (text) => /\n  name: words,\n  parameters: \[\],\n  result: \(List DeskWord\),\n/.test(String(text ?? "").replace(/\r\n/g, "\n"));

/** The words: [{ key, text, refusal }]. */
export function readDesk(text) {
  const src = String(text ?? "").replace(/\r\n/g, "\n");
  const body = /\n  name: words,\n  parameters: \[\],\n  result: \(List DeskWord\),\n  body: ([^\n]*)\n/.exec(src)?.[1] ?? refuse("desk.form", "no words in the module");
  const found = [...body.matchAll(RECORD)];
  if (found.reduceRight((rest, m) => `(cons ${m[0]} ${rest})`, "(nil DeskWord)") !== body) refuse("desk.form", "the words are not in the writer's form");
  const words = found.map((m) => ({ key: unliteral(m[1]), text: unliteral(m[2]), refusal: m[3] === "1" }));
  if (new Set(words.map((w) => w.key)).size !== words.length) refuse("desk.form", "two words share a key");
  return words;
}

/** A word with its {name} and {what} filled in. A key the model does not hold is said as the key, never guessed. */
export const sayWith = (desk, key, fill = {}) => String(desk[key] ?? key).replace(/\{(name|what)\}/g, (_, k) => String(fill[k] ?? ""));
