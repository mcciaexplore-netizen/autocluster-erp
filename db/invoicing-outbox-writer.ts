/**
 * The invoice outbox (Module 7): the email that goes with a raised invoice (the invoice PDF and the issued test reports of the same
 * project). Email is not connected yet, so a message WAITS here with a preview; the person downloads the files and sends them, then marks
 * it "sent". Nothing is ever sent from here. Kept free of Next.js imports so scripts and tests can use it.
 */
import { and, asc, desc, eq, isNotNull, isNull, or, sql } from "drizzle-orm";
import { checkMail, type MailInput } from "@/lib/invoicing/outbox";
import type { OutboxAttachment } from "@/lib/invoicing/types";
import type { DB, Tx } from "./client";
import { DOC_ENTITY, KIND_WORDS, lockDoc } from "./invoicing-doc-writer";
import { invLog } from "./invoicing-common";
import { personName } from "./invoicing-doc-common";
import { UserFacingError } from "./quote-writer";
import { crmCompanies, crmContactEmails, crmContacts, invoiceDocs, invoiceOutbox, labJobCards, labReports } from "./schema";

type Conn = DB | Tx;

/** The issued test reports of the document's project: the ones that can go with the invoice. */
export async function issuedReportsFor(db: Conn, projectId: string | null): Promise<{ id: string; number: string }[]> {
  if (!projectId) return [];
  return db
    .select({ id: labReports.id, number: labReports.number })
    .from(labReports)
    .innerJoin(labJobCards, eq(labJobCards.id, labReports.cardId))
    .where(and(eq(labJobCards.projectId, projectId), or(eq(labReports.status, "ISSUED"), isNotNull(labReports.issuedAmendNo))))
    .orderBy(asc(labReports.number));
}

/** Who the email goes to by default: the company's Accounts contact, else its main contact (first email). Empty when none is known. */
export async function defaultRecipient(db: Conn, companyId: string): Promise<string> {
  const rows = await db
    .select({ email: crmContactEmails.email, kind: crmContacts.kind, primary: crmContacts.isPrimary })
    .from(crmContacts)
    .innerJoin(crmContactEmails, eq(crmContactEmails.contactId, crmContacts.id))
    .where(and(eq(crmContacts.companyId, companyId), isNull(crmContacts.deletedAt)))
    .orderBy(asc(crmContactEmails.sortOrder));
  return (rows.find((r) => r.kind === "ACCOUNTS") ?? rows.find((r) => r.primary) ?? rows[0])?.email ?? "";
}

/** Puts the email with a raised invoice (and the chosen issued reports) in the outbox. */
export async function queueInvoiceEmail(db: DB, docId: string, userId: string, mail: MailInput, reportIds: string[]): Promise<{ id: string }> {
  const m = checkMail(mail);
  if (!m.ok) throw new UserFacingError(m.message);
  return db.transaction(async (tx) => {
    const d = await lockDoc(tx, docId);
    if (d.status !== "RAISED") throw new UserFacingError("Only a raised document is sent to the customer.");
    const available = await issuedReportsFor(tx, d.projectId);
    const chosen = [...new Set(reportIds)];
    const bad = chosen.filter((id) => !available.some((r) => r.id === id));
    if (bad.length) throw new UserFacingError("One of the test reports is not an issued report of this project, so it cannot be sent with the invoice.");
    const attachments: OutboxAttachment[] = [
      { kind: "INVOICE", id: d.id, label: `${KIND_WORDS[d.kind] ?? "Invoice"} ${d.number}`.replace(/^./, (c) => c.toUpperCase()) },
      ...available.filter((r) => chosen.includes(r.id)).map((r) => ({ kind: "LAB_REPORT" as const, id: r.id, label: `Test report ${r.number}` })),
    ];
    const [row] = await tx.insert(invoiceOutbox).values({ docId: d.id, toEmail: m.value.toEmail, subject: m.value.subject, body: m.value.body, attachments, createdBy: userId }).returning({ id: invoiceOutbox.id });
    await invLog(tx, { type: DOC_ENTITY, id: d.id }, "email queued", `${await personName(tx, userId)} put the email for ${d.number} in the outbox (to ${m.value.toEmail}, ${attachments.length} ${attachments.length === 1 ? "file" : "files"}).`);
    return { id: row.id };
  });
}

/** The person sent it themselves (email is not connected): the message is marked sent. */
export async function markOutboxSent(db: DB, id: string, userId: string): Promise<void> {
  await db.transaction(async (tx) => {
    const [o] = await tx.select().from(invoiceOutbox).where(eq(invoiceOutbox.id, id)).for("update");
    if (!o) throw new UserFacingError("This message could not be found.");
    if (o.status !== "WAITING") throw new UserFacingError("This message is not waiting any more.");
    await tx.update(invoiceOutbox).set({ status: "SENT", sentAt: new Date() }).where(eq(invoiceOutbox.id, id));
    await invLog(tx, { type: DOC_ENTITY, id: o.docId }, "email sent", `${await personName(tx, userId)} marked the email to ${o.toEmail} as sent (sent by hand, outside this system).`);
  });
}

/** Takes a waiting message out of the outbox. */
export async function removeOutbox(db: DB, id: string, userId: string): Promise<void> {
  await db.transaction(async (tx) => {
    const [o] = await tx.select().from(invoiceOutbox).where(eq(invoiceOutbox.id, id)).for("update");
    if (!o) throw new UserFacingError("This message could not be found.");
    if (o.status !== "WAITING") throw new UserFacingError("Only a message that is still waiting can be removed.");
    await tx.delete(invoiceOutbox).where(eq(invoiceOutbox.id, id));
    await invLog(tx, { type: DOC_ENTITY, id: o.docId }, "email removed", `${await personName(tx, userId)} removed the waiting email to ${o.toEmail} from the outbox.`);
  });
}

export interface OutboxRow {
  id: string;
  docId: string;
  docNumber: string | null;
  docKind: string;
  /** The department of the invoice: who sees the message follows who sees the invoice. */
  deptCode: string;
  company: string;
  toEmail: string;
  subject: string;
  status: string;
  createdAt: Date;
  sentAt: Date | null;
  files: number;
  body: string;
  attachments: OutboxAttachment[];
}

/** `from` and `to` are India days (yyyy-mm-dd), both included, read against the day the email was made. */
export async function listOutbox(db: Conn, opts: { status?: string; docId?: string; limit?: number; from?: string; to?: string } = {}): Promise<OutboxRow[]> {
  const madeOn = sql`(${invoiceOutbox.createdAt} at time zone 'Asia/Kolkata')::date`;
  const where = [
    opts.status ? eq(invoiceOutbox.status, opts.status) : undefined,
    opts.docId ? eq(invoiceOutbox.docId, opts.docId) : undefined,
    opts.from ? sql`${madeOn} >= ${opts.from}::date` : undefined,
    opts.to ? sql`${madeOn} <= ${opts.to}::date` : undefined,
  ].filter((x) => x !== undefined);
  const rows = await db
    .select({ o: invoiceOutbox, docNumber: invoiceDocs.number, docKind: invoiceDocs.kind, deptCode: invoiceDocs.deptCode, company: crmCompanies.name })
    .from(invoiceOutbox)
    .innerJoin(invoiceDocs, eq(invoiceDocs.id, invoiceOutbox.docId))
    .innerJoin(crmCompanies, eq(crmCompanies.id, invoiceDocs.companyId))
    .where(where.length ? and(...where) : undefined)
    .orderBy(desc(invoiceOutbox.createdAt))
    .limit(opts.limit ?? 100);
  return rows.map((r) => ({ id: r.o.id, docId: r.o.docId, docNumber: r.docNumber, docKind: r.docKind, deptCode: r.deptCode, company: r.company, toEmail: r.o.toEmail, subject: r.o.subject, status: r.o.status, createdAt: r.o.createdAt, sentAt: r.o.sentAt, files: r.o.attachments.length, body: r.o.body, attachments: r.o.attachments }));
}

export async function getOutboxDetail(db: Conn, id: string) {
  const [r] = await db.select({ o: invoiceOutbox, docNumber: invoiceDocs.number, docKind: invoiceDocs.kind, company: crmCompanies.name }).from(invoiceOutbox).innerJoin(invoiceDocs, eq(invoiceDocs.id, invoiceOutbox.docId)).innerJoin(crmCompanies, eq(crmCompanies.id, invoiceDocs.companyId)).where(eq(invoiceOutbox.id, id));
  return r ? { ...r.o, docNumber: r.docNumber, docKind: r.docKind, company: r.company } : null;
}
