// data.js — the fictional clinic and pharmacy data, copied exactly from the
// Cognizant project (klinik-sehat + apotek-sehat). Demo data only: no real
// people, prices, or stock. The booking rules mirror the Cognizant site:
// 30-minute slots inside a doctor's session hours, bookable today through
// 13 days ahead, service must match the doctor's specialty.

export const SERVICES = [
  { id: "general-checkup", name: "General Health Check-up", durationMin: 30, feeCents: 2500, fee: "$25.00", specialties: ["General Practice"], description: "A routine check of blood pressure, heart rate, weight and general health with a general practitioner." },
  { id: "dental-check", name: "Dental Check-up", durationMin: 30, feeCents: 3000, fee: "$30.00", specialties: ["Dentistry"], description: "Teeth and gum check, cleaning advice and a treatment plan with a dentist." },
  { id: "vaccination", name: "Vaccination Service", durationMin: 20, feeCents: 1500, fee: "$15.00", specialties: ["General Practice", "Pediatrics"], description: "Routine vaccinations for children and adults, with a vaccination record." },
  { id: "lab-test", name: "Laboratory Test", durationMin: 15, feeCents: 2000, fee: "$20.00", specialties: ["General Practice", "Dentistry", "Pediatrics"], description: "Blood and urine tests ordered during a visit. Results are given in person, never by chat." },
  { id: "pediatric-check", name: "Children's Health Check", durationMin: 30, feeCents: 2500, fee: "$25.00", specialties: ["Pediatrics"], description: "Growth, development and immunisation check for children with a paediatrician." },
  { id: "health-screening", name: "Full Health Screening", durationMin: 60, feeCents: 8000, fee: "$80.00", specialties: ["General Practice"], description: "A full screening: blood tests, heart check, vision and hearing, with a written summary." },
];

// Sessions list weekday numbers (0 Sunday .. 6 Saturday) with hours.
export const DOCTORS = [
  { id: "anita-rahma", name: "Dr. Anita Rahma", specialty: "General Practice", sessions: [{ days: [1, 3, 5], start: "09:00", end: "12:00" }] },
  { id: "budi-santoso", name: "Dr. Budi Santoso", specialty: "General Practice", sessions: [{ days: [2, 4, 6], start: "09:00", end: "12:00" }] },
  { id: "sari-wulandari", name: "Dr. Sari Wulandari", specialty: "Dentistry", sessions: [{ days: [1, 2, 4], start: "13:00", end: "16:00" }] },
  { id: "dewi-lestari", name: "Dr. Dewi Lestari", specialty: "Pediatrics", sessions: [{ days: [3, 5, 6], start: "09:00", end: "12:00" }] },
];

export const MEDICINES = [
  { id: "paracetamol-500", name: "Paracetamol 500 mg", form: "10 tablets", category: "Pain & Fever", price: "$1.50", stock: 42, prescriptionRequired: false },
  { id: "amoxicillin-250", name: "Amoxicillin 250 mg", form: "10 capsules", category: "Antibiotics", price: "$3.20", stock: 18, prescriptionRequired: true },
  { id: "vitamin-c-1000", name: "Vitamin C 1000 mg", form: "10 tablets", category: "Vitamins & Supplements", price: "$2.80", stock: 0, prescriptionRequired: false },
  { id: "cetirizine-10", name: "Cetirizine 10 mg", form: "10 tablets", category: "Allergy", price: "$2.10", stock: 25, prescriptionRequired: false },
  { id: "ibuprofen-400", name: "Ibuprofen 400 mg", form: "10 tablets", category: "Pain & Fever", price: "$1.90", stock: 33, prescriptionRequired: false },
  { id: "antacid", name: "Antacid chewable", form: "20 tablets", category: "Digestive", price: "$2.40", stock: 12, prescriptionRequired: false },
  { id: "ors", name: "Oral Rehydration Salts", form: "5 sachets", category: "First Aid", price: "$1.20", stock: 57, prescriptionRequired: false },
  { id: "salbutamol-inhaler", name: "Salbutamol Inhaler 100 mcg", form: "1 inhaler", category: "Respiratory", price: "$4.50", stock: 8, prescriptionRequired: true },
  { id: "cough-syrup", name: "Cough Syrup 100 ml", form: "1 bottle", category: "Respiratory", price: "$2.90", stock: 0, prescriptionRequired: false },
  { id: "multivitamin", name: "Multivitamin", form: "30 tablets", category: "Vitamins & Supplements", price: "$5.00", stock: 21, prescriptionRequired: false },
  { id: "chlorpheniramine-4", name: "Chlorpheniramine 4 mg", form: "10 tablets", category: "Allergy", price: "$1.40", stock: 15, prescriptionRequired: false },
  { id: "hydrocortisone-cream", name: "Hydrocortisone Cream 1%", form: "15 g tube", category: "First Aid", price: "$2.60", stock: 9, prescriptionRequired: false },
];

export const BOOKABLE_DAYS = 14;
export const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export function findService(id) {
  return SERVICES.find((s) => s.id === id) || null;
}

export function findDoctor(id) {
  return DOCTORS.find((d) => d.id === id) || null;
}

export function findDoctorByName(text) {
  const lower = String(text || "").toLowerCase();
  if (!lower) return null;
  // Match the full name ("dr. budi santoso") or any distinctive name part.
  return DOCTORS.find((d) => {
    const parts = d.name.toLowerCase().replace(/^dr\.\s*/, "").split(" ");
    return lower.includes(d.name.toLowerCase()) || parts.some((p) => p.length > 3 && lower.includes(p));
  }) || null;
}

export function findServiceByName(text) {
  const needle = String(text || "").trim().toLowerCase();
  if (!needle) return null;
  // Longest match wins, so "full health screening" beats "health check-up".
  let best = null;
  for (const s of SERVICES) {
    if (needle.includes(s.name.toLowerCase()) && (!best || s.name.length > best.name.length)) best = s;
  }
  return best;
}

export function findMedicines(query) {
  const needle = String(query || "").trim().toLowerCase();
  if (!needle) return [];
  return MEDICINES.filter((m) => m.id === needle || m.name.toLowerCase().includes(needle));
}

function dateString(date) {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

function parseDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const parts = value.split("-");
  const date = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
  return dateString(date) === value ? date : null;
}

function dayName(value) {
  const date = parseDate(value);
  if (!date) return value;
  return new Intl.DateTimeFormat("en-US", { weekday: "long", month: "short", day: "numeric", year: "numeric" }).format(date);
}

function minutes(time) {
  const parts = time.split(":");
  return Number(parts[0]) * 60 + Number(parts[1]);
}

function clock(at) {
  return `${String(Math.floor(at / 60)).padStart(2, "0")}:${String(at % 60).padStart(2, "0")}`;
}

/** Next date (from today) whose weekday matches `weekday` (0–6). Today counts. */
export function nextWeekday(weekday, from = new Date()) {
  const date = new Date(from.getFullYear(), from.getMonth(), from.getDate());
  while (date.getDay() !== weekday) date.setDate(date.getDate() + 1);
  return dateString(date);
}

/** Resolve a weekday name ("Saturday", "next Tuesday") to a YYYY-MM-DD date. */
export function resolveDay(text, from = new Date()) {
  const lower = String(text || "").toLowerCase();
  const idx = WEEKDAYS.findIndex((d) => lower.includes(d.toLowerCase()));
  if (idx < 0) return null;
  const date = new Date(from.getFullYear(), from.getMonth(), from.getDate());
  if (lower.includes("next")) date.setDate(date.getDate() + 1);
  while (date.getDay() !== idx) date.setDate(date.getDate() + 1);
  return dateString(date);
}

/**
 * In-memory bookings for this server process (same as the Cognizant demo:
 * bookings live only while the server runs). Codes are KS-0001, KS-0002, ...
 */
export class BookingStore {
  constructor(nowFn = () => new Date()) {
    this.nowFn = nowFn;
    this.bookings = [];
    this.seq = 0;
  }

  today() {
    return dateString(this.nowFn());
  }

  slotsFor(doctorId, date) {
    const doctor = findDoctor(doctorId);
    const day = parseDate(date);
    if (!doctor || !day) return null;
    const weekday = day.getDay();
    for (const session of doctor.sessions) {
      if (!session.days.includes(weekday)) continue;
      const slots = [];
      for (let at = minutes(session.start); at + 30 <= minutes(session.end); at += 30) {
        const time = clock(at);
        slots.push({ time, available: !this.slotTaken(doctorId, date, time) });
      }
      return slots;
    }
    return null;
  }

  slotTaken(doctorId, date, time) {
    return this.bookings.some((b) => b.status === "confirmed" && b.doctorId === doctorId && b.date === date && b.time === time);
  }

  checkBooking(args) {
    const service = findService(args.serviceId);
    if (!service) return { ok: false, reason: `The clinic has no service with the id "${args.serviceId}".` };
    const doctor = findDoctor(args.doctorId);
    if (!doctor) return { ok: false, reason: `The clinic has no doctor with the id "${args.doctorId}".` };
    if (!service.specialties.includes(doctor.specialty)) {
      return { ok: false, reason: `${doctor.name} is a ${doctor.specialty} doctor and does not offer ${service.name}.` };
    }
    const date = parseDate(args.date);
    if (!date) return { ok: false, reason: "Give the date as YYYY-MM-DD, such as 2026-12-07." };
    const today = this.today();
    const last = dateString(new Date(this.nowFn().getFullYear(), this.nowFn().getMonth(), this.nowFn().getDate() + BOOKABLE_DAYS - 1));
    if (args.date < today) return { ok: false, reason: "That date is in the past. Pick today or a later date." };
    if (args.date > last) return { ok: false, reason: `Bookings open only until ${last}. Pick an earlier date.` };
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(args.time || "")) return { ok: false, reason: "Give the time as HH:MM, such as 09:30." };
    const slots = this.slotsFor(args.doctorId, args.date);
    if (slots === null) return { ok: false, reason: `${doctor.name} does not work on ${dayName(args.date)}.` };
    const slot = slots.find((s) => s.time === args.time);
    if (!slot) return { ok: false, reason: `${doctor.name} has no ${args.time} slot on ${dayName(args.date)}.` };
    if (!slot.available) return { ok: false, reason: `The ${args.time} slot with ${doctor.name} on ${dayName(args.date)} is already booked. Pick another time.` };
    const name = String(args.name || "").trim();
    if (!name) return { ok: false, reason: "Give your name for the booking." };
    return { ok: true, service: service.name, doctor: doctor.name, date: args.date, day: dayName(args.date), time: args.time, fee: service.fee, name };
  }

  book(args) {
    const checked = this.checkBooking(args);
    if (!checked.ok) return checked;
    this.seq += 1;
    const booking = {
      code: `KS-${String(this.seq).padStart(4, "0")}`,
      serviceId: args.serviceId,
      service: checked.service,
      doctorId: args.doctorId,
      doctor: checked.doctor,
      date: args.date,
      day: checked.day,
      time: args.time,
      fee: checked.fee,
      name: checked.name,
      status: "confirmed",
    };
    this.bookings.push(booking);
    return { ok: true, booking: { ...booking } };
  }

  getBooking(code, name) {
    const wanted = String(code || "").trim().toUpperCase();
    const who = String(name || "").trim().toLowerCase();
    const booking = this.bookings.find((b) => b.code === wanted && b.name.toLowerCase() === who);
    if (!booking) return { ok: false, reason: "No booking matches that code and name." };
    return { ok: true, booking: { ...booking } };
  }
}
