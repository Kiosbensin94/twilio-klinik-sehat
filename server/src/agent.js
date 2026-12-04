// agent.js — one conversation per call: the LLM (or the deterministic mock)
// drives the talk, while the server executes tools against the fictional
// data. The pharmacy consent gate is enforced HERE, in code, not just in
// the prompt: check_stock refuses until the caller has clearly said yes.

import {
  SERVICES, DOCTORS, MEDICINES, WEEKDAYS,
  findService, findDoctor, findServiceByName, findDoctorByName,
  findMedicines, resolveDay, BookingStore,
} from "./data.js";
import { buildSystemPrompt, DECLINE_MEDICAL_ADVICE, CONSENT_QUESTION } from "./prompt.js";
import { OtariClient } from "./llm.js";

export const GREETING =
  "Hello, this is Klinik Sehat. I can answer questions about our services and doctor schedules, book an appointment for you, and check medicine stock at our partner pharmacy. How can I help you today?";

export const FALLBACK_REPLY =
  "I can help with our services, doctor schedules, bookings, and medicine stock. What would you like to do?";

export const TOOLS = [
  {
    type: "function",
    function: {
      name: "get_services",
      description: "List the clinic's services with fees and durations.",
      parameters: { type: "object", properties: {}, required: [] },
    },
  },
  {
    type: "function",
    function: {
      name: "get_doctor_schedule",
      description: "Get a doctor's working days and hours. Give the doctor's name, or leave it empty for all doctors.",
      parameters: {
        type: "object",
        properties: { doctor: { type: "string", description: "Doctor's name, for example 'Dr. Budi Santoso'" } },
        required: [],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "book_appointment",
      description: "Book a demo appointment. The date must be YYYY-MM-DD within the next 14 days, the time HH:MM in a 30-minute slot inside the doctor's session hours, and the doctor must offer the service.",
      parameters: {
        type: "object",
        properties: {
          serviceId: { type: "string", description: "Service id, for example 'general-checkup'" },
          doctorId: { type: "string", description: "Doctor id, for example 'budi-santoso'" },
          date: { type: "string", description: "Date as YYYY-MM-DD" },
          time: { type: "string", description: "Time as HH:MM, for example '09:00'" },
          name: { type: "string", description: "The caller's name" },
        },
        required: ["serviceId", "doctorId", "date", "time", "name"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "check_stock",
      description: "Check medicine stock at the partner pharmacy Apotek Sehat. You MUST have asked the caller for permission first and received a clear yes; pass callerConsented true only then.",
      parameters: {
        type: "object",
        properties: {
          medicine: { type: "string", description: "Medicine name, for example 'Paracetamol 500 mg'" },
          callerConsented: { type: "boolean", description: "True only when the caller clearly agreed to the pharmacy check" },
        },
        required: ["medicine", "callerConsented"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_booking",
      description: "Look up a booking by its reference code and the caller's name.",
      parameters: {
        type: "object",
        properties: {
          code: { type: "string", description: "Booking code, for example 'KS-0001'" },
          name: { type: "string", description: "The caller's name" },
        },
        required: ["code", "name"],
      },
    },
  },
];

/**
 * Execute one tool call against the store. `state` carries the call's
 * consent state. Returns a plain object that becomes the tool result.
 */
export function executeTool(store, state, name, args) {
  switch (name) {
    case "get_services":
      return {
        ok: true,
        services: SERVICES.map((s) => ({ id: s.id, name: s.name, durationMin: s.durationMin, fee: s.fee, specialties: s.specialties })),
      };
    case "get_doctor_schedule": {
      const doctor = args.doctor ? findDoctorByName(args.doctor) : null;
      const list = doctor ? [doctor] : DOCTORS;
      return {
        ok: true,
        doctors: list.map((d) => ({
          id: d.id, name: d.name, specialty: d.specialty,
          sessions: d.sessions.map((s) => ({ days: s.days.map((n) => WEEKDAYS[n]), hours: `${s.start} to ${s.end}` })),
        })),
      };
    }
    case "book_appointment": {
      const result = store.book(args);
      if (!result.ok) return { ok: false, reason: result.reason };
      return { ok: true, booking: result.booking };
    }
    case "check_stock": {
      // THE GATE: no stock lookup until the caller clearly agreed.
      if (state.pharmacyConsent !== "granted" && args.callerConsented !== true) {
        return {
          ok: false,
          error: "CONSENT_REQUIRED",
          reason: `You have not asked the caller for permission yet. Ask them now: "${CONSENT_QUESTION}" and wait for their answer. Only call this tool again with callerConsented set to true after they clearly say yes.`,
        };
      }
      state.pharmacyConsent = "granted";
      const matches = findMedicines(args.medicine);
      return {
        ok: true,
        query: args.medicine,
        matches: matches.map((m) => ({
          id: m.id, name: m.name, form: m.form, price: m.price,
          inStock: m.stock > 0, stock: m.stock, prescriptionRequired: m.prescriptionRequired,
        })),
      };
    }
    case "get_booking": {
      const result = store.getBooking(args.code, args.name);
      if (!result.ok) return { ok: false, reason: result.reason };
      return { ok: true, booking: result.booking };
    }
    default:
      return { ok: false, reason: `Unknown tool "${name}".` };
  }
}

const MEDICAL_ADVICE = [
  /what (medicine|drug|pill|tablet) should i (take|use|buy)/,
  /what should i take/,
  /i (have|feel|got) (a |an )?(headache|fever|cough|pain|cold|flu|sore|rash|nausea|dizz)/,
  /dosage|dose|how (much|many).* (take|drink)/,
  /is it safe to take/,
  /can i take .* (for|if|when)/,
  /what.* (treat| cure| help).* (headache|fever|cough|pain|cold|flu)/,
  /should i take/,
];

const YES = /^(yes|yeah|yep|sure|ok|okay|please|go ahead|yes please|that'?s fine|fine)\b/;
const NO = /^(no|nope|not really|don'?t|do not|never mind)\b/;

function parseTime(text) {
  const m = String(text).toLowerCase().match(/(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/);
  if (!m) return null;
  let hour = Number(m[1]);
  const min = m[2] ? Number(m[2]) : 0;
  if (m[3] === "pm" && hour < 12) hour += 12;
  if (m[3] === "am" && hour === 12) hour = 0;
  if (hour > 23 || min > 59) return null;
  return `${String(hour).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
}

function parseName(text) {
  const m = String(text).match(/(?:my name is|i'?m|this is|name is)\s+([A-Za-z][A-Za-z' -]{1,40})/i);
  return m ? m[1].trim().replace(/[.,]$/, "") : null;
}

/**
 * One call's conversation. `llm` is an OtariClient, or null for mock mode.
 * In mock mode the replies come from a deterministic rule router that uses
 * the same tools and the same consent gate, so the whole flow can be tested
 * without a key and without Twilio.
 */
export class Agent {
  constructor({ llm = null, store = null } = {}) {
    this.llm = llm;
    this.mock = llm === null;
    this.store = store || new BookingStore();
    const now = this.store.nowFn();
    this.today = {
      date: `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`,
      day: new Intl.DateTimeFormat("en-US", { weekday: "long", month: "short", day: "numeric", year: "numeric" }).format(now),
    };
    this.messages = [{ role: "system", content: buildSystemPrompt(this.today) }];
    this.pharmacyConsent = "unknown"; // unknown | asked | granted | declined
    this.pendingMedicine = null;
    this.bookingDraft = {};
  }

  /**
   * Handle one caller turn. onToken streams reply text for TTS.
   * Returns the full spoken reply.
   */
  async handleUser(text, onToken, signal) {
    const clean = String(text || "").trim();
    if (!clean) return "";
    this.messages.push({ role: "user", content: clean });
    if (this.mock) {
      const reply = this.mockReply(clean);
      if (reply && onToken) onToken(reply);
      if (reply) this.messages.push({ role: "assistant", content: reply });
      return reply;
    }
    return this.llmTurn(onToken, signal);
  }

  async llmTurn(onToken, signal) {
    for (let round = 0; round < 4; round++) {
      let result;
      try {
        result = await this.llm.chat({ messages: this.messages, tools: TOOLS, onToken, signal });
      } catch (err) {
        // An interrupt aborts the call: stay silent, do not speak an error.
        if (err?.name === "AbortError" || signal?.aborted) throw err;
        console.error(`[agent] LLM error: ${err.message}`);
        const reply = "I'm sorry, I'm having trouble reaching the clinic system right now. Could you please try again in a moment?";
        this.messages.push({ role: "assistant", content: reply });
        if (onToken) onToken(reply);
        return reply;
      }
      const toolCalls = result.toolCalls || [];
      if (toolCalls.length === 0) {
        const reply = result.content || "I'm sorry, I didn't catch that. Could you say it again?";
        this.messages.push({ role: "assistant", content: reply });
        return reply;
      }
      this.messages.push({ role: "assistant", content: result.content || "", tool_calls: toolCalls });
      for (const call of toolCalls) {
        let args = {};
        try { args = JSON.parse(call.function.arguments || "{}"); } catch { args = {}; }
        const output = executeTool(this.store, this, call.function.name, args);
        this.messages.push({ role: "tool", tool_call_id: call.id, name: call.function.name, content: JSON.stringify(output) });
      }
    }
    const reply = "Let me check that for you — could you say that once more?";
    this.messages.push({ role: "assistant", content: reply });
    if (onToken) onToken(reply);
    return reply;
  }

  // -- Mock mode: a deterministic router over the same tools and gate. --

  mockReply(text) {
    const lower = text.toLowerCase();

    // The caller answered the consent question.
    if (this.pharmacyConsent === "asked" && this.pendingMedicine) {
      if (YES.test(lower)) {
        const out = executeTool(this.store, this, "check_stock", { medicine: this.pendingMedicine, callerConsented: true });
        const medicine = this.pendingMedicine;
        this.pendingMedicine = null;
        return this.stockAnswer(medicine, out);
      }
      if (NO.test(lower)) {
        this.pharmacyConsent = "declined";
        this.pendingMedicine = null;
        return "No problem, I won't check with the pharmacy. Is there anything else I can help with?";
      }
    }

    if (MEDICAL_ADVICE.some((re) => re.test(lower))) return DECLINE_MEDICAL_ADVICE;

    if (/^(hello|hi|hey|good (morning|afternoon|evening))\b/.test(lower) && lower.length < 30) return GREETING;

    if (/thank|that'?s all|bye|goodbye/.test(lower)) {
      return "You're welcome. Thank you for calling Klinik Sehat. Goodbye!";
    }

    if (/booking code|my booking|look ?up|check my/.test(lower)) {
      const code = (text.match(/KS-\d{4}/i) || [])[0];
      const name = parseName(text);
      if (!code || !name) return "To look up your booking, please tell me your booking code, for example KS-0001, and your name.";
      const out = executeTool(this.store, this, "get_booking", { code, name });
      if (!out.ok) return `I'm sorry, ${out.reason}`;
      const b = out.booking;
      return `Your booking ${b.code} is confirmed: ${b.service} with ${b.doctor}, ${b.day} at ${b.time}, ${b.fee}, booked for ${b.name}.`;
    }

    // Booking before services/schedule: "book a Dental Check-up" must book,
    // not list services.
    if (/book|appointment|reserve/.test(lower)) return this.mockBooking(lower, text);

    // Medicine stock: deliberately call the tool WITHOUT consent first, so
    // the test proves the gate blocks the lookup until the caller agrees.
    const shortName = (name) => name.toLowerCase().replace(/\s+\d+(\.\d+)?\s*(mg|mcg|ml|g|%)/, "").trim();
    const medicineHit = MEDICINES.find((m) => lower.includes(shortName(m.name)));
    if (medicineHit || /stock|in stock|available/.test(lower)) {
      const wanted = medicineHit ? medicineHit.name : (lower.match(/paracetamol|amoxicillin|vitamin c|cetirizine|ibuprofen|antacid|oral rehydration|salbutamol|cough syrup|multivitamin|chlorpheniramine|hydrocortisone/i)?.[0] || "medicine");
      const out = executeTool(this.store, this, "check_stock", { medicine: wanted, callerConsented: false });
      if (out.error === "CONSENT_REQUIRED") {
        this.pharmacyConsent = "asked";
        this.pendingMedicine = wanted;
        return CONSENT_QUESTION;
      }
      return this.stockAnswer(wanted, out);
    }

    if (/service|what do you (offer|do|have)|check-up|checkup|screening|vaccin|lab|dental|children/.test(lower)) {
      const out = executeTool(this.store, this, "get_services", {});
      const lines = out.services.map((s) => `${s.name}, ${s.fee}`).join("; ");
      return `We offer: ${lines}. Which one would you like to know more about, or would you like to book one?`;
    }

    if (/doctor|schedule|when does|what time|available|work/.test(lower)) {
      const doctor = findDoctorByName(text);
      const out = executeTool(this.store, this, "get_doctor_schedule", { doctor: doctor ? doctor.name : "" });
      const lines = out.doctors.map((d) => `${d.name}, ${d.specialty}, works ${d.sessions.map((s) => `${s.days.join(", ")} from ${s.hours}`).join("; ")}`).join(". ");
      return `${lines}. Would you like to book an appointment?`;
    }

    return FALLBACK_REPLY;
  }

  mockBooking(lower, text) {
    const draft = this.bookingDraft;
    const service = findServiceByName(text);
    if (service) draft.serviceId = service.id;
    const doctor = findDoctorByName(text);
    if (doctor) draft.doctorId = doctor.id;
    const day = resolveDay(text, this.store.nowFn());
    if (day) draft.date = day;
    const time = parseTime(text);
    if (time) draft.time = time;
    const name = parseName(text);
    if (name) draft.name = name;

    const missing = [];
    if (!draft.serviceId) missing.push("which service");
    if (!draft.doctorId) missing.push("which doctor");
    if (!draft.date) missing.push("which day");
    if (!draft.time) missing.push("what time");
    if (!draft.name) missing.push("your name");
    if (missing.length) {
      return `Sure, I can book that for you. Could you tell me ${missing.join(", ")}?`;
    }
    const out = executeTool(this.store, this, "book_appointment", {
      serviceId: draft.serviceId, doctorId: draft.doctorId, date: draft.date, time: draft.time, name: draft.name,
    });
    if (!out.ok) {
      // The draft stays, so the caller can fix the refused detail.
      return `I'm sorry, ${out.reason}`;
    }
    this.bookingDraft = {};
    const b = out.booking;
    return `Booked. Your appointment is ${b.service} with ${b.doctor} on ${b.day} at ${b.time}, ${b.fee}. Your booking code is ${b.code}. Please keep that code safe. Is there anything else I can help with?`;
  }

  stockAnswer(medicine, out) {
    if (!out.ok) return `I'm sorry, I couldn't check that right now. ${out.reason || ""}`.trim();
    if (!out.matches.length) return `I couldn't find a medicine called "${medicine}" at our partner pharmacy.`;
    const m = out.matches[0];
    const rx = m.prescriptionRequired ? " A prescription is required for this one." : "";
    if (!m.inStock) return `${m.name}, ${m.form}, is currently out of stock at Apotek Sehat.${rx}`;
    return `Yes, ${m.name}, ${m.form}, is in stock at Apotek Sehat: ${m.stock} available, ${m.price}.${rx} It is ready for pickup.`;
  }
}
