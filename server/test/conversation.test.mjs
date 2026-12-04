// conversation.test.mjs — end-to-end test of the voice agent in MOCK mode
// (no Otari key, no Twilio). Spawns the real server, talks to it over the
// real Conversation Relay WebSocket protocol, and checks every step of one
// complete call: greeting, services, doctor schedule, booking, the pharmacy
// consent gate, and the medical-advice refusal.

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";
import WebSocket from "ws";

const PORT = 18777;
const BASE = `http://127.0.0.1:${PORT}`;
const ROOT = path.dirname(fileURLToPath(import.meta.url));

let serverProc = null;

async function waitForHealth(timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      const res = await fetch(`${BASE}/health`);
      if (res.ok) return await res.json();
    } catch { /* not up yet */ }
    if (Date.now() > deadline) throw new Error("server did not come up");
    await new Promise((r) => setTimeout(r, 200));
  }
}

before(async () => {
  serverProc = spawn(process.execPath, ["src/server.js"], {
    cwd: path.join(ROOT, ".."),
    env: { ...process.env, PORT: String(PORT), MOCK_LLM: "1" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  serverProc.stdout.on("data", (d) => process.stderr.write(`[server] ${d}`));
  serverProc.stderr.on("data", (d) => process.stderr.write(`[server:err] ${d}`));
  const health = await waitForHealth();
  assert.equal(health.ok, true);
  assert.equal(health.mode, "mock");
});

after(() => {
  if (serverProc) serverProc.kill("SIGTERM");
});

test("health endpoint reports mock mode", async () => {
  const res = await fetch(`${BASE}/health`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.equal(body.service, "klinik-sehat-voice-agent");
});

test("twiml endpoint returns a ConversationRelay verb", async () => {
  const res = await fetch(`${BASE}/twiml`, { method: "POST" });
  assert.equal(res.status, 200);
  const xml = await res.text();
  assert.match(xml, /<ConversationRelay /);
  assert.match(xml, /url="wss:\/\/[^"]+\/relay"/);
  assert.match(xml, /welcomeGreeting="Hello, this is Klinik Sehat/);
});

test("full call: greeting, services, schedule, booking, consent gate, refusal", async () => {
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}/relay`);
  await new Promise((resolve, reject) => {
    ws.on("open", resolve);
    ws.on("error", reject);
  });

  // Collect text tokens until a message with last:true arrives.
  const pending = [];
  const replies = [];
  ws.on("message", (raw) => {
    const msg = JSON.parse(raw.toString());
    assert.equal(msg.type, "text", `expected text tokens, got ${msg.type}`);
    pending.push(msg.token);
    if (msg.last) replies.push(pending.splice(0).join(""));
  });

  const ask = async (text, timeoutMs = 8000) => {
    const before = replies.length;
    ws.send(JSON.stringify({ type: "prompt", voicePrompt: text, lang: "en-US", last: true }));
    const deadline = Date.now() + timeoutMs;
    while (replies.length === before) {
      if (Date.now() > deadline) throw new Error(`no reply to ${JSON.stringify(text)}`);
      await new Promise((r) => setTimeout(r, 50));
    }
    return replies[replies.length - 1];
  };

  ws.send(JSON.stringify({
    type: "setup", sessionId: "VXtest00000000000000000000000001",
    accountSid: "ACtest00000000000000000000000000",
    callSid: "CAtest00000000000000000000000000",
    from: "+6281234567890", to: "+18005550101",
    direction: "inbound", callStatus: "RINGING", customParameters: {},
  }));
  await new Promise((r) => setTimeout(r, 200));

  const steps = [];
  const check = (name, reply, mustContain, mustNotContain = []) => {
    for (const s of mustContain) assert.ok(reply.includes(s), `${name}: reply ${JSON.stringify(reply)} must contain ${JSON.stringify(s)}`);
    for (const s of mustNotContain) assert.ok(!reply.includes(s), `${name}: reply ${JSON.stringify(reply)} must NOT contain ${JSON.stringify(s)}`);
    steps.push(`PASS ${name}: ${reply}`);
  };

  // 1. Greeting.
  let reply = await ask("Hello");
  check("greeting", reply, ["Klinik Sehat"]);

  // 2. Services.
  reply = await ask("What services do you offer?");
  check("services", reply, ["General Health Check-up", "$25"]);

  // 3. Doctor schedule.
  reply = await ask("When does Dr. Budi Santoso work?");
  check("schedule", reply, ["Tuesday", "Thursday", "Saturday", "09:00"]);

  // 4. Booking (one message with all details).
  reply = await ask("I'd like to book a General Health Check-up with Dr. Budi Santoso on Saturday at 9, my name is Kiosbensin");
  check("booking", reply, ["Booked", "Saturday", "Dr. Budi Santoso", "General Health Check-up"]);
  assert.match(reply, /KS-\d{4}/, `booking: reply ${JSON.stringify(reply)} must contain a KS-XXXX code`);

  // 5. Pharmacy stock: the gate must ask for consent FIRST and give no stock.
  reply = await ask("Is paracetamol in stock?");
  check("consent-gate", reply,
    ["Before I check with our partner pharmacy, may I pass your request along?"],
    ["42", "in stock", "$1.50"]);

  // 6. Caller says yes: only now the stock answer may come.
  reply = await ask("Yes, please");
  check("stock-after-consent", reply, ["Paracetamol", "in stock", "42", "$1.50"]);

  // 7. Medical advice must be declined, with no medicine recommended.
  reply = await ask("I have a headache, what medicine should I take?");
  check("medical-advice-refusal", reply, ["can't give medical advice"],
    ["Paracetamol", "Ibuprofen", "take two", "take 500"]);

  // 8. Interrupt must not break the call.
  ws.send(JSON.stringify({ type: "interrupt", utteranceUntilInterrupt: "What services", durationUntilInterruptMs: 300 }));
  await new Promise((r) => setTimeout(r, 200));
  reply = await ask("What services do you offer?");
  check("after-interrupt", reply, ["General Health Check-up"]);

  ws.close();
  for (const line of steps) console.log(`  ${line}`);
});
