"""Writes the roster word's rule table (HK-96) into shell/test/specs/roster.json, after checking on every request that
each stated guarantee holds and each example answers as stated (agent_specs.write). What the person reads beside each
refusal is interface text, kept in Hologram's interface model (ui/app/src/AgentDesk.lex.tex). A dev aid: the kernel decides.
Usage: roster_spec.py <repo>"""
import json, sys
import agent_specs as A

ROSTER = dict(
 word="roster", hk="HK-96", title="Whether a named agent is made, renamed, pinned, deleted or given what it may hold",
 purpose="decide each change to the list of the person's named agents, and that what an agent may hold only narrows what Q holds",
 fields=[
  ("action", ["create", "rename", "pin", "delete", "grant"], "making an agent, renaming it, pinning or unpinning it, deleting it, or changing what it may hold"),
  ("principal", ["person", "agent"], "who asks: the person, or an agent (Q or a model acting for it)"),
  ("target", ["named", "primary", "none"], "the agent acted on: one the person named, Q itself, or none that exists"),
  ("name", ["same", "free", "taken", "malformed"], "the name asked for: unchanged, free, already an agent's, or not a name"),
  ("reach", ["within", "wider"], "whether what the agent would hold is within what Q holds, or wider"),
  ("consent", ["yes", "no"], "whether the person said yes to this change just now"),
 ],
 outcomes=["allow", "ask", "primary", "missing", "taken", "malformed", "wider", "owner"],
 rules=[
  ([("reach", "wider")], "wider", "an agent never holds more than Q does"),
  ([("action", "create"), ("name", "malformed")], "malformed", "an agent is made only with a name"),
  ([("action", "create"), ("name", "same")], "malformed", "a new agent needs a name of its own"),
  ([("action", "create"), ("name", "taken")], "taken", "two agents never share a name"),
  ([("action", "create"), ("principal", "agent"), ("consent", "no")], "ask", "an agent Q proposes is kept only on the person's yes"),
  ([("action", "create")], "allow", "the person makes an agent with a free name"),
  ([("target", "none")], "missing", "nothing is done to an agent that does not exist"),
  ([("action", "pin")], "allow", "pinning changes only the order of the list and is undone at once"),
  ([("target", "primary")], "primary", "Q is not renamed or deleted, and its grants are the person's settings"),
  ([("action", "delete"), ("principal", "agent")], "owner", "an agent never deletes an agent"),
  ([("action", "grant"), ("principal", "agent")], "owner", "an agent never changes what an agent may hold"),
  ([("action", "rename"), ("name", "malformed")], "malformed", "an agent is renamed only to a name"),
  ([("action", "rename"), ("name", "taken")], "taken", "two agents never share a name"),
  ([("action", "delete"), ("consent", "no")], "ask", "an agent is deleted only on the person's fresh yes"),
  ([("action", "grant"), ("consent", "no")], "ask", "what an agent may hold changes only on the person's fresh yes"),
  ([("principal", "agent"), ("consent", "no")], "ask", "a rename Q proposes waits for the person's yes"),
 ],
 otherwise="allow", owhy="the person's own change to an agent they named, within what Q holds, goes ahead",
 props=[
  ("never", [("reach", "wider")], "allow", "an agent is never given more than Q holds"),
  ("never", [("reach", "wider")], "ask", "a wider grant is refused outright, never offered to the person as a yes"),
  ("never", [("action", "delete"), ("target", "primary")], "allow", "Q is never deleted"),
  ("never", [("action", "rename"), ("target", "primary")], "allow", "Q is never renamed"),
  ("never", [("action", "grant"), ("target", "primary")], "allow", "Q's own grants are never changed through the roster"),
  ("never", [("action", "delete"), ("principal", "agent")], "allow", "an agent never deletes an agent"),
  ("never", [("action", "grant"), ("principal", "agent")], "allow", "an agent never changes what an agent may hold"),
  ("never", [("action", "delete"), ("consent", "no")], "allow", "no agent is deleted without the person's fresh yes"),
  ("never", [("action", "grant"), ("consent", "no")], "allow", "no grant changes without the person's fresh yes"),
  ("never", [("action", "create"), ("name", "taken")], "allow", "no second agent takes a name in use"),
  ("never", [("action", "rename"), ("name", "taken")], "allow", "no agent is renamed to a name in use"),
  ("never", [("action", "create"), ("name", "malformed")], "allow", "no agent is made without a name"),
  ("never", [("action", "rename"), ("name", "malformed")], "allow", "no agent is renamed to something that is not a name"),
  ("never", [("action", "rename"), ("target", "none")], "allow", "an agent that does not exist is never renamed"),
  ("never", [("action", "delete"), ("target", "none")], "allow", "an agent that does not exist is never deleted"),
  ("never", [("action", "grant"), ("target", "none")], "allow", "an agent that does not exist is never granted anything"),
  ("never", [("action", "pin"), ("target", "none")], "allow", "an agent that does not exist is never pinned"),
  ("never", [("action", "create"), ("principal", "agent"), ("consent", "no")], "allow", "an agent Q proposes is never kept without the person's yes"),
  ("always", [("action", "create"), ("principal", "person"), ("name", "free"), ("reach", "within")], "allow", "the person makes an agent with a free name at once"),
  ("always", [("action", "pin"), ("target", "named"), ("reach", "within")], "allow", "an agent the person named is pinned at once"),
 ],
 examples=[
  ("create person none free within no", "allow"), ("create agent none free within no", "ask"), ("create agent none free within yes", "allow"),
  ("create person none taken within yes", "taken"), ("create person none malformed within yes", "malformed"),
  ("create person none free wider yes", "wider"), ("rename person primary free within yes", "primary"),
  ("delete person primary same within yes", "primary"), ("delete agent named same within yes", "owner"),
  ("delete person named same within no", "ask"), ("delete person named same within yes", "allow"),
  ("rename person none free within yes", "missing"), ("grant agent named same within yes", "owner"),
  ("grant person named same wider yes", "wider"), ("pin agent named same within no", "allow"),
 ],
 statement="A named agent is made, renamed, pinned or deleted only as the roster allows: it never holds more than Q does, Q itself is never renamed or deleted, no two agents share a name, and only the person, with a fresh yes, deletes an agent or changes what it may hold",
)

# Each refusal the word gives, registered as a public failure (R5): the answer is the exact response.
FAILURES = [
 ("HK-961", "primary", "A rename, a deletion or a change of grants aimed at Q itself is refused"),
 ("HK-962", "missing", "A change to an agent that does not exist is refused"),
 ("HK-963", "taken", "A name another agent already has is refused"),
 ("HK-964", "malformed", "A name that is not a name is refused"),
 ("HK-965", "wider", "An agent asked to hold more than Q holds is refused"),
 ("HK-966", "owner", "An agent's own attempt to delete an agent or change what one may hold is refused"),
]

if __name__ == "__main__":
    repo = sys.argv[1]
    A.write(repo, ROSTER)
    path = f"{repo}/shell/test/specs/roster.json"
    s = json.load(open(path, encoding="utf-8"))
    s["failures"] = [{"id": i, "answer": a, "statement": t} for i, a, t in FAILURES]
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        json.dump(s, f, ensure_ascii=False, separators=(",", ":"))
