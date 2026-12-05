# holospace-mcp-bridge

Lets an MCP client on your machine (Claude Code, or any agent that speaks MCP over stdio) use your holospace's tools.
It is a program you run yourself, not a server of Holospace's: MCP over stdio on one side, and a WebSocket on
loopback (127.0.0.1) only, which your holospace tab connects to. Pages from any origin you did not name are refused.

```
node shell/mcp-bridge/bridge.mjs --port 7358 --origin https://gethologram.ai
```

With no `--origin` it admits https://gethologram.ai and https://hologram-technologies.github.io, the published
site's two addresses.

With Claude Code: `claude mcp add holospace -- node /path/to/shell/mcp-bridge/bridge.mjs`.

It prints its key's full fingerprint. Your holospace shows the same fingerprint when it asks whether to pair, with the
effect class you allow (read, write the workspace, or reach the network). Every call is signed by the bridge's key,
with a fresh nonce and a time within 60 seconds; the holospace's agent kernel decides each one (the bridge word, then
the tool word: Foundry's grant, effect classes 0 to 3) and signs its answer, which the bridge checks against the tab
key it pinned. Writes land on the agent's branch, never the live tree; the person promotes them.

The key is kept in `~/.holospace/mcp-bridge-key.json` (mode 0600). Delete it to make a new one; the holospace will ask
you to pair again.

## holospace-agent (the headless agent)

`node mcp-bridge/agent-cli.mjs "<goal>" [--mode agent|plan|ask] [--port 7358] [--origin <holospace page origin>] [--key <file>] [--json]`
starts this bridge, waits for the person's holospace tab to connect and pair, and calls the tab's `agent.run` tool
(`agent-headless.mjs`). The agent runs in the tab on its own branch, decided there as in the tab; the CLI prints the
answer, the branch's checkpoint, the tree and the transcript, each by its BLAKE3 label. It never writes the live tree.

## hologram-agent (Hologram for an agent, with no tab)

`node mcp-bridge/hologram-agent.mjs [--dir <folder>] [--home <folder>] [--allow read|write|network] [--promote] [--http <port>] [--origin <origin>]`
runs Hologram itself in this process, over a folder, and serves it over MCP: on stdio, and with `--http` at
`http://127.0.0.1:<port>/mcp` (Streamable HTTP, loopback only, a foreign Host or Origin refused 403). It is the
runtime an agent hosts itself (docs/AGENTS-MCP.md, decision A2): the kernels, the store on disk (`--home`, default
`~/.hologram`), the agent's branch, and the pinned prism-code with Lean's kernel, fetched once from npm by label.

With Claude Code: `claude mcp add hologram -- node /path/to/shell/mcp-bridge/hologram-agent.mjs --dir /path/to/folder`.

The tools are Q's, under Q's rules: LexLean modules only, in a Prism project, on a branch. The folder is written only by
`promote`, offered when the owner starts the command with `--promote`. Read the resource `hologram://welcome` first.

Since 8e of docs/AGENTS-MCP.md the default is the browser: `node mcp-bridge/hologram-agent.mjs [--site <url>] [--engine chromium|firefox|webkit] [--http <port>]`
opens `<site>/agent.html` (default https://gethologram.ai) in a headless browser whose profile is kept under
`~/.hologram/browser`, and carries MCP between stdio (and loopback HTTP) and the tab's `hologram.mcp`. The agent's Hologram,
its account included, is the tab's. `--node` runs the Node runtime above instead. Playwright drives the browser.
