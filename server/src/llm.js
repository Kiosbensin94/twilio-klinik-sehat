// llm.js — Otari API client (OpenAI-compatible chat completions), proven by
// the Cognizant demo: POST {baseUrl}/chat/completions with
// Authorization: Bearer <key>, body {model, messages, stream: true}.
// Default router is the US one (https://api.otari.ai/api/v1); EU keys use
// https://eu.api.otari.ai/api/v1 via OTARI_BASE_URL. The key comes only from
// the OTARI_API_KEY environment variable and is never logged or written down.

const DEFAULT_BASE_URL = "https://api.otari.ai/api/v1";
const DEFAULT_MODEL = "moonshotai/kimi-k3";
// kimi-k3 went down with HTTP 502 for a whole evening during the Cognizant
// demo; this fallback was the working model that night.
const DEFAULT_FALLBACK_MODEL = "alibaba/qwen3.8-flash";

export class OtariClient {
  constructor({ apiKey, baseUrl, model, fallbackModel, timeoutMs } = {}) {
    this.apiKey = apiKey || "";
    this.baseUrl = (baseUrl || DEFAULT_BASE_URL).replace(/\/$/, "");
    this.model = model || DEFAULT_MODEL;
    this.fallbackModel = fallbackModel === undefined ? DEFAULT_FALLBACK_MODEL : fallbackModel;
    this.timeoutMs = timeoutMs || 20000;
  }

  get configured() {
    return this.apiKey !== "" && this.apiKey !== "demo";
  }

  /**
   * Chat completion with streaming tokens.
   * messages: [{role, content, tool_calls?, tool_call_id?, name?}]
   * tools: OpenAI function tools, or [].
   * onToken(text): called for each streamed content token.
   * Returns {content, toolCalls: [{id, type, function: {name, arguments}}],
   *   finishReason, model}.
   * On a 502/503/429 from the primary model, retries once with the fallback
   * model when one is configured.
   */
  async chat({ messages, tools = [], onToken, signal } = {}) {
    if (!this.configured) {
      throw new Error("OTARI_API_KEY is not set. Set it in the environment; it is never stored in a file.");
    }
    try {
      return await this._call(this.model, { messages, tools, onToken, signal });
    } catch (err) {
      if (this.fallbackModel && /LLM HTTP (502|503|429)/.test(err.message)) {
        return await this._call(this.fallbackModel, { messages, tools, onToken, signal });
      }
      throw err;
    }
  }

  async _call(model, { messages, tools, onToken, signal }) {
    const body = { model, messages, stream: true };
    if (tools.length) {
      body.tools = tools;
      body.tool_choice = "auto";
    }
    const timeout = AbortSignal.timeout(this.timeoutMs);
    const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
    let resp;
    try {
      resp = await fetch(`${this.baseUrl}/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${this.apiKey}` },
        body: JSON.stringify(body),
        signal: combined,
      });
    } catch (err) {
      // The interrupt signal aborts the fetch: rethrow as an abort, not a timeout.
      if (signal?.aborted) throw err;
      if (err?.name === "TimeoutError" || err?.name === "AbortError") {
        throw new Error(`LLM timeout after ${this.timeoutMs} ms`);
      }
      throw err;
    }
    if (!resp.ok) {
      const text = await resp.text().catch(() => "");
      throw new Error(`LLM HTTP ${resp.status}: ${text.slice(0, 300)}`);
    }
    const contentType = resp.headers.get("Content-Type") || "";
    if (contentType.includes("application/json")) {
      // Non-streaming router: one JSON body instead of SSE.
      const json = await resp.json();
      const choice = json.choices?.[0] || {};
      const message = choice.message || {};
      if (message.content && onToken) onToken(message.content);
      return {
        content: message.content || "",
        toolCalls: (message.tool_calls || []).map((tc) => ({
          id: tc.id, type: "function",
          function: { name: tc.function?.name || "", arguments: tc.function?.arguments || "" },
        })),
        finishReason: choice.finish_reason || null,
        model: json.model || model,
      };
    }
    return this._readSse(resp, onToken, signal);
  }

  async _readSse(resp, onToken, signal) {
    const reader = resp.body.getReader();
    const dec = new TextDecoder();
    let buf = "";
    let content = "";
    let model = null;
    let finishReason = null;
    const toolCalls = [];
    const slotFor = (piece) => {
      if (Number.isInteger(piece.index)) return piece.index;
      const last = toolCalls.length - 1;
      if (last >= 0 && (!piece.id || piece.id === toolCalls[last]?.id)) return last;
      return toolCalls.length;
    };
    try {
      for (;;) {
        const { value, done } = await reader.read();
        signal?.throwIfAborted();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let nl;
        while ((nl = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (!line.startsWith("data:")) continue;
          const payload = line.slice(5).trim();
          if (payload === "[DONE]") continue;
          let json;
          try { json = JSON.parse(payload); } catch { continue; }
          if (json.model) model = json.model;
          const choice = json.choices?.[0];
          if (!choice) continue;
          const delta = choice.delta || {};
          if (delta.content) {
            content += delta.content;
            if (!signal?.aborted) onToken?.(delta.content);
          }
          if (delta.tool_calls) {
            for (const tc of delta.tool_calls) {
              const idx = slotFor(tc);
              if (!toolCalls[idx]) toolCalls[idx] = { id: tc.id, type: "function", function: { name: "", arguments: "" } };
              if (tc.id) toolCalls[idx].id = tc.id;
              if (tc.function?.name) toolCalls[idx].function.name += tc.function.name;
              if (tc.function?.arguments) toolCalls[idx].function.arguments += tc.function.arguments;
            }
          }
          if (choice.finish_reason) finishReason = choice.finish_reason;
        }
      }
    } finally {
      try { await reader.cancel(); } catch { /* already closed */ }
    }
    return { content, toolCalls: toolCalls.filter(Boolean), finishReason, model };
  }
}
