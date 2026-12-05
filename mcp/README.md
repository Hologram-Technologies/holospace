# Hologram's MCP provider for the UOR MCP core

Hologram is served over MCP 2026-07-28 by UOR-Foundation/mcp's protocol core, a pure function written in LexLean and
proved by Lean, with Hologram's provider written here in LexLean beside it (docs/AGENTS-MCP.md, sections 5 and 8c).

| Path | What it is |
| --- | --- |
| `src/Hologram.lex.tex` | the provider: the root `hologramRun`, `StepServe.serveStep` over Hologram's answers. A tool call is checked by the core (`Tools.answerCall`: the tool exists, the arguments meet its schema) and then asked of the host as effect 1; a prompt is effect 2; the task table is stored by effect 4 |
| `src/HologramCatalogue.lex.tex` | what the provider lists: rendered by `tools/mcp-core/render.mjs` from `shell/agent-tools.mjs`, the welcome and `prompts.json`; never edited by hand, and `shell/test/mcp-core.test.mjs` holds it to its sources |
| `prompts.json` | the pinned prism-code release's skill, as prompt names and descriptions |
| `shim/` | the byte ABI LexLean's exported Rust package is built to WebAssembly with |

## Build

The core is the one UOR-Foundation/mcp pins at `2f307e2`, checked with LexLean at `5dccf9e5` (its `.github/lexlean.rev`).

1. Copy the core at `2f307e2` with LF line endings (`git -c core.autocrlf=false clone`), and put `src/*.lex.tex` from
   here into its `src/`.
2. In its `lexlean.toml`, add the two modules to `entrypoints` (kept sorted), and raise `max_total_source_bytes` to
   536870912 and `child_timeout_ms` to 3600000: Hologram's root brings the core's whole program and the catalogue into
   one certificate, past the limits the core sets for its own roots.
3. `lexlean lock`, `lexlean check` (67 modules), then `lexlean production build --request <request.json>` naming the
   root `UorMcp.Hologram.hologramRun`, package `hologram_mcp`, target `rust-std`, with the lock's SHA-256 and the
   source and semantic identities `check` prints.
4. Copy the exported package beside `shim/`, and
   `RUSTFLAGS="-C link-arg=-zstack-size=8388608" cargo build --release --target wasm32-unknown-unknown` in `shim/`.
5. Put the module beside `shell/mcp-bridge/` and its BLAKE3 label in `shell/mcp-bridge/hologram-core.json`.

On Windows, build LexLean with Rust's GNU toolchain where the Microsoft C++ build tools are absent, and not from Git
Bash, whose `link` shadows `link.exe`.
