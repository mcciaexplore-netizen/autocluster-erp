/**
 * Gives out the numbers of sales orders, tax invoices, proforma invoices, credit notes and debit notes. Works like the quotation numbers:
 * the running number comes from a counter that never goes backwards, a number already used is skipped, and nothing is numbered until
 * Accounts has chosen the pattern and how the running number counts (Settings > Invoicing). A number is never reused, even when a
 * document is cancelled. The first number of a counter is the "starting number" of its rule.
 */
import { and, eq, sql } from "drizzle-orm";
import { counterKeyOf, financialYearOf, formatDocNumber, isCounterReset, isCounterScope, numberProblem, type InvoiceKind } from "@/lib/invoicing/number";
import type { DB, Tx } from "./client";
import { ensureInvoicingDefaults, getInvoiceSettings } from "./invoicing-common";
import { UserFacingError } from "./quote-writer";
import { invoiceCounters, invoiceDocs, invoiceNumberRules, invoices, salesOrders } from "./schema";

const DOC_KIND = { TAX_INVOICE: "TAX", PROFORMA: "PROFORMA", CREDIT_NOTE: "CREDIT", DEBIT_NOTE: "DEBIT" } as const;

export async function getNumberRule(db: DB | Tx, kind: InvoiceKind) {
  const [row] = await db.select().from(invoiceNumberRules).where(eq(invoiceNumberRules.kind, kind));
  return row ?? null;
}

/** What is still to be set before this kind can be numbered, in plain words; null when it can. */
export async function numberNotice(db: DB | Tx, kind: InvoiceKind): Promise<string | null> {
  return numberProblem(kind, await getNumberRule(db, kind));
}

async function numberTaken(tx: DB | Tx, kind: InvoiceKind, number: string): Promise<boolean> {
  if (kind === "SALES_ORDER") return !!(await tx.select({ id: salesOrders.id }).from(salesOrders).where(eq(salesOrders.number, number)).limit(1))[0];
  const dk = DOC_KIND[kind];
  if ((await tx.select({ id: invoiceDocs.id }).from(invoiceDocs).where(and(eq(invoiceDocs.kind, dk), eq(invoiceDocs.number, number))).limit(1))[0]) return true;
  // A tax invoice's number is also the number in the older invoices table, which must stay unique.
  if (kind === "TAX_INVOICE") return !!(await tx.select({ id: invoices.id }).from(invoices).where(eq(invoices.invoiceNumber, number)).limit(1))[0];
  return false;
}

/** Takes the next number inside the caller's transaction, so a document that fails to save never uses one up for good. */
export async function takeDocNumber(tx: Tx, kind: InvoiceKind, deptCode: string, date: string): Promise<{ number: string; key: string; seq: number }> {
  await ensureInvoicingDefaults(tx);
  const rule = await getNumberRule(tx, kind);
  const problem = numberProblem(kind, rule);
  if (problem || !rule || !isCounterScope(rule.scope) || !isCounterReset(rule.reset)) throw new UserFacingError(problem ?? "The number is not set up yet.");
  const fy = financialYearOf(date, (await getInvoiceSettings(tx)).fyStartMonth);
  const key = counterKeyOf(kind, rule.scope, rule.reset, deptCode, date, fy);
  for (let i = 0; i < 50; i++) {
    const [row] = await tx
      .insert(invoiceCounters)
      .values({ key, lastSeq: rule.startNo })
      .onConflictDoUpdate({ target: invoiceCounters.key, set: { lastSeq: sql`GREATEST(${invoiceCounters.lastSeq} + 1, ${rule.startNo})` } })
      .returning({ seq: invoiceCounters.lastSeq });
    const number = formatDocNumber(rule.pattern, { prefix: rule.prefix, dept: deptCode, date, fy, seq: row.seq });
    if (!(await numberTaken(tx, kind, number))) return { number, key, seq: row.seq };
  }
  throw new UserFacingError("A free number could not be found. Please check the number pattern in Settings > Invoicing.");
}
