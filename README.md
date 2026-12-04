# Klinik Sehat lewat telepon — Twilio Voice AI Hackathon (Track 1)

Voice AI agent for a fictional clinic. A caller dials a Twilio phone number;
the agent answers questions about services and doctor schedules, books
appointments, and — with the caller's spoken permission first — checks
medicine stock at the partner pharmacy Apotek Sehat. Built with Twilio
Conversation Relay + the Otari LLM (moonshotai/kimi-k3).

- Hackathon: [Twilio Voice AI Hackathon](https://twilio.devpost.com/) (Track 1: Voice AI Agent)
- Devpost: joined 4 Dec 2026 (solo). Submission deadline: **26 Jan 2027 08:00 WIB**
- Judging: 4–16 Feb 2027 (the number must stay live). Winners: 19 Feb 2027
- Concept: the phone version of our Cognizant project
  ([Klinik Sehat + Apotek Sehat](https://devpost.com/software/klinik-sehat-apotek-sehat)) —
  same fictional data, same consent-first cross-agent call, now by voice.

## Layout

```
server/            Node.js server (no framework; only dependency: ws)
  src/server.js    HTTP: GET /health, GET/POST /twiml; WS: /relay
  src/relay.js     Conversation Relay protocol (setup/prompt/interrupt)
  src/agent.js     Conversation state, tools, pharmacy consent gate, mock agent
  src/data.js      Fictional clinic + pharmacy data, slots, booking rules
  src/llm.js       Otari client (OpenAI-compatible, SSE streaming)
  src/prompt.js    System prompt (English)
  test/conversation.test.mjs   End-to-end mock-mode test (node:test)
  package.json     npm start / npm test
  .env.example     Environment variables (no secrets in the repo)
BUILD-REPORT.md    What was built, architecture, test results, remaining work
```

## Run locally (mock mode — no key, no Twilio)

```sh
cd server
npm install
MOCK_LLM=1 npm start
# health:  http://localhost:3000/health
# twiml:   http://localhost:3000/twiml
# relay:   ws://localhost:3000/relay
npm test   # full simulated call over the real WebSocket protocol
```

Mock mode answers with a deterministic rule-based agent over the same tools
and the same consent gate as live mode, so the whole conversation can be
tested without any key and without Twilio.

## Run live (needs the Otari key)

The key is supplied at deploy time and read only from the environment. It is
never written to a file and never logged.

```sh
cd server
OTARI_API_KEY=otk_v1_us_... npm start
```

| Variable | Default | Notes |
|---|---|---|
| `PORT` | `3000` | HTTP + WebSocket port |
| `PUBLIC_WS_URL` | (derived from Host) | Public `wss://…` URL for the TwiML, e.g. `wss://klinik-sehat-voice.fly.dev` |
| `OTARI_API_KEY` | — | Required for live mode; without it the server runs in mock mode |
| `OTARI_BASE_URL` | `https://api.otari.ai/api/v1` | EU keys use `https://eu.api.otari.ai/api/v1` |
| `OTARI_MODEL` | `moonshotai/kimi-k3` | Verified working in the Cognizant demo |
| `OTARI_FALLBACK_MODEL` | `alibaba/qwen3.8-flash` | One retry on HTTP 502/503/429 (kimi-k3 502'd for an evening in Dec 2026) |
| `MOCK_LLM` | `0` | `1` forces mock mode |
| `RELAY_VOICE` | (Twilio default) | Optional Conversation Relay TTS voice |

Set `TZ=Asia/Jakarta` on the host so "today" matches the caller's day when
the agent resolves weekday names to booking dates.

## How it works (short)

1. Twilio receives the call and fetches `/twiml`. The server returns TwiML
   with `<ConversationRelay url="wss://<host>/relay">`.
2. Conversation Relay opens the WebSocket, sends `setup`, then sends a
   `prompt` message with the caller's transcribed speech (`last: true` when
   the turn ends). It handles speech-to-text and text-to-speech; our server
   only exchanges text.
3. The server sends the turn to the Otari LLM (with tools), streams the
   reply back as `text` tokens, and executes tools deterministically:
   `get_services`, `get_doctor_schedule`, `book_appointment`, `check_stock`,
   `get_booking`.
4. The pharmacy check is gated in code: `check_stock` refuses until the
   caller clearly agrees to the consent question ("Before I check with our
   partner pharmacy, may I pass your request along?").
5. A caller interrupt aborts the in-flight LLM call and stops the tokens.

Bookings are in-memory demo data (codes `KS-0001`, `KS-0002`, …) and reset
when the server restarts — same as the Cognizant demo. Clinic info and
booking only: the agent never gives medical advice, a diagnosis, or a
dosage.

## Deploy to Fly.io (later — not done yet)

1. Twilio account upgraded ($20 starting balance) and a US number bought.
2. `fly launch` in `server/` (Node app, no build step): set `PORT=8080`,
   secrets with `fly secrets set OTARI_API_KEY=…`, `TZ=Asia/Jakarta`, and
   `PUBLIC_WS_URL=wss://<app>.fly.dev`. One shared-cpu-1x 256 MB machine
   (~$2.19/month) with auto-stop disabled — the server must stay up through
   judging (4–16 Feb 2027).
3. In the Twilio Console, set the US number's voice webhook to
   `https://<app>.fly.dev/twiml` (HTTP POST).
4. Call the number from a phone and check the agent answers, books, and
   asks for consent before the stock check.
5. Release the number after judging ends, so the $1.15/month rental stops.

## Status

- [x] Server built, mock-mode end-to-end test passing (3/3 tests, 8/8 steps)
- [ ] Twilio upgrade ($20) + US number — waiting on the user's deposit
- [ ] Public host (Fly.io) + real Otari key at deploy time
- [ ] Live test call + demo video (<3 min) + Devpost submit
