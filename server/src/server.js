// server.js — Klinik Sehat voice agent server.
//
// Endpoints:
//   GET  /health  — liveness + mode (never includes secrets)
//   GET  /twiml   — TwiML with <ConversationRelay> for the phone number's
//   POST /twiml      webhook (Twilio calls POST; GET is for local testing)
//   WS   /relay   — Conversation Relay WebSocket (Twilio connects here)
//
// Environment (see .env.example):
//   PORT, PUBLIC_WS_URL, OTARI_API_KEY, OTARI_BASE_URL, OTARI_MODEL,
//   OTARI_FALLBACK_MODEL, MOCK_LLM=1, RELAY_VOICE
// The Otari key comes only from the environment and is never logged or
// written to a file. Without a key (or with MOCK_LLM=1) the server runs in
// mock mode, so the whole conversation can be tested locally.

import http from "node:http";
import { WebSocketServer } from "ws";
import { Agent, GREETING } from "./agent.js";
import { OtariClient } from "./llm.js";
import { BookingStore } from "./data.js";
import { handleRelayConnection } from "./relay.js";

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || "0.0.0.0";
const MOCK = process.env.MOCK_LLM === "1" || !process.env.OTARI_API_KEY;

const llm = MOCK
  ? null
  : new OtariClient({
      apiKey: process.env.OTARI_API_KEY,
      baseUrl: process.env.OTARI_BASE_URL,
      model: process.env.OTARI_MODEL,
      fallbackModel: process.env.OTARI_FALLBACK_MODEL,
    });

if (MOCK) {
  console.log("[server] MOCK mode: no live LLM. Set OTARI_API_KEY (and unset MOCK_LLM) for live mode.");
} else {
  console.log(`[server] LIVE mode: Otari model ${llm.model} via ${llm.baseUrl}`);
}

const startedAt = Date.now();

function wsUrl(req) {
  if (process.env.PUBLIC_WS_URL) return process.env.PUBLIC_WS_URL.replace(/\/$/, "");
  const host = req.headers.host || `localhost:${PORT}`;
  return `wss://${host}`;
}

function escapeXml(text) {
  return String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function twiml(req) {
  const voice = process.env.RELAY_VOICE ? ` voice="${escapeXml(process.env.RELAY_VOICE)}"` : "";
  return `<?xml version="1.0" encoding="UTF-8"?>\n<Response>\n  <Connect>\n    <ConversationRelay url="${escapeXml(wsUrl(req))}/relay" welcomeGreeting="${escapeXml(GREETING)}" transcriptionLanguage="en-US" ttsLanguage="en-US"${voice} />\n  </Connect>\n</Response>\n`;
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
  if (url.pathname === "/health") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({
      ok: true,
      service: "klinik-sehat-voice-agent",
      mode: MOCK ? "mock" : "live",
      model: MOCK ? "mock" : llm.model,
      uptimeSec: Math.floor((Date.now() - startedAt) / 1000),
    }));
    return;
  }
  if (url.pathname === "/twiml" && (req.method === "GET" || req.method === "POST")) {
    res.writeHead(200, { "Content-Type": "text/xml" });
    res.end(twiml(req));
    return;
  }
  res.writeHead(404, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ ok: false, error: "not found" }));
});

const wss = new WebSocketServer({ server, path: "/relay" });
wss.on("connection", (ws) => {
  handleRelayConnection(ws, () => new Agent({ llm, store: new BookingStore() }));
});

server.listen(PORT, HOST, () => {
  console.log(`[server] listening on http://${HOST}:${PORT} (mode=${MOCK ? "mock" : "live"})`);
  console.log(`[server] health: http://${HOST}:${PORT}/health  twiml: http://${HOST}:${PORT}/twiml  relay: ws://${HOST}:${PORT}/relay`);
});

const shutdown = () => {
  console.log("[server] shutting down");
  wss.close();
  server.close(() => process.exit(0));
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
