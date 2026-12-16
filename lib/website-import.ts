/**
 * How the website's records become ERP records (used by `npm run website:import` now, and by the
 * website API's enquiries endpoint in phase 3). Pure: no database here.
 *
 * Website services, statuses and form labels are copied from the Auto-Cluster website
 * (src/content/services.ts, src/server/enquiries.ts, src/lib/email.ts); see WEBSITE-BACKOFFICE-MAP.md.
 */
import { createHash } from "node:crypto";

/** The website's services: label, form kind, and the ERP department (null: no department). */
export const WEBSITE_SERVICES: Record<string, { label: string; dept: string | null }> = {
  "prototype-production": { label: "Prototype production", dept: "PPF" },
  "rapid-prototyping": { label: "Rapid prototyping", dept: "RPT" },
  "environmental-testing": { label: "Environmental testing", dept: "ENV" },
  "rubber-polymer-testing": { label: "Rubber & polymer testing", dept: "RPL" },
  "metrology-cmm": { label: "Metrology & CMM", dept: "MET" },
  "ev-battery-testing": { label: "EV & battery testing", dept: "EV" },
  "venue-hire": { label: "Venue hire", dept: null },
  training: { label: "Training programs", dept: null },
  careers: { label: "Careers", dept: null },
  tenders: { label: "Tenders and procurement", dept: null },
  "incubation-centre": { label: "Incubation Centre", dept: null },
  "design-centre": { label: "Design Centre", dept: null },
  general: { label: "General enquiry", dept: null },
};

export const websiteServiceLabel = (id: string | null | undefined) => (id ? (WEBSITE_SERVICES[id]?.label ?? id) : "Website enquiry");

/** Website status → which ERP stage: by position, so renamed stages still work. */
export type StageSlot = "first" | "second" | "lastOpen" | "won" | "lost";
export const STATUS_TO_STAGE: Record<string, { slot: StageSlot; lostReason?: string }> = {
  new: { slot: "first" },
  assigned: { slot: "first" },
  contacted: { slot: "second" },
  quoted: { slot: "lastOpen" },
  won: { slot: "won" },
  lost: { slot: "lost", lostReason: "Other" },
  spam: { slot: "lost", lostReason: "Spam" },
};

/** The website form's field labels (src/lib/email.ts), used for "Website details". */
export const WEBSITE_FIELD_LABELS: Record<string, string> = {
  partName: "Part name",
  material: "Material",
  quantity: "Quantity",
  tolerance: "Tolerance",
  deliveryDate: "Delivery date needed",
  processRequested: "Technology / service",
  approxSize: "Approx. size",
  specialRequirement: "Special requirement",
  cmmReportRequired: "CMM report required",
  cadFileFormat: "CAD file format",
  sampleDescription: "Sample description",
  batchId: "Batch / identification no.",
  standardOrTest: "Standard / test",
  sampleCount: "Sample count",
  nablScope: "NABL scope required",
  sampleReturnable: "Sample returnable",
  preConditioningRequired: "Pre-conditioning required",
  conditioningParameters: "Conditioning parameters",
  witnessRequired: "Witness required",
  witnessBody: "Witnessing body",
  conformityRequired: "Conformity statement",
  applicantType: "Applicant type",
  position: "Applying for",
  education: "Education / qualification",
  // Incubation Centre registration (website form kind "incubation").
  startupCategory: "Startup category",
  sector: "Sector",
  stage: "Stage of startup",
  registrationStatus: "Registration date (or NA)",
  problemStatement: "Problem the startup addresses",
  solution: "Solution the startup provides",
  companyDetail: "Startup / company detail",
  // Design Centre enquiry (website form kind "design").
  preferredContactMethod: "Preferred contact method",
  serviceRequirements: "Service requirements",
  fileInputs: "File inputs / existing data",
  output2DFormat: "2D output format",
  output3DFormat: "3D output format",
  needsAssemblyOutputs: "Exploded view / BOM / assembly drawings",
  overallDimensions: "Overall dimensions / scale",
  manufacturingTolerances: "Manufacturing tolerances",
  units: "Units required",
  timeline: "Deadline / timeline",
  budgetRange: "Budget range",
  msmeType: "MSME / company type",
  ndaRequired: "NDA / confidentiality required",
  referralSource: "How they heard about us",
};
export const APPLICANT_TYPES: Record<string, string> = { student: "Currently studying", graduate: "Fresh graduate", professional: "Working professional" };

/** The form's extra answers with the website's labels; empty answers are left out. */
export function websiteDetails(fields: Record<string, unknown> | null | undefined): Record<string, string | boolean> {
  const out: Record<string, string | boolean> = {};
  for (const [key, value] of Object.entries(fields ?? {})) {
    if (value === "" || value === null || value === undefined) continue;
    const label = WEBSITE_FIELD_LABELS[key] ?? key;
    out[label] = typeof value === "boolean" ? value : key === "applicantType" ? (APPLICANT_TYPES[String(value)] ?? String(value)) : String(value).slice(0, 2000);
  }
  return out;
}

/** The website's enquiry record (src/server/enquiries.ts EnquiryRecord), as stored in enquiries.json. */
export interface WebsiteEnquiry {
  id: string;
  createdAt: string;
  referenceCode: string;
  serviceId: string;
  kind?: string;
  name: string;
  company?: string;
  companyAddress?: string;
  gstin?: string;
  companyType?: string;
  email: string;
  phone: string;
  subject?: string;
  message: string;
  consentAt?: string;
  fields?: Record<string, string | boolean>;
  cadFileToken?: string | null;
  resumeFileToken?: string | null;
  /** Incubation Centre registration: the pitch deck. */
  pptFileToken?: string | null;
  status?: string;
  source?: string | null;
}

export interface MappedEnquiry {
  ref: string;
  topic: string;
  title: string;
  companyName: string;
  contactName: string;
  phone: string | null;
  email: string | null;
  city: string | null;
  category: "MSME" | "OEM" | null;
  isMcciaMember: boolean;
  dept: string | null;
  notes: string;
  details: Record<string, string | boolean>;
  consentAt: Date | null;
  cameFrom: string | null;
  createdAt: Date;
  stage: { slot: StageSlot; lostReason?: string };
  attachments: { token: string; label: string }[];
  gstin: string | null;
}

const clip = (s: string | null | undefined, n: number) => (s ?? "").trim().replace(/\s+/g, " ").slice(0, n);
const validDate = (s: string | null | undefined) => {
  const d = s ? new Date(s) : null;
  return d && !Number.isNaN(d.getTime()) ? d : null;
};

/** One website enquiry → what the ERP saves. */
export function mapWebsiteEnquiry(e: WebsiteEnquiry, now: Date): MappedEnquiry {
  const service = WEBSITE_SERVICES[e.serviceId];
  const label = websiteServiceLabel(e.serviceId);
  const company = clip(e.company, 160);
  const subject = clip(e.subject, 150);
  const addressNote = clip(e.companyAddress, 300);
  const notes = [clip(e.message, 4000), addressNote ? `Company address: ${addressNote}` : ""].filter(Boolean).join("\n\n");
  const details = websiteDetails(e.fields);
  if (e.companyType) details["Type of company"] = e.companyType === "MCCIA" ? "MCCIA member" : e.companyType === "OEM" ? "OEM / Tier 1-2" : e.companyType;
  return {
    ref: e.referenceCode,
    topic: e.serviceId,
    title: subject || `${label}${company ? ` for ${company}` : ""}`.slice(0, 150),
    companyName: company || clip(e.name, 120),
    contactName: clip(e.name, 120) || "Website visitor",
    phone: clip(e.phone, 30) || null,
    email: clip(e.email, 200) || null,
    city: null,
    category: e.companyType === "MSME" ? "MSME" : e.companyType === "OEM" ? "OEM" : null,
    isMcciaMember: e.companyType === "MCCIA",
    dept: service?.dept ?? null,
    notes,
    details,
    consentAt: validDate(e.consentAt),
    cameFrom: clip(e.source, 500) || null,
    createdAt: validDate(e.createdAt) ?? now,
    stage: STATUS_TO_STAGE[e.status ?? "new"] ?? STATUS_TO_STAGE.new,
    attachments: [
      ...(e.cadFileToken ? [{ token: e.cadFileToken, label: "Drawing / CAD file" }] : []),
      ...(e.resumeFileToken ? [{ token: e.resumeFileToken, label: "Résumé" }] : []),
      ...(e.pptFileToken ? [{ token: e.pptFileToken, label: "Pitch deck" }] : []),
    ],
    gstin: /^\d{2}[A-Z]{5}\d{4}[A-Z]\dZ[A-Z\d]$/.test((e.gstin ?? "").toUpperCase()) ? e.gstin!.toUpperCase() : null,
  };
}

// ---- The old website's hall bookings (bookings.json) → Venue hire enquiries ----------------------

/** The old website's booking record (src/server/bookings.ts Booking), as stored in bookings.json: only what is read here. */
export interface WebsiteBooking {
  id?: string;
  createdAt?: string;
  referenceCode?: string;
  hallSlug?: string;
  hallId?: string;
  date?: string;
  startTime?: string | null;
  endTime?: string | null;
  tierLabel?: string | null;
  company?: { name?: string; gstin?: string; address?: string; state?: string; pincode?: string };
  contact?: { name?: string; email?: string; phone?: string };
  event?: { name?: string; description?: string };
  dailySchedule?: { date: string; startTime: string; endTime: string }[] | null;
  expoType?: string;
  amount?: number;
  totalAmount?: number;
  amountPaid?: number;
  status?: string;
  paymentStatus?: string;
  bookingType?: string;
  holdExpiresAt?: string;
  pencilExpiresAt?: string | null;
  eventStartDate?: string;
  eventEndDate?: string;
  blockedStartDate?: string;
  blockedEndDate?: string;
  payments?: { purpose?: string; amount?: number; razorpayPaymentId?: string; paidAt?: string }[];
}

const BOOKING_STATUS_LABELS: Record<string, string> = {
  "pending-payment": "Waiting for payment",
  pencil: "Pencil booking (dates held)",
  confirmed: "Confirmed",
  released: "Released (another booking took the dates)",
  expired: "Expired",
  cancelled: "Cancelled",
  failed: "Payment failed",
};
const rupees = (n: unknown) => (typeof n === "number" && Number.isFinite(n) ? `₹${n.toLocaleString("en-IN")}` : "");

/**
 * One old-website hall booking as a website enquiry on the "venue-hire" topic, so it lands in the CRM like any
 * enquiry (same reference, same routing). Paid and confirmed: won. Waiting for payment past its hold, released,
 * expired, cancelled or failed: lost. Pencil or still within its hold: new. Nothing is put on the venue calendar.
 */
export function bookingAsEnquiry(b: WebsiteBooking, hallNames: Record<string, string>, now: Date): WebsiteEnquiry {
  const hall = hallNames[b.hallSlug ?? ""] ?? hallNames[b.hallId ?? ""] ?? b.hallSlug ?? "Hall";
  const from = b.eventStartDate ?? b.date ?? "";
  const to = b.eventEndDate ?? b.date ?? "";
  const dates = from && to && from !== to ? `${from} to ${to}` : from;
  const hours = b.startTime && b.endTime ? `${b.startTime}–${b.endTime}` : "";
  const st = b.status ?? "";
  const holdOver = st === "pending-payment" && b.holdExpiresAt && Date.parse(b.holdExpiresAt) < now.getTime();
  const status = st === "confirmed" ? "won" : ["released", "expired", "cancelled", "failed"].includes(st) || holdOver ? "lost" : "new";
  const addr = [b.company?.address, b.company?.state, b.company?.pincode].filter(Boolean).join(", ");
  const fields: Record<string, string | boolean> = {
    "Hall": hall,
    "Event dates": dates,
    ...(hours ? { "Hours": hours } : {}),
    ...(b.blockedStartDate && b.blockedEndDate && (b.blockedStartDate !== from || b.blockedEndDate !== to) ? { "Dates blocked (with set-up)": `${b.blockedStartDate} to ${b.blockedEndDate}` } : {}),
    ...(b.tierLabel ? { "Rate": b.tierLabel } : {}),
    ...(b.expoType ? { "Event type": b.expoType } : {}),
    "Booking type": b.bookingType === "pencil" ? "Pencil booking" : "Confirmed booking",
    "Booking status on the website": BOOKING_STATUS_LABELS[st] ?? st,
    ...(rupees(b.totalAmount ?? b.amount) ? { "Total (with GST)": rupees(b.totalAmount ?? b.amount) } : {}),
    ...(rupees(b.amountPaid) ? { "Paid": rupees(b.amountPaid) } : {}),
    ...((b.payments ?? []).length ? { "Payments (Razorpay)": (b.payments ?? []).map((p) => `${rupees(p.amount)} ${p.purpose ?? ""} ${p.razorpayPaymentId ?? ""} ${p.paidAt?.slice(0, 10) ?? ""}`.replace(/\s+/g, " ").trim()).join("; ") } : {}),
    ...(b.pencilExpiresAt ? { "Pencil hold until": b.pencilExpiresAt } : {}),
    ...((b.dailySchedule ?? []).length ? { "Daily schedule": (b.dailySchedule ?? []).map((d) => `${d.date} ${d.startTime}–${d.endTime}`).join("; ") } : {}),
  };
  return {
    id: b.id ?? b.referenceCode ?? "",
    createdAt: b.createdAt ?? now.toISOString(),
    referenceCode: b.referenceCode ?? "",
    serviceId: "venue-hire",
    kind: "venue",
    name: b.contact?.name ?? "",
    company: b.company?.name ?? "",
    companyAddress: addr,
    gstin: b.company?.gstin ?? "",
    email: b.contact?.email ?? "",
    phone: b.contact?.phone ?? "",
    subject: `Hall booking: ${hall}${dates ? `, ${dates}` : ""}${b.event?.name ? ` (${b.event.name})` : ""}`.slice(0, 150),
    message: [b.event?.name ? `Event: ${b.event.name}` : "", b.event?.description ?? ""].filter(Boolean).join("\n\n") || "Hall booking made on the old website.",
    fields,
    status,
  };
}

// ---- The old Google Form export (CSV) -------------------------------------------------------------

/** Splits CSV text into rows (quotes, doubled quotes and line breaks inside quotes handled). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const src = text.replace(/^﻿/, "");
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += ch;
  }
  if (cell !== "" || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ""));
}

/** Google Form header names (and common variants) for each field. */
const FORM_COLUMNS: Record<string, string[]> = {
  timestamp: ["timestamp"],
  name: ["name", "full name", "your name"],
  company: ["company", "company name", "organisation", "organization"],
  email: ["email address", "email", "e-mail"],
  phone: ["phone number", "phone", "mobile", "mobile number", "contact number"],
  message: ["message", "your message", "enquiry", "requirement", "details"],
};

/** Google Form dates are like "21/11/2025 14:05:33" (India time). */
function formDate(s: string): Date | null {
  const m = s.trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
  if (!m) return validDate(s);
  const [, d, mo, y, h = "0", mi = "0", se = "0"] = m;
  const iso = `${y}-${mo.padStart(2, "0")}-${d.padStart(2, "0")}T${h.padStart(2, "0")}:${mi}:${se.padStart(2, "0")}+05:30`;
  return validDate(iso);
}

/** Google Form rows → website-shaped enquiries (reference "GF-…" from the row itself, so a second run finds them). */
export function googleFormEnquiries(text: string): { enquiries: WebsiteEnquiry[]; skipped: number; missingColumns: string[] } {
  const [header = [], ...rows] = parseCsv(text);
  const norm = header.map((h) => h.trim().toLowerCase());
  const col = Object.fromEntries(Object.entries(FORM_COLUMNS).map(([k, names]) => [k, norm.findIndex((h) => names.includes(h))]));
  const missingColumns = ["name", "email", "message"].filter((k) => col[k] < 0);
  if (missingColumns.length) return { enquiries: [], skipped: rows.length, missingColumns };
  let skipped = 0;
  const enquiries: WebsiteEnquiry[] = [];
  for (const r of rows) {
    const get = (k: string) => (col[k] >= 0 ? (r[col[k]] ?? "").trim() : "");
    if (!get("name") && !get("email")) {
      skipped++;
      continue;
    }
    const when = formDate(get("timestamp"));
    const ref = `GF-${createHash("sha256").update([get("timestamp"), get("email"), get("message")].join("|")).digest("hex").slice(0, 10).toUpperCase()}`;
    enquiries.push({
      id: ref,
      createdAt: when ? when.toISOString() : "",
      referenceCode: ref,
      serviceId: "general",
      name: get("name"),
      company: get("company"),
      email: get("email"),
      phone: get("phone"),
      message: get("message") || "(no message)",
      status: "new",
      source: "Google Form (before the new website)",
    });
  }
  return { enquiries, skipped, missingColumns };
}
