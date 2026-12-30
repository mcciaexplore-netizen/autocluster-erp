/**
 * Money received against tax invoices, what is still owed, and the due-date reminders (Module 7). Its own writer: the older Orders &
 * Billing payment code needs a ticket in "Payment follow-up" and is not used here. A payment is a row in `payments` against the older
 * `invoices` row that was made when the tax invoice was raised, so part payments, TDS and the balance all work from the same place.
 * Kept free of Next.js imports so scripts and tests can use it.
 */
import { and, desc, eq, sql } from "drizzle-orm";
import { balanceOf, reminderKind, reminderText, daysOverdue, type DueRow, type ReminderLog } from "@/lib/invoicing/dues";
import { RECEIPT_MODES, checkReceipt, type ReceiptInput, type ReceiptMode } from "@/lib/invoicing/receipts";
import { formatINR, paiseToRupeeString, toPaise } from "@/lib/pricing";
import { cleanReason, withReason } from "@/lib/reason";
import { todayInIndia } from "@/lib/tickets";
import type { DB, Tx } from "./client";
import { DOC_ENTITY, lockDoc } from "./invoicing-doc-writer";
import { getInvoiceSettings, invLog } from "./invoicing-common";
import { personName } from "./invoicing-doc-common";
import { notesTotals } from "./invoicing-note-writer";
import { moduleIsOn } from "./module-switch";
import { sendNotices } from "./notice-writer";
import { syncStepsOfInvoice } from "./project-auto-steps";
import { UserFacingError } from "./quote-writer";
import { appUsers, crmCompanies, invoiceDocs, invoicePaymentVoids, invoiceReminders, payments, type InvoiceDoc } from "./schema";

type Conn = DB | Tx;

export interface Figures {
  grandPaise: number;
  debitPaise: number;
  creditPaise: number;
  receivedPaise: number;
  tdsPaise: number;
  balancePaise: number;
}

/** What was invoiced, adjusted by notes, and received, for one raised tax invoice. */
export async function figuresOf(db: Conn, doc: Pick<InvoiceDoc, "id" | "grandTotal" | "invoiceId">): Promise<Figures> {
  const notes = await notesTotals(db, doc.id);
  const [paid] = doc.invoiceId ? await db.select({ a: sql<string>`coalesce(sum(${payments.amount}), 0)`, t: sql<string>`coalesce(sum(${payments.tdsAmount}), 0)` }).from(payments).where(eq(payments.invoiceId, doc.invoiceId)) : [{ a: "0", t: "0" }];
  const f = { grandPaise: toPaise(doc.grandTotal), debitPaise: notes.debitsPaise, creditPaise: notes.creditsPaise, receivedPaise: toPaise(paid.a), tdsPaise: toPaise(paid.t) };
  return { ...f, balancePaise: balanceOf(f) };
}

async function raisedTaxInvoice(tx: Tx, id: string): Promise<InvoiceDoc> {
  const d = await lockDoc(tx, id);
  if (d.kind !== "TAX") throw new UserFacingError("Payments are recorded against a tax invoice.");
  if (d.status !== "RAISED" || !d.invoiceId) throw new UserFacingError(d.status === "CANCELLED" ? "This invoice was cancelled." : "Raise the invoice first. Payments are recorded against a raised invoice.");
  return d;
}

/** Records a payment received (part payments are fine; the customer's TDS is optional and counts towards settling the invoice). */
export async function recordReceipt(db: DB, docId: string, input: ReceiptInput, userId: string, today: string = todayInIndia()): Promise<{ balancePaise: number }> {
  return db.transaction(async (tx) => {
    const d = await raisedTaxInvoice(tx, docId);
    const left = (await figuresOf(tx, d)).balancePaise;
    const r = checkReceipt(input, left, today);
    if (!r.ok) throw new UserFacingError(r.message);
    const v = r.value;
    await tx.insert(payments).values({ invoiceId: d.invoiceId!, amount: paiseToRupeeString(v.amountPaise), tdsAmount: paiseToRupeeString(v.tdsPaise), paidOn: v.paidOn, mode: v.mode, reference: v.reference, notes: v.notes });
    const after = left - v.amountPaise - v.tdsPaise;
    const tds = v.tdsPaise ? ` and TDS ${formatINR(v.tdsPaise)}` : "";
    const ref = v.reference ? `, ref. ${v.reference}` : "";
    await invLog(tx, { type: DOC_ENTITY, id: docId }, "payment received", `${await personName(tx, userId)} recorded ${formatINR(v.amountPaise)}${tds} received on ${v.paidOn} by ${RECEIPT_MODES[v.mode]}${ref} for ${d.number}. ${after > 0 ? `${formatINR(after)} is still owed.` : "Nothing is owed now."}`);
    await syncStepsOfInvoice(tx, docId);
    return { balancePaise: after };
  });
}

/** Takes a wrongly entered payment out. The reason, who and what it was stay in the History of the invoice. */
export async function removeReceipt(db: DB, paymentId: string, reason: string, userId: string): Promise<void> {
  const why = cleanReason(reason);
  if (!why.ok) throw new UserFacingError(why.message);
  await db.transaction(async (tx) => {
    const [p] = await tx.select().from(payments).where(eq(payments.id, paymentId));
    if (!p) throw new UserFacingError("This payment could not be found. It may already have been removed.");
    const [doc] = await tx.select({ id: invoiceDocs.id }).from(invoiceDocs).where(eq(invoiceDocs.invoiceId, p.invoiceId));
    if (!doc) throw new UserFacingError("This payment does not belong to an invoice made in Invoicing.");
    const d = await lockDoc(tx, doc.id);
    const [again] = await tx.delete(payments).where(eq(payments.id, paymentId)).returning({ id: payments.id });
    if (!again) throw new UserFacingError("This payment has already been removed.");
    // The row is gone from payments, so balances, ageing and TDS no longer count it; a full copy is kept here with why, who and when.
    await tx.insert(invoicePaymentVoids).values({
      paymentId: p.id,
      docId: d.id,
      amount: p.amount,
      tdsAmount: p.tdsAmount,
      paidOn: p.paidOn,
      mode: p.mode,
      reference: p.reference,
      notes: p.notes,
      recordedAt: p.createdAt,
      reason: why.reason,
      voidedBy: userId,
    });
    const mode = RECEIPT_MODES[p.mode as ReceiptMode] ?? p.mode;
    await invLog(tx, { type: DOC_ENTITY, id: d.id }, "payment removed", withReason(`${await personName(tx, userId)} removed the payment of ${formatINR(toPaise(p.amount))}${toPaise(p.tdsAmount) ? ` and TDS ${formatINR(toPaise(p.tdsAmount))}` : ""} received on ${p.paidOn} by ${mode}${p.reference ? `, ref. ${p.reference}` : ""} from ${d.number}.`, why.reason));
    await syncStepsOfInvoice(tx, d.id);
  });
}

// ---- What is owed ---------------------------------------------------------------------------------------------------------------------

export interface DueDetail extends DueRow {
  deptCode: string;
  docDate: string;
  grandPaise: number;
  receivedPaise: number;
  tdsPaise: number;
  debitPaise: number;
  creditPaise: number;
  raisedBy: string | null;
  invoiceId: string;
}

/** Every raised tax invoice with what is owed on it (nothing owed: left out). The oldest due date first. */
export async function listDues(db: Conn, opts: { companyId?: string } = {}): Promise<DueDetail[]> {
  return (await balanceRows(db, opts)).filter((r) => r.balancePaise > 0);
}

/** The raised tax invoices the customer has paid MORE on than is now due (a credit note came after the payment): the balance is below nothing. */
export async function listCredits(db: Conn, opts: { companyId?: string } = {}): Promise<DueDetail[]> {
  return (await balanceRows(db, opts)).filter((r) => r.balancePaise < 0);
}

/** Every raised tax invoice whose balance is not exactly nothing, the oldest due date first. */
async function balanceRows(db: Conn, opts: { companyId?: string }): Promise<DueDetail[]> {
  const rows = await db
    .select({
      docId: invoiceDocs.id,
      invoiceId: invoiceDocs.invoiceId,
      companyId: invoiceDocs.companyId,
      company: crmCompanies.name,
      number: invoiceDocs.number,
      dueDate: invoiceDocs.dueDate,
      docDate: invoiceDocs.docDate,
      deptCode: invoiceDocs.deptCode,
      raisedBy: invoiceDocs.raisedBy,
      grand: invoiceDocs.grandTotal,
      credit: sql<string>`coalesce((select sum(n.grand_total) from invoice_docs n where n.ref_doc_id = ${invoiceDocs.id} and n.kind = 'CREDIT' and n.status = 'RAISED'), 0)`,
      debit: sql<string>`coalesce((select sum(n.grand_total) from invoice_docs n where n.ref_doc_id = ${invoiceDocs.id} and n.kind = 'DEBIT' and n.status = 'RAISED'), 0)`,
      received: sql<string>`coalesce((select sum(p.amount) from payments p where p.invoice_id = ${invoiceDocs.invoiceId}), 0)`,
      tds: sql<string>`coalesce((select sum(p.tds_amount) from payments p where p.invoice_id = ${invoiceDocs.invoiceId}), 0)`,
    })
    .from(invoiceDocs)
    .innerJoin(crmCompanies, eq(crmCompanies.id, invoiceDocs.companyId))
    .where(and(eq(invoiceDocs.kind, "TAX"), eq(invoiceDocs.status, "RAISED"), sql`${invoiceDocs.invoiceId} is not null`, opts.companyId ? eq(invoiceDocs.companyId, opts.companyId) : sql`true`))
    .orderBy(invoiceDocs.dueDate, invoiceDocs.number);
  const out: DueDetail[] = [];
  for (const r of rows) {
    const f = { grandPaise: toPaise(r.grand), debitPaise: toPaise(r.debit), creditPaise: toPaise(r.credit), receivedPaise: toPaise(r.received), tdsPaise: toPaise(r.tds) };
    const balancePaise = balanceOf(f);
    if (balancePaise === 0) continue;
    out.push({ docId: r.docId, invoiceId: r.invoiceId!, companyId: r.companyId, company: r.company, number: r.number ?? "", dueDate: r.dueDate ?? r.docDate, docDate: r.docDate, deptCode: r.deptCode, raisedBy: r.raisedBy, balancePaise, ...f });
  }
  return out;
}

export async function paymentsOf(db: Conn, invoiceId: string | null) {
  if (!invoiceId) return [];
  return db.select().from(payments).where(eq(payments.invoiceId, invoiceId)).orderBy(desc(payments.paidOn), desc(payments.createdAt));
}

/** Payments that were taken out as wrong: the copy, why, who and when. They are not counted anywhere. */
export async function voidsOf(db: Conn, docId: string) {
  return db
    .select({
      id: invoicePaymentVoids.id,
      amount: invoicePaymentVoids.amount,
      tdsAmount: invoicePaymentVoids.tdsAmount,
      paidOn: invoicePaymentVoids.paidOn,
      mode: invoicePaymentVoids.mode,
      reference: invoicePaymentVoids.reference,
      notes: invoicePaymentVoids.notes,
      recordedAt: invoicePaymentVoids.recordedAt,
      reason: invoicePaymentVoids.reason,
      voidedAt: invoicePaymentVoids.voidedAt,
      by: appUsers.fullName,
    })
    .from(invoicePaymentVoids)
    .leftJoin(appUsers, eq(appUsers.id, invoicePaymentVoids.voidedBy))
    .where(eq(invoicePaymentVoids.docId, docId))
    .orderBy(desc(invoicePaymentVoids.voidedAt));
}

// ---- Reminders ------------------------------------------------------------------------------------------------------------------------

const istHour = (now: Date) => new Date(now.getTime() + (5 * 60 + 30) * 60_000).getUTCHours();

/** The people who handle payments (invoicing.payments): they get every reminder. */
async function financePeople(db: Conn): Promise<string[]> {
  const r = await db.execute<{ id: string }>(sql`
    select distinct u.id from app_users u
    join user_roles ur on ur.user_id = u.id
    join role_permissions rp on rp.role_id = ur.role_id and rp.permission = 'invoicing.payments'
    where u.deactivated_at is null and u.can_sign_in`);
  return r.rows.map((x) => x.id);
}

/**
 * The due-date reminders: for every raised tax invoice that is still owed, the one that is due today (lib/invoicing/dues.ts reminderKind) goes
 * to the Attendance bell of the people who handle payments and of the person who raised the invoice. Each reminder is logged first
 * (one row per invoice, kind and day), so it is never sent twice, even if two runs overlap. Run by the 15-minute job, not before 9 in
 * the morning India time. Does nothing when Settings > Invoicing has reminders off.
 */
export async function sendInvoiceReminders(db: DB, now: Date = new Date()): Promise<{ reminded: number }> {
  // A module that is switched off sends nothing (the job also checks, so a caller that forgets cannot send by mistake).
  if (!(await moduleIsOn(db, "invoicing"))) return { reminded: 0 };
  const st = await getInvoiceSettings(db);
  if (!st.remindersOn || istHour(now) < 9) return { reminded: 0 };
  const today = todayInIndia(now);
  const dues = await listDues(db);
  if (!dues.length) return { reminded: 0 };
  const logs = await db.execute<{ invoice_id: string; kind: string; last: string }>(sql`select invoice_id, kind, max(sent_on)::text as last from invoice_reminders group by invoice_id, kind`);
  const last = new Map<string, ReminderLog>();
  for (const l of logs.rows) {
    const e = last.get(l.invoice_id) ?? { BEFORE_DUE: null, OVERDUE: null };
    if (l.kind === "BEFORE_DUE" || l.kind === "OVERDUE") e[l.kind] = l.last;
    last.set(l.invoice_id, e);
  }
  const finance = await financePeople(db);
  let reminded = 0;
  for (const d of dues) {
    const kind = reminderKind(d.dueDate, today, { remindersOn: st.remindersOn, remindDaysBefore: st.remindDaysBefore, remindEveryDays: st.remindEveryDays }, last.get(d.invoiceId) ?? { BEFORE_DUE: null, OVERDUE: null });
    if (!kind) continue;
    const sent = await db.transaction(async (tx) => {
      const [row] = await tx.insert(invoiceReminders).values({ invoiceId: d.invoiceId, kind, sentOn: today }).onConflictDoNothing().returning({ id: invoiceReminders.id });
      if (!row) return false;
      const t = reminderText(kind, { number: d.number, company: d.company, dueDate: d.dueDate, balance: formatINR(d.balancePaise), daysLate: Math.max(0, daysOverdue(d.dueDate, today)) });
      const people = new Set<string>([...finance, ...(d.raisedBy ? [d.raisedBy] : [])]);
      await sendNotices(tx, "invoicing", [...people].map((userId) => ({ userId, title: t.title, body: t.body, link: `/invoicing/invoices/${d.docId}`, key: `${d.docId}:${kind}:${today}` })));
      await invLog(tx, { type: DOC_ENTITY, id: d.docId }, "reminder", `A payment reminder was sent to ${people.size} ${people.size === 1 ? "person" : "people"}: ${t.title}.`);
      return true;
    });
    if (sent) reminded++;
  }
  return { reminded };
}
