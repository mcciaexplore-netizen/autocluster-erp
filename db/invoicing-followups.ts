/**
 * Follow-up notes on a raised tax invoice: who was called or written to about the payment, what they promised, and when to ask again.
 * They are kept in the older `follow_ups` table (the same notes the Orders & Billing screens read), against the invoice's older row.
 * Kept free of Next.js imports so scripts and tests can use it.
 */
import { desc, eq } from "drizzle-orm";
import { FOLLOW_UP_METHODS, FOLLOW_UP_NOTE_MAX, type FollowUpMethod } from "@/lib/invoicing/follow-ups";
import { todayInIndia } from "@/lib/tickets";
import type { DB, Tx } from "./client";
import { invLog } from "./invoicing-common";
import { DOC_ENTITY, lockDoc } from "./invoicing-doc-writer";
import { personName } from "./invoicing-doc-common";
import { UserFacingError } from "./quote-writer";
import { followUps } from "./schema";

export { FOLLOW_UP_METHODS, FOLLOW_UP_NOTE_MAX, type FollowUpMethod };

export interface FollowUpInput {
  method: string;
  note: string;
  /** The day the customer promised to pay, YYYY-MM-DD; empty = none. */
  promisedDate: string;
  /** The day to follow up again, YYYY-MM-DD; empty = none. */
  nextFollowUpDate: string;
}

const isDay = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;

/** What is wrong with a note, in plain words; null when it is fine. */
export function followUpProblem(i: FollowUpInput, today: string): string | null {
  if (!(i.method in FOLLOW_UP_METHODS)) return "Please choose how the customer was followed up with.";
  const note = i.note.trim();
  if (!note) return "Please write what was said.";
  if (note.length > FOLLOW_UP_NOTE_MAX) return `Please keep the note under ${FOLLOW_UP_NOTE_MAX} characters.`;
  for (const [d, what] of [[i.promisedDate, "promised date"], [i.nextFollowUpDate, "next follow-up date"]] as const) if (d && !isDay(d)) return `Please choose a valid ${what}.`;
  if (i.nextFollowUpDate && i.nextFollowUpDate < today) return "The next follow-up date cannot be in the past.";
  return null;
}

export interface FollowUpRow {
  id: string;
  method: string;
  note: string;
  promisedDate: string | null;
  nextFollowUpDate: string | null;
  createdAt: Date;
}

/** The notes of a raised tax invoice, newest first. */
export async function followUpsOf(db: DB | Tx, invoiceId: string | null): Promise<FollowUpRow[]> {
  if (!invoiceId) return [];
  return db.select({ id: followUps.id, method: followUps.method, note: followUps.note, promisedDate: followUps.promisedDate, nextFollowUpDate: followUps.nextFollowUpDate, createdAt: followUps.createdAt }).from(followUps).where(eq(followUps.invoiceId, invoiceId)).orderBy(desc(followUps.createdAt), desc(followUps.id));
}

/** Notes a follow-up on a raised tax invoice (not a cancelled one: its older row is gone). */
export async function addFollowUp(db: DB, docId: string, input: FollowUpInput, userId: string, today: string = todayInIndia()): Promise<void> {
  const problem = followUpProblem(input, today);
  if (problem) throw new UserFacingError(problem);
  await db.transaction(async (tx) => {
    const d = await lockDoc(tx, docId);
    if (d.kind !== "TAX") throw new UserFacingError("Follow-up notes are kept on a tax invoice.");
    if (d.status === "CANCELLED") throw new UserFacingError("This invoice was cancelled.");
    if (d.status !== "RAISED" || !d.invoiceId) throw new UserFacingError("Please raise the invoice first. Follow-ups are for an invoice that is waiting for payment.");
    await tx.insert(followUps).values({ invoiceId: d.invoiceId, method: input.method as FollowUpMethod, note: input.note.trim(), promisedDate: input.promisedDate || null, nextFollowUpDate: input.nextFollowUpDate || null });
    await invLog(tx, { type: DOC_ENTITY, id: docId }, "follow-up", `${await personName(tx, userId)} noted a follow-up (${FOLLOW_UP_METHODS[input.method as FollowUpMethod].toLowerCase()}) on invoice ${d.number}${input.promisedDate ? `; promised for ${input.promisedDate}` : ""}.`);
  });
}
