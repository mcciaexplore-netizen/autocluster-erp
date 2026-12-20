/**
 * Emails attached to enquiries (chosen by staff from the Outlook inbox; nothing is attached automatically). Free of Next.js imports.
 * The same email can never be attached twice: the mailbox's own message id is unique.
 */
import { actorName } from "../lib/auth/actor";
import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import type { InboxEmail } from "@/lib/crm/outlook";
import { withReason } from "@/lib/reason";
import type { DB, Tx } from "./client";
import { logLeadEvent } from "./lead-writer";
import { UserFacingError } from "./quote-writer";
import { crmLeadEmails, leads } from "./schema";

export async function attachEmailToLead(db: DB | Tx, leadId: string, e: InboxEmail) {
  return db.transaction(async (tx) => {
    const [lead] = await tx.select({ id: leads.id, leadNo: leads.leadNo }).from(leads).where(and(eq(leads.id, leadId), isNull(leads.deletedAt))).for("update");
    if (!lead) throw new UserFacingError("This enquiry could not be found. It may have been deleted.");
    const [taken] = await tx
      .select({ leadNo: leads.leadNo })
      .from(crmLeadEmails)
      .innerJoin(leads, eq(leads.id, crmLeadEmails.leadId))
      .where(eq(crmLeadEmails.messageId, e.id))
      .limit(1);
    if (taken) throw new UserFacingError(`This email is already attached to enquiry ${taken.leadNo}.`);
    const [row] = await tx
      .insert(crmLeadEmails)
      .values({
        leadId,
        messageId: e.id,
        subject: e.subject.slice(0, 300),
        fromName: e.fromName,
        fromEmail: e.fromEmail,
        receivedAt: new Date(e.receivedAt),
        body: e.body.slice(0, 20_000),
        hasAttachments: e.hasAttachments,
        webLink: e.webLink,
        attachedBy: await actorName(),
      })
      .returning();
    await logLeadEvent(tx, leadId, "EMAIL_ATTACHED", `Email attached: ${e.subject}${e.fromName ? ` (from ${e.fromName})` : ""}`, { messageId: e.id });
    return row;
  });
}

export async function removeEmailFromLead(db: DB | Tx, emailRowId: string, reason?: string) {
  return db.transaction(async (tx) => {
    const [r] = await tx.select().from(crmLeadEmails).where(eq(crmLeadEmails.id, emailRowId)).for("update");
    if (!r) throw new UserFacingError("This email could not be found.");
    await tx.delete(crmLeadEmails).where(eq(crmLeadEmails.id, emailRowId));
    await logLeadEvent(tx, r.leadId, "EMAIL_REMOVED", reason ? withReason(`Email removed from the enquiry: ${r.subject}.`, reason) : `Email removed from the enquiry: ${r.subject}`, { messageId: r.messageId });
  });
}

export const emailsOfLead = (db: DB | Tx, leadId: string) => db.select().from(crmLeadEmails).where(eq(crmLeadEmails.leadId, leadId)).orderBy(desc(crmLeadEmails.receivedAt));

/** Which of these mailbox messages are already attached, and to which enquiry (for the inbox's "Attached" label). */
export async function attachedMessages(db: DB | Tx, messageIds: string[]): Promise<Map<string, { leadId: string; leadNo: string }>> {
  if (!messageIds.length) return new Map();
  const rows = await db
    .select({ messageId: crmLeadEmails.messageId, leadId: leads.id, leadNo: leads.leadNo })
    .from(crmLeadEmails)
    .innerJoin(leads, eq(leads.id, crmLeadEmails.leadId))
    .where(inArray(crmLeadEmails.messageId, messageIds));
  return new Map(rows.map((r) => [r.messageId, { leadId: r.leadId, leadNo: r.leadNo }]));
}
