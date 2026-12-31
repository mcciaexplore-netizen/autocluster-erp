/**
 * A draft tax invoice that does not start from a quotation or a sales order (Module 10, stage A3: a monthly rent bill; later any bill a department makes
 * for something it provides). The same document as every other invoice: the same numbering, the same checks when it is raised (a tax invoice needs a code
 * on each line, the buyer's GST rules), the same screens. Only the starting point differs: the caller says who is billed, under which department, and what.
 * Kept free of Next.js imports so jobs, scripts and tests can use it.
 */
import { and, eq, isNull } from "drizzle-orm";
import { partyFromCompany } from "@/lib/invoicing/parties";
import type { InvoiceParty } from "@/lib/invoicing/types";
import { todayInIndia } from "@/lib/tickets";
import type { Tx } from "./client";
import { invLog } from "./invoicing-common";
import { loadHome, personName } from "./invoicing-doc-common";
import { checkForm, creditDaysFor, DOC_ENTITY, docForm, headerColumns, lineRows, lockDoc, price, type InvoiceForm } from "./invoicing-doc-writer";
import { UserFacingError } from "./quote-writer";
import { crmCompanies, departments, invoiceDocLines, invoiceDocs } from "./schema";

export interface StandaloneDraftInput {
  companyId: string;
  /** The department the bill is made under: it decides the number series and who may raise it. */
  deptCode: string;
  /** The state the supply is made in (the two-digit GST state code). */
  placeOfSupplyCode: string;
  lines: InvoiceForm["lines"];
  /** The narration printed under the lines. */
  notes: string;
  /** Our reference, printed on the bill. */
  internalRef?: string;
  /** Days to pay; empty = what the customer has been given, else the usual days of Settings > Invoicing. */
  creditDays?: number | null;
  /** The person at the customer, printed on the bill. */
  kindAttention?: string;
  /** Printed instead of the name in the shared company list (a person whose entry there also carries their phone number). */
  billToName?: string;
  paymentTerms?: string;
  /** Said in the History: "started a rent bill ...". */
  what: string;
}

/** Makes a draft tax invoice for a company that is in the shared company list. Runs inside the caller's transaction. */
export async function startStandaloneDraft(tx: Tx, input: StandaloneDraftInput, userId: string | null, today: string = todayInIndia()): Promise<{ id: string }> {
  const [company] = await tx.select().from(crmCompanies).where(and(eq(crmCompanies.id, input.companyId), isNull(crmCompanies.deletedAt)));
  if (!company) throw new UserFacingError("The company to bill could not be found. It may have been removed.");
  const [dept] = await tx.select({ code: departments.code }).from(departments).where(eq(departments.code, input.deptCode));
  if (!dept) throw new UserFacingError("The department the bill is made under could not be found. Please check the settings.");
  const home = await loadHome(tx);
  const party = partyFromCompany(company);
  if (input.billToName) party.name = input.billToName;
  const form: InvoiceForm = {
    docDate: today,
    billTo: party,
    shipTo: party,
    placeOfSupplyCode: input.placeOfSupplyCode,
    texts: { notes: input.notes, internalRef: input.internalRef ?? "", kindAttention: input.kindAttention ?? "", paymentTerms: input.paymentTerms ?? "" },
    buyerRefDate: null,
    internalRefDate: null,
    creditDays: input.creditDays ?? (await creditDaysFor(tx, company.id, home.defaultCreditDays)),
    lines: input.lines,
  };
  const c = checkForm(form, today, "invoice");
  const priced = await price(tx, c, null);
  const [row] = await tx
    .insert(invoiceDocs)
    .values({ ...headerColumns(c, priced), kind: "TAX", status: "DRAFT", salesOrderId: null, quotationId: null, projectId: null, companyId: company.id, deptCode: input.deptCode, createdBy: userId })
    .returning({ id: invoiceDocs.id });
  await tx.insert(invoiceDocLines).values(lineRows(row.id, c.lines, priced.totals.lines));
  await invLog(tx, { type: DOC_ENTITY, id: row.id }, "created", `${await personName(tx, userId)} started ${input.what}.`);
  return { id: row.id };
}

/**
 * Puts new lines (and, when given, new narration) on a draft that is still a draft, checked and priced like any save. Used when a line is added to a draft
 * made by a program (the electricity of a rent bill that waited for a meter reading). `buyer`, when given, replaces the bill-to and ship-to (a rent bill
 * draft taking the company's GST number as it is now). Runs inside the caller's transaction.
 */
export async function replaceDraftLines(tx: Tx, docId: string, lines: InvoiceForm["lines"], notes: string | null, today: string = todayInIndia(), buyer?: { billTo: InvoiceParty; shipTo: InvoiceParty }): Promise<void> {
  const d = await lockDoc(tx, docId);
  if (d.status !== "DRAFT") throw new UserFacingError("Only a draft can be changed. This document is already raised or cancelled.");
  const old = await tx.select().from(invoiceDocLines).where(eq(invoiceDocLines.docId, docId));
  const base = docForm(d, old.sort((a, b) => a.lineNo - b.lineNo));
  const c = checkForm({ ...base, ...(buyer ?? {}), lines, texts: notes == null ? base.texts : { ...base.texts, notes } }, today, "invoice");
  const priced = await price(tx, c, null);
  await tx.update(invoiceDocs).set(headerColumns(c, priced)).where(eq(invoiceDocs.id, docId));
  await tx.delete(invoiceDocLines).where(eq(invoiceDocLines.docId, docId));
  await tx.insert(invoiceDocLines).values(lineRows(docId, c.lines, priced.totals.lines));
}
