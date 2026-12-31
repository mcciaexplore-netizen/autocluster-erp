/**
 * The money of a training programme (Module 10): the budget with its income and expenses, and what has been paid of the invoices. Money received on an
 * invoice is recorded only in Invoicing and read from there; money without an invoice is on a "receipt only" programme's receipts. Free of Next.js imports.
 */
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { balanceOf } from "../lib/invoicing/dues";
import { parseRupees } from "../lib/money-input";
import { toPaise } from "../lib/pricing";
import type { DB, Tx } from "./client";
import { sendNotices } from "./notice-writer";
import { loadDirectory } from "./org-writer";
import { UserFacingError } from "./quote-writer";
import { invoiceDocs, payments } from "./schema";
import { trnMoneyLines, trnProgrammes, trnRegistrations } from "./schema-training";
import { mustTraining, SKILL, trnLog, words, type TrnUser } from "./training-common";

export interface InvoiceMoney { id: string; number: string | null; status: string; billedPaise: number; receivedPaise: number; owedPaise: number }

/**
 * For each invoice a bill was started on: the invoice that counts now (the one that replaced it, after a cancellation), what it comes to and what came in.
 * Tax deducted at source counts as paid. A draft is not billed yet. An id without a live invoice is not in the answer. Read in bulk, for reports.
 */
export async function invoiceMoneyOf(db: DB | Tx, startIds: (string | null)[]): Promise<Map<string, InvoiceMoney>> {
  const starts = [...new Set(startIds.filter((x): x is string => !!x))];
  const out = new Map<string, InvoiceMoney>();
  if (!starts.length) return out;
  const cols = { id: invoiceDocs.id, number: invoiceDocs.number, status: invoiceDocs.status, grand: invoiceDocs.grandTotal, invoiceId: invoiceDocs.invoiceId, replacesId: invoiceDocs.replacesId };
  const live = new Map<string, Awaited<ReturnType<typeof first>>[number]>();
  const first = () => db.select(cols).from(invoiceDocs).where(inArray(invoiceDocs.id, starts));
  let at = (await first()).map((d) => ({ start: d.id, d }));
  for (let i = 0; at.length && i < 20; i++) {
    const gone = at.filter((x) => x.d.status === "CANCELLED");
    for (const x of at) if (x.d.status !== "CANCELLED") live.set(x.start, x.d);
    const next = gone.length ? await db.select(cols).from(invoiceDocs).where(inArray(invoiceDocs.replacesId, gone.map((x) => x.d.id))).orderBy(desc(invoiceDocs.createdAt)) : [];
    at = gone.flatMap((x) => { const d = next.find((n) => n.replacesId === x.d.id); return d ? [{ start: x.start, d }] : []; });
  }
  const raised = [...live.values()].filter((d) => d.status === "RAISED");
  const invoiceIds = raised.flatMap((d) => (d.invoiceId ? [d.invoiceId] : []));
  const [notes, paid] = await Promise.all([
    raised.length ? db.select({ ref: invoiceDocs.refDocId, kind: invoiceDocs.kind, total: sql<string>`coalesce(sum(${invoiceDocs.grandTotal}), 0)` }).from(invoiceDocs).where(and(inArray(invoiceDocs.refDocId, raised.map((d) => d.id)), eq(invoiceDocs.status, "RAISED"))).groupBy(invoiceDocs.refDocId, invoiceDocs.kind) : [],
    invoiceIds.length ? db.select({ id: payments.invoiceId, a: sql<string>`coalesce(sum(${payments.amount}), 0)`, t: sql<string>`coalesce(sum(${payments.tdsAmount}), 0)` }).from(payments).where(inArray(payments.invoiceId, invoiceIds)).groupBy(payments.invoiceId) : [],
  ]);
  for (const [start, d] of live) {
    const base = { id: d.id, number: d.number, status: d.status };
    if (d.status !== "RAISED") { out.set(start, { ...base, billedPaise: 0, receivedPaise: 0, owedPaise: 0 }); continue; }
    const note = (k: string) => toPaise(notes.find((n) => n.ref === d.id && n.kind === k)?.total ?? "0");
    const p = paid.find((x) => x.id === d.invoiceId);
    const f = { grandPaise: toPaise(d.grand), debitPaise: note("DEBIT"), creditPaise: note("CREDIT"), receivedPaise: toPaise(p?.a ?? "0"), tdsPaise: toPaise(p?.t ?? "0") };
    out.set(start, { ...base, billedPaise: f.grandPaise + f.debitPaise - f.creditPaise, receivedPaise: f.receivedPaise + f.tdsPaise, owedPaise: Math.max(0, balanceOf(f)) });
  }
  return out;
}

export interface MoneyLineInput { side: "INCOME" | "EXPENSE"; label: string; planned: string; actual: string; note: string }
const amount = (v: string, what: string): string | null => {
  if (!v.trim()) return null;
  const p = parseRupees(v);
  if (p == null || p < 0) throw new UserFacingError(`Please write ${what} as a number, 0 or more.`);
  return (p / 100).toFixed(2);
};

export async function saveMoneyLine(db: DB, me: TrnUser, programmeId: string, lineId: number | null, input: MoneyLineInput): Promise<void> {
  mustTraining(me, "training.manage");
  const v = { side: input.side, label: words(input.label, 160, "what it is for"), planned: amount(input.planned, "the budget"), actual: amount(input.actual, "the actual amount"), note: words(input.note, 500, "the note", false) };
  if (v.planned == null && v.actual == null) throw new UserFacingError("Please write the budget, the actual amount, or both.");
  await db.transaction(async (tx) => {
    const [p] = await tx.select().from(trnProgrammes).where(eq(trnProgrammes.id, programmeId)).for("update");
    if (!p) throw new UserFacingError("This programme could not be found.");
    if (p.status === "CANCELLED" && lineId == null && v.actual == null) throw new UserFacingError("This programme was cancelled. Only money really spent or received can be added.");
    const say = (x: { label: string; side: string; planned: string | null; actual: string | null }) => `${x.side === "INCOME" ? "Income" : "Expense"} ${x.label}: budget ${x.planned ? `Rs ${x.planned}` : "none"}, actual ${x.actual ? `Rs ${x.actual}` : "none"}`;
    if (lineId == null) {
      await tx.insert(trnMoneyLines).values({ ...v, programmeId, createdBy: me.id });
      await trnLog(tx, { kind: "programme", id: programmeId }, "budget", `Added. ${say(v)}.`, me.id);
      return;
    }
    const [old] = await tx.select().from(trnMoneyLines).where(and(eq(trnMoneyLines.id, lineId), eq(trnMoneyLines.programmeId, programmeId), isNull(trnMoneyLines.removedAt)));
    if (!old) throw new UserFacingError("This line was removed. Please refresh the page.");
    if (say(old) === say(v) && old.note === v.note) return;
    await tx.update(trnMoneyLines).set({ ...v, updatedAt: new Date() }).where(eq(trnMoneyLines.id, lineId));
    await trnLog(tx, { kind: "programme", id: programmeId }, "budget", `Changed. ${say(old)}. Now ${say(v)}.`, me.id);
  });
}

export async function removeMoneyLine(db: DB, me: TrnUser, lineId: number): Promise<void> {
  mustTraining(me, "training.manage");
  await db.transaction(async (tx) => {
    const [r] = await tx.update(trnMoneyLines).set({ removedAt: new Date() }).where(and(eq(trnMoneyLines.id, lineId), isNull(trnMoneyLines.removedAt))).returning();
    if (!r) throw new UserFacingError("This line was already removed.");
    await trnLog(tx, { kind: "programme", id: r.programmeId }, "budget", `Removed ${r.side === "INCOME" ? "income" : "expense"} ${r.label} (budget ${r.planned ? `Rs ${r.planned}` : "none"}, actual ${r.actual ? `Rs ${r.actual}` : "none"}).`, me.id);
  });
}

/** Budget against actual. The fees come from the invoices and receipts, so nobody types them twice. */
export async function programmeMoney(db: DB | Tx, p: typeof trnProgrammes.$inferSelect) {
  const [lines, regs] = await Promise.all([
    db.select().from(trnMoneyLines).where(and(eq(trnMoneyLines.programmeId, p.id), isNull(trnMoneyLines.removedAt))).orderBy(asc(trnMoneyLines.id)),
    db.select({ id: trnRegistrations.id, doc: trnRegistrations.invoiceDocId, got: trnRegistrations.receivedAmount }).from(trnRegistrations).where(eq(trnRegistrations.programmeId, p.id)),
  ]);
  const byStart = await invoiceMoneyOf(db, [p.invoiceDocId, ...regs.map((r) => r.doc)]);
  const docs = [...new Map([...byStart.values()].map((d) => [d.id, d])).values()];
  const sum = (f: (d: InvoiceMoney) => number) => docs.reduce((n, d) => n + f(d), 0);
  const receipts = regs.reduce((n, r) => n + toPaise(r.got ?? "0"), 0) + toPaise(p.receivedAmount ?? "0");
  const total = (side: string, k: "planned" | "actual") => lines.filter((l) => l.side === side).reduce((n, l) => n + toPaise(l[k] ?? "0"), 0);
  const fees = { billedPaise: sum((d) => d.billedPaise) + receipts, receivedPaise: sum((d) => d.receivedPaise) + receipts, owedPaise: sum((d) => d.owedPaise) };
  return {
    byStart, fees,
    lines: lines.map((l) => ({ id: l.id, side: l.side as "INCOME" | "EXPENSE", label: l.label, planned: l.planned, actual: l.actual, note: l.note })),
    totals: { plannedIn: total("INCOME", "planned"), plannedOut: total("EXPENSE", "planned"), actualIn: total("INCOME", "actual") + fees.receivedPaise, actualOut: total("EXPENSE", "actual") },
  };
}

/** Accounts recorded a payment: Skill Development's head and assistant managers are told, as they follow the dues. Called from Invoicing. */
export async function tellTrainingPaid(tx: Tx, docId: string, by: string, body: string, key: string): Promise<void> {
  const [d] = await tx.select({ dept: invoiceDocs.deptCode, number: invoiceDocs.number }).from(invoiceDocs).where(eq(invoiceDocs.id, docId));
  if (d?.dept !== SKILL) return;
  // The programme is on the document the bill started from; an invoice that replaced it is followed back.
  let start: string | null = docId;
  let programmeId: string | undefined;
  for (let i = 0; start && !programmeId && i < 20; i++) {
    programmeId = (await tx.select({ p: trnRegistrations.programmeId }).from(trnRegistrations).where(eq(trnRegistrations.invoiceDocId, start)).limit(1))[0]?.p ?? (await tx.select({ p: trnProgrammes.id }).from(trnProgrammes).where(eq(trnProgrammes.invoiceDocId, start)).limit(1))[0]?.p;
    start = (await tx.select({ r: invoiceDocs.replacesId }).from(invoiceDocs).where(eq(invoiceDocs.id, start)))[0]?.r ?? null;
  }
  if (!programmeId) return;
  const [p] = await tx.select({ title: trnProgrammes.title }).from(trnProgrammes).where(eq(trnProgrammes.id, programmeId));
  const dir = await loadDirectory(tx);
  const people = [...new Set([...(dir.heads.get(SKILL) ?? []), ...(dir.assistants.get(SKILL) ?? [])])].filter((id) => id !== by);
  await sendNotices(tx, "training", people.map((userId) => ({ userId, title: `Payment on ${d.number}: ${p.title}`, body, link: `/training/${programmeId}`, key })));
}
