"""Assembles the agent kernel (agent/) from its words' rule tables: renders each word with kgen.py, writes the router
HolospaceAgent.lex.tex (route, dispatch, the application record with each word's covering acceptance vectors), the
modules in app/lexlean.toml, one row per word in model/ids.toml and its scenario in features/suites/holospace.feature.
Idempotent: run it again after a spec changes, then `npx prism-code@<the pinned version> build` in agent/. A dev aid trusted only
for reproducing, byte for byte, what Lean's kernel then proves (check.py --kernel agent).
Usage: agent_kernel.py <repo>"""
import json, pathlib, re, sys
from kgen import K, hexb
from cover_word import covering

WORDS = ["egress", "secret", "model", "context", "tool", "bridge", "apply", "memo", "toolchain", "hunk", "ghost", "instruct", "exec", "taint", "index", "claim", "remember", "weights", "review", "policy", "delegate", "ingest", "extract", "ground", "cite", "publish", "curate", "source", "door", "extend", "improve", "roster", "hold", "budget", "account", "arrive", "pack"]
# Words written by hand, because their guarantee is about a sequence of acts and not one request (an invariant: one
# theorem for the initial state and one per action). Their modules in agent/app/src are the source and are never
# rendered; shell/test/specs/<word>.json (holospace/kernel-machine/1) lists their theorems and examples.
HAND = ["hold", "budget"]
PREFIX = "PrismHolospaceAgentKernel"
# The gap table's rows (docs/CURSOR-PARITY.md section 5) at the level each has: open, measured and reported, never
# asserted. Each names the tests that measure it (shell/test/) and, where there is one, the number, with its engine.
# What a word of this kernel proves is its own build row; a row here says only what was run and seen.
OPEN = [
 ("CP-C1", "Tab next-edit completion: through a granted provider, and in the tab on a pinned local model (Qwen2.5-Coder-0.5B Q4_0, wllama 4.0.0) after a GPU canary; an 8-token completion measured at p50 75 ms on Chrome WebGPU, 95 ms on Chromium with four isolated threads, 391 ms on WebKit, about 1 s on Firefox CPU, against a 150 ms budget; AMD RDNA 3, Windows 11", "agent-local.browser.test.mjs, agent-phase2.browser.test.mjs, ide-extension.test.mjs"),
 ("CP-C2", "Inline edit: lines replaced on the agent's branch, shown as hunks the person keeps or drops", "agent-session.test.mjs, agent-review.test.mjs, ide-panel.browser.test.mjs"),
 ("CP-C3", "Chat and Ask mode over a context pack the context word admitted", "agent-session.test.mjs, agent-session.browser.test.mjs"),
 ("CP-C4", "Agent, Plan, Debug and Review modes and parallel subagents, each on a branch of its own", "agent-session.test.mjs, agent-parallel.test.mjs, agent-tictactoe.test.mjs"),
 ("CP-C5", "The agent's terminal: run modes ask, allowlist, auto and everything, inside the workspace only", "agent-exec.test.mjs"),
 ("CP-C6", "Multi-file changes on a branch with a stale-base conflict, reviewed hunk by hunk, promoted only on the person's yes", "agent-review.test.mjs, agent-session.test.mjs"),
 ("CP-C7", "Checkpoints tagged per step and restored by their label", "agent-session.test.mjs"),
 ("CP-C8", "Background agents on the person's devices and granted peers: a signed capsule run elsewhere, its result kept only as a signed branch; a session suspended on one device and resumed on another with the same next request", "agent-capsule.test.mjs, agent-move.test.mjs"),
 ("CP-C9", "Review: a read-only agent finds a planted bug, keeps it as a comment named by its label and offers the fix as a branch of its own", "agent-reviewer.test.mjs"),
 ("CP-C10", "Indexing and search: lexical and semantic in the tab; a 1,000-file, 10 MB repository indexed by meaning in 52.2 s on Chrome WebGPU against a 60 s budget; a second device searches a known tree with no chunk embedded", "agent-index.test.mjs, agent-semantic.browser.test.mjs, agent-sync.test.mjs"),
 ("CP-C11", "Ignore files: an ignored file never enters a pack or the index", "agent-index.test.mjs, agent-session.test.mjs"),
 ("CP-C12", "At-mentions: files with lines, folders, code symbols, terminal, problems, git, web pages, docs and web search", "agent-mentions.test.mjs, agent-web.test.mjs, agent-search.test.mjs"),
 ("CP-C13", "Rules and skills: .cursor/rules, AGENTS.md, CLAUDE.md and the Prism skill, never from fetched content", "agent-rules.test.mjs"),
 ("CP-C14", "Memories saved only on the person's word", "agent-memories.test.mjs"),
 ("CP-C15", "MCP client over Streamable HTTP, with stdio servers through the local bridge", "agent-mcp-client.test.mjs, agent-mcp-process.test.mjs"),
 ("CP-C16", "External agents drive the holospace over a signed MCP bridge, and a headless CLI", "agent-mcp.test.mjs, agent-mcp.browser.test.mjs, agent-cli.test.mjs"),
 ("CP-C17", "Model choice with the person's own key, sealed in a worker and attached only to its provider's host", "agent-vault.browser.test.mjs, agent-grants.test.mjs, agent-model.test.mjs"),
 ("CP-C18", "Own models: not matched by design; providers' models and pinned open models instead", "agent-local.browser.test.mjs"),
 ("CP-C19", "CLI and headless runs", "agent-cli.test.mjs"),
 ("CP-C20", "Privacy: no backend between the tab and the provider; a local-only pack never leaves the tab", "agent-model.test.mjs, agent-web.test.mjs"),
 ("CP-C21", "Team policy: signed by an accepted team id, only narrowing each member's settings; no SSO or SCIM by design", "agent-policy.test.mjs"),
 ("CP-C22", "Hooks: every agent decision is a word of this kernel; person-written hooks are team policy", "agent-policy.test.mjs, kernels.test.mjs"),
 ("CP-C23", "Extensions: an extension or the IDE asking for a secret is refused; Open VSX itself is Prism IDE's to load", "ide-bridge.test.mjs"),
 ("CP-C24", "A browser tool for the agent: View errors forwarded; no tool drives a View yet", "browser.test.mjs"),
 ("CP-C25", "Parallel agents and best-of-n on branches, judged by the pinned toolchain", "agent-parallel.test.mjs, agent-speculate.test.mjs"),
 ("CP-C26", "Compliance certificates: not applicable to a serverless library; the evidence is proofs and tests", "kernels.test.mjs"),
 ("CP-C27", "Voice: out of scope", "none"),
 ("CP-P11", "A Prism app shared by its link alone is re-proved in a fresh browser and audited clean; one with its proof record altered is blocked; Chromium, Firefox, WebKit; published from the page to IPFS and GitHub", "share-reprove.browser.test.mjs, prism-ipfs.test.mjs, prism-github.test.mjs"),
]
INVALID = "0x696e76616c6964"

class Hand:
    """A hand-written word, as the router, the ledgers and the scenarios need it."""
    def __init__(self, spec):
        self.s = spec; self.p = spec["word"]; self.mod = spec["module"]
        self.statement = spec["statement"]; self.hk = spec["title"].split("(")[-1].rstrip(")")
    def theorems(self): return [f"{self.mod}Proofs.{t}" for t in self.s["theorems"]]
    def vectors(self):
        vec = [(self.p + (" " + v["request"] if v["request"] else ""), v["response"]) for v in self.s["vectors"]]
        assert max(len(q) for q, _ in vec) <= 112 and max(len(a.encode()) for _, a in vec) <= 64
        return vec

def theorems_of(k):
    if isinstance(k, Hand): return k.theorems()
    return [f"{k.mod}Proofs.{k.p}Inv{i:03d}Holds" for i in range(1, len(k.s["properties"]) + 1)]

def vectors_of(k):
    vec = k.vectors() if isinstance(k, Hand) else covering(k)
    # R5: every registered refusal answers at least one vector with exactly its text.
    for f in k.s.get("failures", []):
        assert any(a == f["answer"] for _, a in vec), f"{k.p}: no vector is answered {f['answer']!r}"
    return vec

def router(ks):
    route = INVALID
    for k in reversed(ks):
        route = f"(if (prim equal word {hexb(k.p)} : Bool) then ({k.mod}::{k.p}Dispatch rest) else {route})"
    first = ks[0]
    vec = []
    for k in ks: vec += vectors_of(k)
    assert len(vec) < 1024, f"{len(vec)} vectors nest deeper than LexLean reads"
    items = "".join(f"(cons (record Foundation.View.Text.V1.Model::AcceptanceVector {{request := 0x{q.encode().hex()}, response := {hexb(a)}}}) " for q, a in vec)
    vectors = items + "(nil Foundation.View.Text.V1.Model::AcceptanceVector)" + ")" * len(vec)
    imports = "".join(f"\\importmodule{{{k.mod}}}\n" for k in ks)
    words = ", ".join(k.p for k in ks)
    desc = ("decide what the agent surface of a holospace may do: where a request may go, who may use a secret, whether a model is "
            "called, what enters a context pack, whether a tool call runs (Foundry's grant), whether an external agent's call is "
            "admitted, how an edit lands, whether a kept result is reused, and which toolchain runs, one request and one answer each. "
            "The other kernels decide the rest.")
    L = "(Foundation.Bytes::byteLength value)"
    return (
        "\\begin{lexlean}{HolospaceAgent}\n\\useglossary{lexlean.std.bool@1.2.0}\n\\useglossary{lexlean.std.nat@1.2.0}\n"
        "\\useglossary{prism.arch@1.0.0}\n\\importmodule{Foundation.Bytes}\n\\importmodule{Foundation.View.Text.V1.Model}\n"
        f"{imports}\\title{{Text application model}}\n\\begin{{semanticmodule}}\n"
        f"definition{{\n  name: route,\n  parameters: [word : Bytes, rest : Bytes],\n  result: Bytes,\n  body: {route},\n  axioms: [Quot.sound, propext]\n}}\n\n"
        f"definition{{\n  name: dispatch,\n  parameters: [value : Bytes],\n  result: Bytes,\n  body: (if (112 <? {L}) then {INVALID} else "
        f"(let e : Nat := ({first.mod}::{first.p}FieldEnd value 0 {L}); (if (e <? {L}) then (route ({first.mod}::{first.p}SliceOf value 0 e) "
        f"({first.mod}::{first.p}SliceOf value (e + 1) (prim subtract (prim subtract {L} e : Nat) 1 : Nat))) else {INVALID}))),\n"
        "  axioms: [Quot.sound, propext]\n}\n\n"
        "definition{\n  name: application,\n  parameters: [],\n  result: Foundation.View.Text.V1.Model::TextApplication,\n"
        "  body: (record Foundation.View.Text.V1.Model::TextApplication {profile := \"prismpm/text-application/1\", "
        "name := \"Holospace agent kernel\", cargoName := \"prism-holospace-agent-kernel\", cargoVersion := \"0.1.0\", "
        f"cargoDescription := \"{desc}\", cargoRepository := \"https://github.com/Hologram-Technologies/holospace\", "
        "cargoHomepage := \"https://github.com/Hologram-Technologies/holospace\", "
        f"libraryRoots := (cons \"{PREFIX}.HolospaceAgent.dispatch\" (nil String)), acceptanceVectors := {vectors}, "
        f"entryRoot := \"{PREFIX}.HolospaceAgent.dispatch\", coreContract := \"hologram:guest/core-wasm@1\", "
        "requestMaximum := (112 : UInt32), responseMaximum := (64 : UInt32), guestAllocationMaximum := (512 : UInt32), "
        "capabilitiesEmpty := true, fatArchive := true, primaryLayer := (0 : UInt8), viewLayer := (1 : UInt8), "
        "view := (record Foundation.View.Text.V1.Model::TextView {title := \"Holospace agent kernel\", heading := \"Holospace agent kernel\", "
        "inputLabel := \"Request: kernel word, then its fields\", submitLabel := \"Decide\", outputLabel := \"Answer\", "
        "inputError := \"Invalid request\", responseError := \"Invalid response\"})})\n}\n"
        "\\end{semanticmodule}\n\\end{lexlean}\n"), words

def main(repo):
    repo = pathlib.Path(repo)
    agent = repo / "agent"
    src = agent / "app" / "src"
    ks = []
    for w in WORDS:
        spec = json.loads((repo / "shell" / "test" / "specs" / f"{w}.json").read_text(encoding="utf-8"))
        if w in HAND:
            assert spec["schema"] == "holospace/kernel-machine/1" and (src / f"{spec['module']}.lex.tex").exists(), w
            ks.append(Hand(spec)); continue
        k = K(spec); k.statement = spec["statement"]; k.hk = spec["title"].split("(")[-1].rstrip(")")
        (src / f"{k.mod}.lex.tex").write_bytes(k.model().encode("utf-8"))
        (src / f"{k.mod}Proofs.lex.tex").write_bytes(k.proofs().encode("utf-8"))
        ks.append(k)
    text, words = router(ks)
    (src / "HolospaceAgent.lex.tex").write_bytes(text.encode("utf-8"))
    old = src / "App.lex.tex"
    if old.exists(): old.unlink()

    p = agent / "app" / "lexlean.toml"
    s = p.read_text(encoding="utf-8")
    entries = sorted([f'"src/{k.mod}.lex.tex"' for k in ks] + [f'"src/{k.mod}Proofs.lex.tex"' for k in ks] + ['"src/HolospaceAgent.lex.tex"'])
    s = re.sub(r"entrypoints = \[.*?\]", "entrypoints = [" + ", ".join(entries) + "]", s)
    s = re.sub(r'^name = ".*"$', 'name = "prism-holospace-agent-kernel"', s, flags=re.M)
    s = re.sub(r'^module_prefix = ".*"$', f'module_prefix = "{PREFIX}"', s, flags=re.M)
    p.write_bytes(s.encode("utf-8"))
    p = agent / "app" / "prismpm.toml"
    p.write_bytes(re.sub(r'^project = ".*"$', f'project = "{PREFIX}"', p.read_text(encoding="utf-8"), flags=re.M).encode("utf-8"))
    p = agent / "prism.toml"
    s = p.read_text(encoding="utf-8")
    s = re.sub(r'^name = ".*"$', 'name = "holospace-agent-kernel"', s, count=1, flags=re.M)
    s = re.sub(r'^description = ".*"$', 'description = "The Holospace agent kernel: the decisions about what the agent surface may do (network, secrets, models, context, tools, external agents, edits, reuse, toolchain), loaded when first asked."', s, count=1, flags=re.M)
    p.write_bytes(s.encode("utf-8"))

    p = agent / "model" / "ids.toml"
    s = p.read_text(encoding="utf-8")
    s = s[: s.index("[[id]]")] if "[[id]]" in s else s.rstrip("\n") + "\n\n"
    rows = []
    for k in ks:
        names = ", ".join(f'"{t}"' for t in theorems_of(k))
        rows.append(f'[[id]]\nid = "{k.hk}"\nlevel = "build"\nsuite = "holospace"\nstatement = "{k.statement}"\ntheorems = [{names}]\n')
        for f in k.s.get("failures", []):
            rows.append(f'[[id]]\nid = "{f["id"]}"\nlevel = "build"\nsuite = "holospace"\nstatement = "{f["statement"]}"\ntheorems = [{names}]\nfailure = "{f["answer"]}"\nnegative = "{k.hk}"\n')
    for oid, statement, tests in OPEN:
        rows.append(f'[[id]]\nid = "{oid}"\nlevel = "open"\nsuite = "holospace"\nstatement = "{statement}"\n')
    p.write_bytes((s + "\n".join(rows)).encode("utf-8"))

    feat = ("Feature: holospace\n\n"
            "  The Prism application in app/ of this folder: the Holospace agent kernel, loaded only when a holospace first\n"
            "  asks one of its words. One request is a kernel word followed by that kernel's fields, and one LexLean module decides\n"
            "  each word. Each claim is every theorem of one module, named in model/ids.toml. The Holospace kernel, the work\n"
            "  kernel and the runtime kernel decide the rest; this kernel answers their words invalid.\n")
    for k in ks:
        n = len(theorems_of(k))
        feat += (f"\n  @{k.hk} @build\n  Scenario: {k.statement}\n    Given the model in app/src/{k.mod}Proofs.lex.tex\n"
                 f"    When prism-code check proves its {n} theorems with Lean's kernel\n"
                 "    Then model/ids.toml names each of them for this claim, and none is unproved\n"
                 f"    And requests that begin with {k.p} are answered by the agent kernel, by {k.mod}\n")
        for f in k.s.get("failures", []):
            when = f.get("when", f"a {k.p} request meets the rule that answers {f['answer']}")
            feat += (f"\n  @{f['id']} @build @rejects\n  Scenario: {f['statement']}\n    Given the model in app/src/{k.mod}.lex.tex\n"
                     f"    When {when}\n"
                     f"    Then the answer is exactly: {f['answer']}\n"
                     "    And prism-code build replays an acceptance vector answered with that text\n")
    for oid, statement, tests in OPEN:
        feat += (f"\n  @{oid} @open\n  Scenario: {statement}\n    Given the Holospace shell's tests {tests}\n"
                 "    When they are run in the engines they name\n"
                 "    Then what they measure is reported in docs/CURSOR-PARITY.md, and nothing more is asserted\n")
    (agent / "features" / "suites" / "holospace.feature").write_bytes(feat.encode("utf-8"))
    print("agent kernel:", words)

if __name__ == "__main__":
    main(sys.argv[1])
