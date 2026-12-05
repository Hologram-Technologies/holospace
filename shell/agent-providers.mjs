// Model providers (docs/CURSOR-PARITY.md 1.3): one request shape and one stream of events for every provider.
//
// Each adapter turns { model, system, messages, tools, maxTokens } into the provider's own request (URL, headers but
// never a key, body) and reads its server-sent events back as { type: "text", text }, { type: "tool", id, name,
// input }, { type: "stop", reason }, { type: "usage", input, output }. The key is the vault's to add (agent-vault.mjs):
// nothing here sees it. Requests are built in the tab and their bytes are what the provider receives, so the prompt's
// κ shown to the person is the prompt sent.
//
// Messages are one neutral shape: { role: "user" | "assistant", content: string | blocks }, blocks being
// { type: "text", text }, { type: "image", media, data } (base64 bytes of an image the context word admitted, such as a
// figure a knowledge search cited), { type: "tool_use", id, name, input } and { type: "tool_result", tool_use_id,
// content, is_error }. Each adapter writes them in its provider's own form. Tool names are the holospace's (prism.check); the
// providers allow only [A-Za-z0-9_-] in a name, so a dot travels as "__" and is read back as a dot.
//
// Browser access, checked 2026-12-01 by a preflight from https://hologram-technologies.github.io and a keyless POST:
// api.anthropic.com allows any origin, and answers a POST with Access-Control-Allow-Origin only when the request
// carries anthropic-dangerous-direct-browser-access (sent below); api.openai.com and generativelanguage.googleapis.com
// allow the origin with their key headers. All three answered the same preflight from https://gethologram.ai on 2026-12-04. So all three are reached directly, with no relay (D6).
// api.featherless.ai (open-weight models, docs/AGENTS-INSIDE.md) speaks chat completions at /v1/chat/completions and,
// checked 2026-12-04, answers the preflight from both of the published site's origins with authorization and
// content-type allowed, and a keyless POST with Access-Control-Allow-Origin on its 401: reached directly too.

const enc = new TextEncoder();
const dec = new TextDecoder();
const refuse = (code, message) => { throw Object.assign(new Error(message), { code }); };

export const wireName = (name) => String(name).replace(/\./g, "__");
export const holoName = (name) => String(name).replace(/__/g, ".");

/** Reads a fetch body of server-sent events as { event, data } records. */
export async function* sse(body) {
  const reader = body.getReader();
  let buffer = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (value) buffer += dec.decode(value, { stream: true });
    let cut;
    while ((cut = buffer.search(/\r?\n\r?\n/)) >= 0) {
      const block = buffer.slice(0, cut);
      buffer = buffer.slice(cut).replace(/^\r?\n\r?\n/, "");
      let event = "message"; const data = [];
      for (const line of block.split(/\r?\n/)) {
        if (line.startsWith("event:")) event = line.slice(6).trim();
        else if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""));
      }
      if (data.length) yield { event, data: data.join("\n") };
    }
    if (done) return;
  }
}

const parse = (text) => { try { return JSON.parse(text); } catch { return null; } };
const blocksOf = (content) => (typeof content === "string" ? [{ type: "text", text: content }] : Array.isArray(content) ? content : []);
const textOfBlocks = (blocks) => blocks.filter((b) => b.type === "text").map((b) => b.text).join("");
const resultText = (content) => (typeof content === "string" ? content : JSON.stringify(content));
const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);
/**
 * The system text in parts, most stable first: the instructions and rules, then the pack. A string is one part. The
 * parts are what a provider's prefix cache keys on (agent-prefix.mjs): a pack that changes leaves the part before it,
 * and its cache, as it was.
 */
export const systemParts = (system) => (Array.isArray(system) ? system : [system]).map((t) => String(t ?? "")).filter(Boolean);
const systemText = (system) => systemParts(system).join("\n\n");
const isImage = (b) => b.type === "image" && IMAGE_TYPES.has(b.media) && typeof b.data === "string";

export const anthropic = Object.freeze({
  name: "anthropic",
  host: "api.anthropic.com",
  header: "x-api-key",
  prefix: "",
  request({ model, system = "", messages, tools = [], maxTokens = 16000 }) {
    const wire = messages.map((m) => ({ role: m.role, content: typeof m.content === "string" ? [{ type: "text", text: m.content }] : m.content.filter((b) => b.type !== "image" || isImage(b)).map((b) => (b.type === "tool_use" ? { ...b, name: wireName(b.name) } : b.type === "image" ? { type: "image", source: { type: "base64", media_type: b.media, data: b.data } } : b)) }));
    // Prompt caching (docs/CURSOR-PARITY.md 2.9, docs/Q-COMPUTE.md): the prefix is always tools, then the system text
    // (instructions and rules, then the pack, each its own block), then the turns, in that order; a cache breakpoint
    // closes each, four in all (Anthropic's most), so a new pack still reads the rules from the cache and a loop's next
    // turn reads only what is new.
    const cache = { type: "ephemeral" };
    const last = wire.at(-1);
    if (last?.content.length) last.content[last.content.length - 1] = { ...last.content[last.content.length - 1], cache_control: cache };
    const toolList = tools.map((t, i) => ({ name: wireName(t.name), description: t.description, input_schema: t.schema, ...(i === tools.length - 1 ? { cache_control: cache } : {}) }));
    return {
      url: "https://api.anthropic.com/v1/messages",
      headers: { "content-type": "application/json", "anthropic-version": "2026-10-21", "anthropic-dangerous-direct-browser-access": "true" },
      body: { model, max_tokens: maxTokens, stream: true, ...(tools.length ? { tools: toolList } : {}), ...(systemParts(system).length ? { system: systemParts(system).map((text) => ({ type: "text", text, cache_control: cache })) } : {}), messages: wire },
    };
  },
  async *events(body) {
    const blocks = new Map();
    for await (const { data } of sse(body)) {
      const m = parse(data); if (!m) continue;
      if (m.type === "message_start" && m.message?.usage) yield { type: "usage", input: m.message.usage.input_tokens ?? 0, output: m.message.usage.output_tokens ?? 0, held: (m.message.usage.input_tokens ?? 0) + (m.message.usage.cache_creation_input_tokens ?? 0) + (m.message.usage.cache_read_input_tokens ?? 0), cached: m.message.usage.cache_read_input_tokens ?? 0 };
      else if (m.type === "content_block_start") blocks.set(m.index, { ...m.content_block, json: "" });
      else if (m.type === "content_block_delta") {
        if (m.delta?.type === "text_delta") yield { type: "text", text: m.delta.text };
        else if (m.delta?.type === "input_json_delta") blocks.get(m.index).json += m.delta.partial_json;
      } else if (m.type === "content_block_stop") {
        const b = blocks.get(m.index);
        if (b?.type === "tool_use") yield { type: "tool", id: b.id, name: holoName(b.name), input: parse(b.json || "{}") };
      } else if (m.type === "message_delta") {
        if (m.usage) yield { type: "usage", input: 0, output: m.usage.output_tokens ?? 0 };
        if (m.delta?.stop_reason) yield { type: "stop", reason: m.delta.stop_reason };
      } else if (m.type === "error") refuse("provider.error", m.error?.message ?? "the provider answered an error");
    }
  },
});

/** Neutral messages as chat completions' messages: tool calls on the assistant's turn, each result its own "tool" message. */
export function openaiMessages(system, messages) {
  const out = system ? [{ role: "system", content: system }] : [];
  for (const m of messages) {
    const blocks = blocksOf(m.content);
    if (m.role === "assistant") {
      const calls = blocks.filter((b) => b.type === "tool_use").map((b) => ({ id: b.id, type: "function", function: { name: wireName(b.name), arguments: JSON.stringify(b.input ?? {}) } }));
      out.push({ role: "assistant", content: textOfBlocks(blocks) || null, ...(calls.length ? { tool_calls: calls } : {}) });
    } else {
      for (const b of blocks.filter((x) => x.type === "tool_result")) out.push({ role: "tool", tool_call_id: b.tool_use_id, content: resultText(b.content) });
      const text = textOfBlocks(blocks);
      const images = blocks.filter(isImage);
      if (images.length) out.push({ role: "user", content: [...(text ? [{ type: "text", text }] : []), ...images.map((b) => ({ type: "image_url", image_url: { url: `data:${b.media};base64,${b.data}` } }))] });
      else if (text) out.push({ role: "user", content: text });
    }
  }
  return out;
}

// `cacheKey`: whether the provider takes prompt_cache_key, the name of a prefix its cache routes by (OpenAI does; it is
// the prefix's κ, agent-prefix.mjs, so requests that share the prefix reach the machine that holds it). A provider not
// known to take it is not sent it.
export function openaiCompatible({ base = "https://api.openai.com", host = new URL(base).host, cacheKey = host === "api.openai.com" } = {}) {
  return Object.freeze({
    name: "openai-compatible", host, header: "authorization", prefix: "Bearer ",
    request({ model, system = "", messages, tools = [], maxTokens = 16000, prefix }) {
      return {
        url: `${base.replace(/\/$/, "")}/v1/chat/completions`,
        headers: { "content-type": "application/json" },
        body: { model, stream: true, max_completion_tokens: maxTokens, stream_options: { include_usage: true },
          ...(cacheKey && /^blake3:[0-9a-f]{64}$/.test(prefix ?? "") ? { prompt_cache_key: prefix.slice(7) } : {}),
          messages: openaiMessages(systemText(system), messages),
          ...(tools.length ? { tools: tools.map((t) => ({ type: "function", function: { name: wireName(t.name), description: t.description, parameters: t.schema } })) } : {}) },
      };
    },
    async *events(body) {
      const calls = new Map();
      for await (const { data } of sse(body)) {
        if (data === "[DONE]") break;
        const m = parse(data); if (!m) continue;
        if (m.usage) yield { type: "usage", input: m.usage.prompt_tokens ?? 0, output: m.usage.completion_tokens ?? 0, cached: m.usage.prompt_tokens_details?.cached_tokens ?? 0 };
        const choice = m.choices?.[0]; if (!choice) continue;
        if (choice.delta?.content) yield { type: "text", text: choice.delta.content };
        for (const c of choice.delta?.tool_calls ?? []) {
          const at = calls.get(c.index) ?? { id: c.id, name: c.function?.name, args: "" };
          if (c.function?.arguments) at.args += c.function.arguments;
          calls.set(c.index, at);
        }
        if (choice.finish_reason) {
          for (const at of calls.values()) yield { type: "tool", id: at.id, name: holoName(at.name), input: parse(at.args || "{}") };
          calls.clear();
          yield { type: "stop", reason: choice.finish_reason };
        }
      }
    },
  });
}

/** Neutral messages as Gemini's contents: a call is a functionCall part, a result a functionResponse part by the call's name. */
export function geminiContents(messages) {
  const names = new Map();
  const out = [];
  for (const m of messages) {
    const parts = [];
    for (const b of blocksOf(m.content)) {
      if (b.type === "text" && b.text) parts.push({ text: b.text });
      else if (isImage(b)) parts.push({ inlineData: { mimeType: b.media, data: b.data } });
      else if (b.type === "tool_use") { names.set(b.id, wireName(b.name)); parts.push({ functionCall: { name: wireName(b.name), args: b.input ?? {} } }); }
      else if (b.type === "tool_result") parts.push({ functionResponse: { name: names.get(b.tool_use_id) ?? String(b.tool_use_id), response: { content: resultText(b.content), error: Boolean(b.is_error) } } });
    }
    if (parts.length) out.push({ role: m.role === "assistant" ? "model" : "user", parts });
  }
  return out;
}

let geminiCall = 0;
export const gemini = Object.freeze({
  name: "gemini", host: "generativelanguage.googleapis.com", header: "x-goog-api-key", prefix: "",
  request({ model, system = "", messages, tools = [], maxTokens = 16000 }) {
    return {
      url: `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`,
      headers: { "content-type": "application/json" },
      body: { ...(systemText(system) ? { systemInstruction: { parts: [{ text: systemText(system) }] } } : {}), generationConfig: { maxOutputTokens: maxTokens },
        contents: geminiContents(messages),
        ...(tools.length ? { tools: [{ functionDeclarations: tools.map((t) => ({ name: wireName(t.name), description: t.description, parameters: t.schema })) }] } : {}) },
    };
  },
  async *events(body) {
    for await (const { data } of sse(body)) {
      const m = parse(data); if (!m) continue;
      for (const part of m.candidates?.[0]?.content?.parts ?? []) {
        if (typeof part.text === "string") yield { type: "text", text: part.text };
        // Gemini gives a call no id; one is made here, unique in this tab, so its result can name it.
        if (part.functionCall) yield { type: "tool", id: `g${++geminiCall}`, name: holoName(part.functionCall.name), input: part.functionCall.args ?? {} };
      }
      if (m.usageMetadata) yield { type: "usage", input: m.usageMetadata.promptTokenCount ?? 0, output: m.usageMetadata.candidatesTokenCount ?? 0, cached: m.usageMetadata.cachedContentTokenCount ?? 0 };
      if (m.candidates?.[0]?.finishReason) yield { type: "stop", reason: m.candidates[0].finishReason };
    }
  },
});

/** Featherless: chat completions at its own host. It takes max_completion_tokens and lowers it to the model's limit. */
export const featherless = Object.freeze({ ...openaiCompatible({ base: "https://api.featherless.ai" }), name: "featherless" });

/** The request's bytes, exactly as sent: their κ names the prompt. */
export const requestBytes = (request) => enc.encode(JSON.stringify(request.body));
