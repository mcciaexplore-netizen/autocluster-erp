/**
 * Billing a training programme (Module 10). By default a paid programme is billed with a GST invoice: a DRAFT tax invoice is made in Invoicing, one line a
 * person, and Accounts checks and raises it like any other. There is no quotation or sales order behind it. A "receipt only" programme has no invoice: the
 * money received is recorded here and a receipt is printed. Kept free of Next.js imports.
 */
import { and, eq, inArray, isNull } from "drizzle-orm";
import { partyFromCompany } from "../lib/invoicing/parties";
import { parseRupees } from "../lib/money-input";
import { todayInIndia } from "../lib/tickets";
import { datesText, RECEIPT_MODES } from "../lib/training/rules";
import type { DB, Tx } from "./client";
import { createCompany } from "./crm-company-writer";
import { getInvoiceSettings } from "./invoicing-common";
import { startStandaloneDraft } from "./invoicing-standalone-writer";
import { sendNotices } from "./notice-writer";
import { loadDirectory } from "./org-writer";
import { UserFacingError } from "./quote-writer";
import { crmCompanies } from "./schema";
import { trnProgrammes, trnRegistrations } from "./schema-training";
import { getTrnSettings, mustTraining, nextNumber, SKILL, trnLog, words, type TrnUser } from "./training-common";
import { liveInvoice } from "./training-invoice";
import { lockProgramme } from "./training-writer";

/** Who the invoice is made out to: a company in the CRM, or the participant (kept in the CRM as a customer who is not registered under GST). */
export type BillTo = { companyId: string } | { person: { address: string; city: string; stateCode: string; pincode: string } };

export async function billRegistrations(db: DB, me: TrnUser, programmeId: string, registrationIds: string[], billTo: BillTo, today = todayInIndia()): Promise<{ id: string }> {
  mustTraining(me, "training.manage");
  const ids = [...new Set(registrationIds)];
  if (!ids.length) throw new UserFacingError("Please choose who this invoice is for.");
  return db.transaction(async (tx) => {
    const p = await lockProgramme(tx, programmeId);
    if (p.status !== "OPEN") throw new UserFacingError("Only an approved programme is billed.");
    if (p.receiptOnly) throw new UserFacingError("This programme gives a receipt only, not an invoice.");
    if (p.payMethod === "LUMP") throw new UserFacingError("This programme has one fee for all, so it is billed as a whole.");
    const rows = await tx.select().from(trnRegistrations).where(and(eq(trnRegistrations.programmeId, programmeId), inArray(trnRegistrations.id, ids))).orderBy(trnRegistrations.createdAt).for("update");
    if (rows.length !== ids.length || rows.some((r) => r.status !== "REGISTERED")) throw new UserFacingError("Someone chosen is no longer registered. Please refresh the page.");
    const free = rows.find((r) => Number(r.fee) <= 0);
    if (free) throw new UserFacingError(`${free.name} has no fee to bill.`);
    for (const r of rows) if (await liveInvoice(tx, r.invoiceDocId)) throw new UserFacingError(`${r.name} is already on an invoice.`);
    let companyId: string;
    if ("companyId" in billTo) companyId = billTo.companyId;
    else {
      if (rows.length !== 1) throw new UserFacingError("An invoice to the participant is for one person. For several people choose a company.");
      if (!billTo.person.stateCode) throw new UserFacingError("Please choose the state. The GST depends on it.");
      const [r] = rows;
      const known = r.companyId ? (await tx.select({ id: crmCompanies.id }).from(crmCompanies).where(and(eq(crmCompanies.id, r.companyId), isNull(crmCompanies.deletedAt))))[0] : undefined;
      companyId = known?.id ?? (await createCompany(tx, { name: `${r.name} (${r.phone})`, addressLine1: words(billTo.person.address, 200, "the address"), city: billTo.person.city, stateCode: billTo.person.stateCode, pincode: billTo.person.pincode, gstRegistered: false, notes: `Training participant, ${p.number}` })).id;
    }
    const [company] = await tx.select().from(crmCompanies).where(and(eq(crmCompanies.id, companyId), isNull(crmCompanies.deletedAt)));
    if (!company) throw new UserFacingError("Please choose the company from the list.");
    const set = await getTrnSettings(tx);
    const inv = await getInvoiceSettings(tx);
    const { stateCode } = partyFromCompany(company);
    if (!stateCode) throw new UserFacingError(`The state of ${company.name} is not filled in. Please add it in the CRM first: the GST depends on it.`);
    const names = rows.map((r) => r.name).join(", ");
    // The phone number in a participant's CRM entry is only there to tell two people of one name apart, so it is not printed.
    const person = "companyId" in billTo ? undefined : rows[0].name;
    const doc = await startStandaloneDraft(tx, {
      companyId, deptCode: SKILL, placeOfSupplyCode: stateCode, internalRef: p.number, notes: inv.defaultNotes, paymentTerms: inv.defaultPaymentTerms,
      kindAttention: rows.length === 1 ? rows[0].name : "", billToName: person, what: `a tax invoice for training programme ${p.number} (${names})`,
      lines: rows.map((r) => ({ description: `${p.title}, ${datesText(p.startsOn, p.endsOn)}: ${r.name}`, hsnSac: set.sacCode, uom: "Nos", qty: "1", unitPrice: r.fee, discountPct: "0", gstPct: p.gstApplies ? set.gstPct : "0" })),
    }, me.id, today);
    await tx.update(trnRegistrations).set({ companyId, invoiceDocId: doc.id }).where(inArray(trnRegistrations.id, ids));
    await trnLog(tx, { kind: "programme", id: p.id }, "billed", `Draft invoice to ${person ?? company.name} for ${names}. Accounts checks and raises it.`, me.id);
    await tellAccounts(tx, me.id, person ?? company.name, p, doc.id);
    return { id: doc.id };
  });
}

/** A programme with one fee for all: one draft invoice with one line, to the company that pays. */
export async function billProgramme(db: DB, me: TrnUser, programmeId: string, companyId: string, today = todayInIndia()): Promise<{ id: string }> {
  mustTraining(me, "training.manage");
  return db.transaction(async (tx) => {
    const p = await lockProgramme(tx, programmeId);
    if (p.status !== "OPEN") throw new UserFacingError("Only an approved programme is billed.");
    if (p.payMethod !== "LUMP") throw new UserFacingError("This programme is billed for each person.");
    if (p.receiptOnly) throw new UserFacingError("This programme gives a receipt only, not an invoice.");
    if (Number(p.fee) <= 0) throw new UserFacingError("This programme has no fee to bill.");
    if (await liveInvoice(tx, p.invoiceDocId)) throw new UserFacingError("This programme is already on an invoice.");
    const [company] = await tx.select().from(crmCompanies).where(and(eq(crmCompanies.id, companyId), isNull(crmCompanies.deletedAt)));
    if (!company) throw new UserFacingError("Please choose the company from the list.");
    const { stateCode } = partyFromCompany(company);
    if (!stateCode) throw new UserFacingError(`The state of ${company.name} is not filled in. Please add it in the CRM first: the GST depends on it.`);
    const [set, inv] = [await getTrnSettings(tx), await getInvoiceSettings(tx)];
    const doc = await startStandaloneDraft(tx, {
      companyId, deptCode: SKILL, placeOfSupplyCode: stateCode, internalRef: p.number, notes: inv.defaultNotes, paymentTerms: inv.defaultPaymentTerms, what: `a tax invoice for training programme ${p.number}`,
      lines: [{ description: `${p.title}, ${datesText(p.startsOn, p.endsOn)}`, hsnSac: set.sacCode, uom: "Nos", qty: "1", unitPrice: p.fee, discountPct: "0", gstPct: p.gstApplies ? set.gstPct : "0" }],
    }, me.id, today);
    await tx.update(trnProgrammes).set({ companyId, invoiceDocId: doc.id }).where(eq(trnProgrammes.id, p.id));
    await trnLog(tx, { kind: "programme", id: p.id }, "billed", `Draft invoice to ${company.name} for the whole programme. Accounts checks and raises it.`, me.id);
    await tellAccounts(tx, me.id, company.name, p, doc.id);
    return doc;
  });
}

async function tellAccounts(tx: Tx, by: string, name: string, p: { number: string; title: string }, docId: string) {
  const accounts = (await loadDirectory(tx)).levelHolders.get(11) ?? [];
  await sendNotices(tx, "invoicing", accounts.filter((u) => u !== by).map((userId) => ({ userId, title: `Draft invoice to check: ${name}`, body: `Training programme ${p.number}, ${p.title}. Please check it and raise it.`, link: `/invoicing/invoices/${docId}`, key: `trn-draft:${docId}` })));
}

export interface ReceiptMoney { amount: string; receivedOn: string; mode: string; reference: string }
function checkMoney(input: ReceiptMoney, feeOf: string, whose: string, today: string) {
  const paise = parseRupees(input.amount);
  if (paise == null || paise <= 0) throw new UserFacingError("Please write the amount received as a number above zero.");
  if (!(RECEIPT_MODES as readonly string[]).includes(input.mode)) throw new UserFacingError("Please choose how the money came.");
  if (input.receivedOn > today) throw new UserFacingError("The day the money came cannot be in the future.");
  if (paise !== Math.round(Number(feeOf) * 100)) throw new UserFacingError(`The fee of ${whose} is Rs ${feeOf}. Receive that amount, or change the fee first.`);
  const reference = words(input.reference, 80, "the reference", false);
  return { row: { receivedOn: input.receivedOn, receivedAmount: (paise / 100).toFixed(2), receivedMode: input.mode, receivedRef: reference || null }, text: `Rs ${(paise / 100).toFixed(2)} received (${input.mode}${reference ? `, ${reference}` : ""})` };
}

/** The one sum of a "receipt only" programme, recorded once, with a receipt. */
export async function recordProgrammeReceipt(db: DB, me: TrnUser, programmeId: string, input: ReceiptMoney & { from: string }, today = todayInIndia()): Promise<string> {
  mustTraining(me, "training.manage");
  const from = words(input.from, 160, "who paid");
  return db.transaction(async (tx) => {
    const p = await lockProgramme(tx, programmeId);
    if (p.payMethod !== "LUMP" || !p.receiptOnly) throw new UserFacingError("The payment of this programme is not recorded here.");
    if (p.status !== "OPEN") throw new UserFacingError("Money is received for an approved programme.");
    if (p.receiptNo) throw new UserFacingError(`Receipt ${p.receiptNo} was already given.`);
    const m = checkMoney(input, p.fee, "this programme", today);
    const receiptNo = await nextNumber(tx, "RECEIPT", input.receivedOn);
    await tx.update(trnProgrammes).set({ ...m.row, receiptNo, receivedFrom: from }).where(eq(trnProgrammes.id, p.id));
    await trnLog(tx, { kind: "programme", id: p.id }, "received", `${m.text} from ${from}. Receipt ${receiptNo}.`, me.id);
    return receiptNo;
  });
}

/** The money of a "receipt only" programme: recorded once for a person, with a receipt number. */
export async function recordTrainingReceipt(db: DB, me: TrnUser, registrationId: string, input: ReceiptMoney, today = todayInIndia()): Promise<string> {
  mustTraining(me, "training.manage");
  return db.transaction(async (tx) => {
    const [found] = await tx.select({ programmeId: trnRegistrations.programmeId }).from(trnRegistrations).where(eq(trnRegistrations.id, registrationId));
    if (!found) throw new UserFacingError("This registration could not be found.");
    const p = await lockProgramme(tx, found.programmeId);
    const [r] = await tx.select().from(trnRegistrations).where(eq(trnRegistrations.id, registrationId)).for("update");
    if (!p.receiptOnly) throw new UserFacingError("This programme is billed with an invoice. The payment is recorded on the invoice.");
    if (p.status !== "OPEN" || r.status !== "REGISTERED") throw new UserFacingError("This registration was cancelled.");
    if (r.receiptNo) throw new UserFacingError(`Receipt ${r.receiptNo} was already given.`);
    const m = checkMoney(input, r.fee, r.name, today);
    const receiptNo = await nextNumber(tx, "RECEIPT", input.receivedOn);
    await tx.update(trnRegistrations).set({ ...m.row, receiptNo }).where(eq(trnRegistrations.id, registrationId));
    await trnLog(tx, { kind: "programme", id: p.id }, "received", `${m.text} from ${r.name}. Receipt ${receiptNo}.`, me.id);
    return receiptNo;
  });
}
