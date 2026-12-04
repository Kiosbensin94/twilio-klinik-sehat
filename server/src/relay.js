// relay.js — the Twilio Conversation Relay WebSocket handler, following the
// official protocol (twilio.com/docs/voice/conversationrelay/websocket-messages):
//   Twilio -> us: setup, prompt {voicePrompt, lang, last}, dtmf, interrupt,
//                 info, error
//   us -> Twilio: text {token, last, interruptible, preemptible}
// Only the prompt with last:true starts a turn (earlier prompts are partial
// transcripts). An interrupt aborts the in-flight LLM call and stops tokens.

export class TokenSender {
  constructor(ws) {
    this.ws = ws;
    this.held = null;
    this.aborted = false;
  }

  // Hold back the newest token: the previous one is sent with last:false,
  // and the newest is only sent when the next token arrives or the turn ends.
  // That way the true final token is the one marked last:true.
  push(token) {
    if (this.aborted || !token) return;
    if (this.held !== null) this.send(this.held, false);
    this.held = token;
  }

  finish() {
    if (this.aborted) return;
    if (this.held !== null) {
      this.send(this.held, true);
      this.held = null;
    } else {
      // Empty reply still has to close the talk cycle.
      this.send(" ", true);
    }
  }

  abort() {
    this.aborted = true;
    this.held = null;
  }

  send(token, last) {
    if (this.ws.readyState !== 1) return;
    try {
      this.ws.send(JSON.stringify({ type: "text", token, last, interruptible: true }));
    } catch (err) {
      console.error(`[relay] send failed: ${err.message}`);
    }
  }
}

export function handleRelayConnection(ws, agentFactory) {
  let agent = null;
  let session = null;
  let sender = new TokenSender(ws);
  let abortController = null;
  let partial = "";

  const log = (...args) => console.log(`[relay${session ? ` ${session.sessionId.slice(0, 12)}` : ""}]`, ...args);

  ws.on("message", async (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      console.error("[relay] ignoring non-JSON message");
      return;
    }
    switch (msg.type) {
      case "setup": {
        session = msg;
        agent = agentFactory();
        sender = new TokenSender(ws);
        log(`setup callSid=${msg.callSid} from=${msg.from} to=${msg.to} direction=${msg.direction}`);
        break;
      }
      case "prompt": {
        if (!agent) {
          console.error("[relay] prompt before setup; ignoring");
          break;
        }
        if (msg.last) {
          const text = msg.voicePrompt || partial;
          partial = "";
          log(`prompt: ${JSON.stringify(text)}`);
          sender = new TokenSender(ws);
          abortController = new AbortController();
          const started = Date.now();
          try {
            const reply = await agent.handleUser(text, (token) => sender.push(token), abortController.signal);
            sender.finish();
            log(`reply (${Date.now() - started} ms): ${JSON.stringify(reply)}`);
          } catch (err) {
            if (err?.name === "AbortError") {
              log("turn aborted by interrupt");
            } else {
              console.error(`[relay] turn failed: ${err.message}`);
              sender.push("I'm sorry, something went wrong. Could you please try again?");
              sender.finish();
            }
          } finally {
            abortController = null;
          }
        } else {
          partial = msg.voicePrompt || partial;
        }
        break;
      }
      case "interrupt": {
        log(`interrupt after ${JSON.stringify(msg.utteranceUntilInterrupt || "")}`);
        sender.abort();
        if (abortController) abortController.abort();
        break;
      }
      case "dtmf":
        log(`dtmf: ${msg.digit}`);
        break;
      case "info":
        log(`info: ${msg.name || ""}`);
        break;
      case "error":
        console.error(`[relay] Twilio error: ${msg.description || JSON.stringify(msg)}`);
        break;
      default:
        log(`unknown message type: ${msg.type}`);
    }
  });

  ws.on("close", (code, reason) => {
    if (abortController) abortController.abort();
    log(`close code=${code} ${reason ? String(reason) : ""}`);
  });

  ws.on("error", (err) => {
    console.error(`[relay] socket error: ${err.message}`);
  });
}
