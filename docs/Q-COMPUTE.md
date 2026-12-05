# Q on compute: fast, lean, secure, in the tab

How Q, Hologram's own agent, gets faster and stays verified by addressing computation by κ (BLAKE3). This page holds
the study, what was built, what was measured, and the decisions left to the owner.

Builds on PR #83 (`claude/agents-inside-57beed`): its Featherless provider, model picker and LexLean surfaces.

## 1. The answer

- **Keep wllama for the local model.** hologram-compute (read at `2a251bc`) has fast decode kernels but no way to go
  from a GGUF file to tokens. No model graph, tokenizer, sampler or generate loop, no Q4/Q8 GGUF formats, and its
  WebGPU backend is seven f32 kernels for native hosts. Swapping engines would take weeks and promises no speedup.
- **What was built.** Q's stable prompt prefix is now named by κ and reused in two places:
  - by the provider's prefix cache;
  - by the engine in the tab, as a KV state kept by κ and restored after a reload.
- **Security.** A KV state is restored only when two things hold:
  - the memo word (HK-37) answers reuse;
  - the store re-hashes the bytes to their label.
  A forged state is refused and the prefix is read again.
- **No new kernel word was needed.** Every action in this slice is already decided by a proven word:
  - the memo word decides each reuse;
  - the model word decides each call;
  - the weights word decides whether a model may run.

## 2. Study of hologram-compute (all read at commit 2a251bc45306cab36d38388c4e910e96a5101c8b, nothing built or run)

None of hologram-compute's install scripts were run. The repository was cloned and read only.

| Claim | Evidence | Kind |
| --- | --- | --- |
| Decode kernels exist: a quantized GEMV that keeps the weights quantized, and two fused split-KV decode-attention kernels with GQA | `crates/hologram-compute/src/kernel_call.rs:155-210`, `:603-716` | read |
| KV cache is a ring-buffer row write at a runtime position | `kernel_call.rs:718-760` | read |
| RMSNorm, RoPE (float only), SwiGLU exist as kernels | `kernel_call.rs:1146-1275`, `src/cpu/float_kernels.rs:3135` | read |
| Quantization tiers are only i8, u8, i4 and e8cb (a 1-bit codebook); there is no Q4_0, Q4_K or Q8_0 | `src/quant_tier.rs:146-178` | read |
| No model architecture, tokenizer, sampler or generate loop: the repo assigns them to a separate `hologram-ai`, whose dependency is commented out | `specs/docs/hologram-ai-handoff.md:220-239`, `crates/hologram-ffi/Cargo.toml:39-45` | read |
| The wasm worker pool needs simd128, atomics and shared memory (COOP/COEP from the host) and runs off the main thread; only the GEMV and the two decode-attention kernels are parallel | `src/cpu/wasm_pool.rs:9-37`, `:75-97` | read |
| WebGPU: 72 lines, seven f32 kernels (add, sub, mul, relu, sigmoid, tanh, naive matmul); every LLM op falls back to the CPU; init blocks with `pollster::block_on`, and the README calls it host-only | `src/wgpu_backend/shaders.wgsl:18-72`, `src/wgpu_backend/mod.rs:35`, `:275-289` | read |
| int8 decode GEMV, wasm SIMD128, one thread, under wasmtime: 1×896×4864 in 263 µs (16.6 GB/s) | `BENCHMARKS.md:564-582` | read |
| Worker pool, wasmtime, 3 workers + main: decode 1×1536×8960 from 759.6 µs to 187.1 µs (4.06×) | `BENCHMARKS.md:106-113` | read |
| Fused decode attention, wasmtime, h=12 kv=2 d=128: 2.8–4.0× pooled at context 8,192 | `BENCHMARKS.md:142-151` | read |
| No end-to-end tokens per second, no browser figure, no comparison with llama.cpp | all of `BENCHMARKS.md` | read |
| GGUF and ONNX are addressed by `uor-addr` (the `model-formats` feature of `hologram-archive`; there is no `archive-model-formats` crate): a 71-byte `blake3:<hex>` label over the tensor data, with a witness | `crates/hologram-archive/Cargo.toml:64-66`, `src/address.rs:42-150` | read |
| A `.holo` (v4) is checked by a BLAKE3 footer at load; paged weights are only length-checked | `crates/hologram-archive/src/loader.rs:139-184`, `crates/hologram-exec/src/buffer.rs:614-630` | read |
| `spaces/holospaces-browser` is an OS and devcontainer peer that can run a `.holo` graph, not an LLM runtime; its build sets no SIMD flags | `spaces/holospaces-browser/README.md:1-20`, `src/lib.rs:382` | read |
| `@tryhologram/wasm` 0.14.0 is a generic graph compile/execute API with no model or tokenizer API, and ships no built wasm | `sdk/typescript/wasm/package.json`, `README.md:30-65` | read |
| OPFS: the async store keeps one file per κ and re-hashes on read; the pack-file store does not | `crates/hologram-store/src/opfs/js_api.rs:73-98`, `sync_store.rs:74-90` | read |
| κ memo: a whole graph's outputs are kept by its inputs' labels (LRU, 1,024 entries). Each node is labelled from its operation and its inputs, and skipped when that label is already held | `crates/hologram-exec/src/session.rs:40-105`, `:846-892`, `:1100-1131` | read |
| Finite functions as tables: every f16/bf16 activation is tabulated over all 65,536 inputs, and dequant-plus-activation over the at most 256 i8 values. This covers activations only, not matmul or attention | `src/cpu/lut.rs:1-98`, `kernel_call.rs:251-290` | read |
| Memo hit: an 8-op chain from 584 µs cold to 150 ns reused | `BENCHMARKS.md:8-13` | read |
| Licences: the workspace is MIT OR Apache-2.0; holospaces-browser is MIT | `Cargo.toml:92`, `spaces/holospaces-browser/Cargo.toml:14` | read |

What Holospace already has of it (read in this repository):

| hologram-compute idea | Holospace today |
| --- | --- |
| A model addressed by BLAKE3 | Every model file is pinned by the BLAKE3 label of its piece table, and each 1 MiB piece is admitted by its own label (`shell/agent-pieces.mjs`, `shell/agent-local.mjs`) |
| A κ store that re-hashes on read | `shell/store.mjs` `getBlob`: the admission kernel refuses bytes that are not their label |
| Identical computation addressed once | `shell/agent-memo.mjs` keeps a result under the κ of all its inputs; the memo word (HK-37) decides each reuse |
| A prefix's state reused | **New here**: `shell/agent-prefix.mjs` |

Holospace's local Tab model (read): Qwen2.5-Coder-0.5B Q4_0 on wllama 4.0.0, pinned in `shell/agent-local.mjs`.
wllama 4.0.0 wraps llama.cpp's server. It reuses the slot's KV state for a common token prefix within a page, and it
exposes `saveSlotState` / `restoreSlotState`, which return the slot's state as bytes (read in its pinned
`esm/index.js`). This is the hook the slice uses.

## 3. What was built

### 3.1 The prefix, named by κ (`shell/agent-prefix.mjs`, `shell/agent-model.mjs`, `shell/agent-providers.mjs`)

- **The κ.** `prefixOf({ provider, model, system, tools })` is the κ of the stable prefix: the tools, then the
  instructions and rules. `callModel` returns it as `prefix`.
- **Two parts.** The system text and the pack now go to the adapters as two parts, the stable one first.
  - Anthropic gets two system blocks, each a cache breakpoint. With the tools and the newest turn that makes four,
    Anthropic's maximum. Before, rules and pack were one block, so every new pack missed the cache for the rules too.
  - OpenAI-compatible and Gemini get the same text joined, as before. The stable bytes still come first.
- **OpenAI.** Requests to `api.openai.com` carry `prompt_cache_key` = the prefix's κ, so requests that share it are
  routed to the machine that holds it. Hosts not known to take the field are not sent it; Featherless is one of them
  (section 5).
- **Reading back.** `usage.cached` counts what the provider read from its cache. It comes from Anthropic's
  `cache_read_input_tokens`, OpenAI's `prompt_tokens_details.cached_tokens` and Gemini's `cachedContentTokenCount`.
  `usage.firstMs` is the time from send to the first text or tool call.

### 3.2 A local prefix's KV state, kept by κ (`prefixStates` in `shell/agent-prefix.mjs`; `openLocalTab` in `shell/agent-local.mjs`)

- **The index.** A state is indexed by the memo key of `{ engine, model, prefix }`: the labels of wllama's
  WebAssembly, of the weights, and of the prefix bytes. The index lives in the store under the tag
  `agent/kv:<key>`, and the state itself is a blob under its own label.
- **`ready(text)`.** It answers one of three ways:
  - "held": the slot already holds the prefix.
  - "restored": a kept state was offered to the memo word as this tab's own result, the word answered reuse, the
    store re-hashed the bytes, and the state went back into the slot.
  - "primed": the prefix was read now, and its state saved and kept.
- **Opt-in.** `openLocalTab({ memo })` turns this on and gives the engine `ready` and `kv` (its counts).

### 3.3 Security by κ

- **What is refused.**
  - A state from another model or another engine build is never restored: both labels are in its key.
  - A state whose bytes changed is refused by the store, which re-hashes on read. The prefix is then read again.
  - A state offered by a peer and not re-derived is refused by the memo word.
- **Weights and engine.** Every weight piece and engine file is still admitted by its BLAKE3 label before wllama
  sees it (`agent-pieces.mjs`, unchanged). The weights word decides whether it may run.
- **Keys.** They stay in the secret worker. `prompt_cache_key` is a hash of text the provider receives anyway.

## 4. Tests and planted defects

| Test | What it holds |
| --- | --- |
| `shell/test/agent-prefix.test.mjs` (Node, 6 tests) | The κ changes with the rules, tools and model. Anthropic gets two blocks and four breakpoints, and the rules' block has the same bytes across packs. OpenAI gets the cache key, and the cached tokens are read back. Featherless is not sent the key. A prefix is read once and restored after a reload. A forged state is refused. A peer's state is refused |
| `shell/test/agent-prefix.browser.test.mjs` (Chromium, Firefox, WebKit) | The real model: the same greedy answer cold, held and restored, with the time to the first token for each. It needs the model files in `shell/test/.models`, which CI does not hold, so it runs on a developer's machine and is skipped in CI |
| `shell/test/agent-model.test.mjs`, `agent-session.test.mjs` | Updated for `usage.cached`, `usage.firstMs` and the two system blocks |

Defects planted, each failing its test, then restored and passing (6 of 6):

1. Rules and pack sent as one Anthropic block: "Anthropic is sent the rules and the pack as two cached blocks" fails.
2. The KV key without the model's label: "a local prefix is read once ... restored by κ" fails, because another
   model's state is restored.
3. `prompt_cache_key` sent to every OpenAI-compatible host: "OpenAI is sent the prefix's κ as its cache key" fails
   on Featherless.

## 5. Measurements

All measured on this machine (Windows 11, 2026-12-05). Nothing below is a projection.

### 5.1 Local: the Tab model's KV state, restored by κ (measured)

`shell/test/agent-prefix.browser.test.mjs`, Playwright's engines headless, one thread (the page is not cross-origin
isolated), no GPU. The prefix is the first 5,200 characters of `shell/agent-providers.mjs`, about 1,500 tokens, and
the model writes 8 tokens. The answer is the same greedy completion in every column and every engine.

| Engine | First token, cold | Held in the slot | Restored by κ after a reload | Restore itself | Reading the prefix once |
| --- | --- | --- | --- | --- | --- |
| Chromium | 59.3 s | 1.25 s | 1.29 s | 0.09 s | 45.6 s |
| Firefox | 720.6 s | 18.4 s | 24.6 s | 1.16 s | 829.4 s |
| WebKit | not measured: the first run stopped with "RuntimeError: Out of memory" in the page; a second run was ended because the machine was short of memory (open decision 6) | | | | |

What this says:

- **The gain is large.** Restoring a kept state makes the first token 46× sooner in Chromium and 29× in Firefox. A
  reload costs what holding it in the slot costs, plus the restore.
- **wllama's slot cache already does this within a page.** The new part is that it survives a reload and a second
  prefix: the state is in the store, by κ, verified.
- **The local model is still slow at reading long text on one thread.** That is what threads (D22's opt-in
  isolation) and WebGPU are for, not this slice. Firefox is an order of magnitude slower than Chromium here, as in
  `docs/CURSOR-PARITY.md` 2.7.

### 5.2 Remote: Featherless prefix caching, live (measured)

In Hologram's home page (`agents.html`, served from this branch at `http://localhost:5791`, where the person had
keyed Featherless), through `callModel` and the secret worker: the key was never read. The prefix was ~12,000
characters (about 3,250 tokens). "Cold" means a unique first line, so no cache can hold it. "Warm" means the same
prefix with a new pack. The question was "Reply with one word: ok." Time to first text is measured from before the
send.

| Model | Cold, first text (4 runs) | Warm, first text (4 runs) | Cached tokens reported |
| --- | --- | --- | --- |
| `Qwen/Qwen3-Coder-Next` | 0.86–1.28 s (mean 1.09 s) | 0.86–1.01 s (mean 0.96 s) | warm: 2,880 of 3,259 in 3 of 4; cold: 0 |
| `zai-org/GLM-5.3-Flash` | 2.3–84.2 s | 1.2–17.1 s | 0 always |

- **Featherless does cache prefixes, and reports it.** `prompt_tokens_details.cached_tokens` came back as 2,880 on
  warm Qwen3-Coder-Next requests. At this prefix length the saving is about 0.1 s (12%), within the run-to-run spread.
- **GLM-5.3-Flash reports no caching.** Its time is dominated by the provider's queue and its silent reasoning: one
  cold request took 84 s. That is the bigger problem for a Cursor feel, and caching does not touch it.
- **`prompt_cache_key`.** Featherless accepts it (HTTP 200). In a 6-round A/B on Qwen3-Coder-Next, hits were 1 of 5
  with the key and 0 of 5 without, with time to first text 0.79–1.38 s either way. One request got a 429. That is no
  evidence that the key helps, so it is not sent to Featherless.
- **Anthropic.** Not measured live: no Anthropic key was entered. The change there is structural and test-held: a
  new pack no longer invalidates the cached rules.

### 5.3 hologram-compute in the tab (not measured)

Not built or run: there is no engine to compare. It has no path from GGUF to tokens (section 2). Its own wasm numbers
are under wasmtime, not a browser.

## 6. Open decisions for the owner

1. **A local chat model for Q (the "local" privacy class).** The evidence today supports wllama, not
   hologram-compute. The candidate is a small instruct model on wllama, pinned like the Tab model, for example
   Qwen2.5-Coder-1.5B-Instruct Q4 (about 1 GB).
   - The model word already allows provider "local" with pinned weights.
   - What is missing: `callModel`'s local path (no vault, no egress), a "local" entry in the grants, and the picker.
   - Measured above: reading a 1,500-token prefix takes 59 s in Chromium on one thread. Q's own prefix (tools, rules)
     is longer, so a local Q is usable only with threads or WebGPU, plus the KV restore built here.
   - Decide: build it on wllama now, or wait?
2. **Cross-origin isolation (D22).** Threads would let the engine use several cores; that was not measured here. hologram-compute's own pool needs
   the same isolation (`src/cpu/wasm_pool.rs:9-37`). Decide whether to turn it on for the home page.
3. **hologram-ai.** hologram-compute assigns the model graph, tokenizer and sampler to `hologram-ai`, which is not
   public in what was read. Decide whether to get access, to judge a hologram-compute engine on real numbers.
4. **GLM-5.3-Flash as the default.** It reported no caching and ranged from 1.2 to 84 s to first text, against
   Qwen3-Coder-Next's 0.8–1.4 s. Decide whether Qwen3-Coder-Next should be the default suggestion.
5. **Kept KV states and storage.** States are kept in the store, about 18 MB per 1,500-token prefix for this model by arithmetic, not measured (24 layers, 2 KV heads, 64 dimensions, K and V, 2 bytes each), and
   nothing collects old ones yet. Decide on a cap (for example the last 8 prefixes) before a local Q ships.
6. **WebKit.** The KV test opens three engines in turn with a 4,096-token context and ran out of memory in WebKit, where the single-engine Tab test passes with 2,048. It has not been re-run here because the machine was short of memory. Decide whether to hold the KV state to a 2,048-token context in WebKit, or to measure it on a machine with more memory first.
