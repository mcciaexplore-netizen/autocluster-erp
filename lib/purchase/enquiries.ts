/**
 * A vendor enquiry (CRM workflow, outsource case step 4): Purchase asks several vendors at once whether they can do the work of an
 * Outsource enquiry, and records each answer (feasible yes, no or partly, a price if they give one, the days, how long it holds, a file).
 * Nothing is bought, so there is no approval row. The answers are not a PCS: the PCS (approval row 13) stays the approval before a quotation
 * uses a vendor's price. Pure rules, free of database and Next.js imports.
 */
import { rupeesToPaise } from "@/lib/quotes/lines";

export const ENQUIRY_STATUSES = ["OPEN", "CLOSED", "CANCELLED"] as const;
export type EnquiryStatus = (typeof ENQUIRY_STATUSES)[number];
export const ENQUIRY_STATUS_LABEL: Record<EnquiryStatus, string> = { OPEN: "Open", CLOSED: "Closed", CANCELLED: "Cancelled" };

/** TO_SEND: waiting in the outbox (email is not connected: print the copy and send it by hand). SENT: sent, no answer yet. REPLIED: answer recorded. */
export const VENDOR_STATUSES = ["TO_SEND", "SENT", "REPLIED"] as const;
export type VendorAskStatus = (typeof VENDOR_STATUSES)[number];
export const VENDOR_STATUS_LABEL: Record<VendorAskStatus, string> = { TO_SEND: "Waiting to be sent", SENT: "Sent, no answer yet", REPLIED: "Answered" };

export const FEASIBLE = ["YES", "PARTLY", "NO"] as const;
export type Feasible = (typeof FEASIBLE)[number];
export const FEASIBLE_LABEL: Record<Feasible, string> = { YES: "Can do it", PARTLY: "Can do part of it", NO: "Cannot do it" };

/** The number people read: the enquiry number and V1, V2, ... */
export const enquiryRef = (leadNo: string, no: number) => `${leadNo}/V${no}`;

export const isEnquiryStatus = (v: unknown): v is EnquiryStatus => typeof v === "string" && (ENQUIRY_STATUSES as readonly string[]).includes(v);
export const isVendorStatus = (v: unknown): v is VendorAskStatus => typeof v === "string" && (VENDOR_STATUSES as readonly string[]).includes(v);
export const isFeasible = (v: unknown): v is Feasible => typeof v === "string" && (FEASIBLE as readonly string[]).includes(v);

export const MAX_VENDORS = 12;
export const QUESTION_MIN = 5;
export const QUESTION_MAX = 4000;
const REMARK_MAX = 1000;
const MAX_RUPEES = 100_000_000; // Rs 10 crore: a typing slip, not a real quote
const MAX_DAYS = 3650;

/** Design files that may go with one enquiry. */
export const MAX_ENQUIRY_FILES = 10;
export const TOO_MANY_FILES = `Up to ${MAX_ENQUIRY_FILES} design files can go with one enquiry.`;

export interface NewEnquiryInput {
  question: string;
  replyBy: string | null;
  vendorIds: string[];
  /** Design files already uploaded (STEP, IGES, STL, drawings). */
  fileIds?: string[];
}
export interface CleanEnquiry {
  question: string;
  replyBy: string | null;
  vendorIds: string[];
  fileIds: string[];
}

/** The text of the enquiry starts from what the customer asked for (the items of the enquiry), so Purchase edits rather than types. */
export function draftQuestion(items: readonly { description: string; quantity: string | number | null }[]): string {
  const lines = items.map((i, n) => `${n + 1}. ${i.description.trim()}${i.quantity != null && String(i.quantity).trim() !== "" ? ` (quantity: ${String(i.quantity).trim()})` : ""}`).filter((l) => l.length > 3);
  return lines.length ? `Can you do the following work? Please tell us if it is feasible, the price and the time you need.\n\n${lines.join("\n")}` : "Can you do this work? Please tell us if it is feasible, the price and the time you need.";
}

export function cleanEnquiryInput(raw: NewEnquiryInput, today: string): CleanEnquiry {
  const question = (raw.question ?? "").replace(/\r\n/g, "\n").trim();
  if (question.length < QUESTION_MIN) throw new Error("Please write what you are asking the vendors, in a few words.");
  if (question.length > QUESTION_MAX) throw new Error(`Please keep the question to ${QUESTION_MAX} characters or fewer.`);
  const vendorIds = [...new Set(raw.vendorIds ?? [])];
  if (!vendorIds.length) throw new Error("Please choose at least one vendor to ask.");
  if (vendorIds.length > MAX_VENDORS) throw new Error(`Please ask ${MAX_VENDORS} vendors or fewer in one enquiry.`);
  const replyBy = raw.replyBy ? String(raw.replyBy) : null;
  if (replyBy) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(replyBy)) throw new Error("Please choose the date you want the answer by.");
    if (replyBy < today) throw new Error("The date you want the answer by cannot be in the past.");
  }
  const fileIds = [...new Set(raw.fileIds ?? [])];
  if (fileIds.length > MAX_ENQUIRY_FILES) throw new Error(TOO_MANY_FILES);
  return { question, replyBy, vendorIds, fileIds };
}

export interface ReplyInput {
  feasible: string;
  /** Rupees as typed, empty when the vendor gave no price. */
  price: string;
  leadDays: string;
  validTill: string;
  remark: string;
  fileId: string | null;
}
export interface CleanReply {
  feasible: Feasible;
  pricePaise: number | null;
  leadDays: number | null;
  validTill: string | null;
  remark: string;
  fileId: string | null;
}

export function cleanReplyInput(raw: ReplyInput, today: string): CleanReply {
  if (!isFeasible(raw.feasible)) throw new Error("Please say whether the vendor can do the work.");
  const priceText = (raw.price ?? "").trim();
  let pricePaise: number | null = null;
  if (priceText) {
    pricePaise = rupeesToPaise(priceText);
    if (pricePaise == null || pricePaise > MAX_RUPEES * 100) throw new Error("Please write the price in rupees, like 25000 or 25,000.50.");
    if (pricePaise <= 0) throw new Error("The price must be more than 0, or leave it empty.");
  }
  const daysText = (raw.leadDays ?? "").trim();
  let leadDays: number | null = null;
  if (daysText) {
    if (!/^\d{1,4}$/.test(daysText) || Number(daysText) > MAX_DAYS) throw new Error(`Please write the days the vendor needs as a whole number, up to ${MAX_DAYS}.`);
    leadDays = Number(daysText);
  }
  const validTill = (raw.validTill ?? "").trim() || null;
  if (validTill && !/^\d{4}-\d{2}-\d{2}$/.test(validTill)) throw new Error("Please choose the date until which the price holds.");
  if (validTill && validTill < today) throw new Error("The date until which the price holds cannot be in the past.");
  const remark = (raw.remark ?? "").replace(/\r\n/g, "\n").trim();
  if (remark.length > REMARK_MAX) throw new Error(`Please keep the remark to ${REMARK_MAX} characters or fewer.`);
  if (raw.feasible === "NO" && (pricePaise != null || leadDays != null)) throw new Error("A vendor that cannot do the work has no price or days. Clear them, or change the answer.");
  return { feasible: raw.feasible, pricePaise, leadDays, validTill, remark, fileId: raw.fileId || null };
}

/** What the enquiry shows about its answers: how many vendors were asked, how many answered, how many can do it. */
/** Every vendor asked has answered, and all of them cannot do it. */
export const allSaidNo = (vendors: readonly { status: string; feasible: string | null }[]) => vendors.length > 0 && vendors.every((v) => v.status === "REPLIED" && v.feasible === "NO");

export function answerSummary(vendors: readonly { status: string; feasible: string | null }[]): { asked: number; answered: number; canDo: number } {
  return { asked: vendors.length, answered: vendors.filter((v) => v.status === "REPLIED").length, canDo: vendors.filter((v) => v.status === "REPLIED" && (v.feasible === "YES" || v.feasible === "PARTLY")).length };
}
