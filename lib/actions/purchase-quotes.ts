"use server";

/**
 * Purchase, Quotations and PCS (Module 8): record what each vendor quoted for an approved request, make the price comparison statement
 * (PCS) with the chosen supplier, and send it for approval (row 13). Purchase's work: not limited to a department.
 */
import "@/db/flow-hooks";
import { z } from "zod";
import { db } from "@/db";
import { addNegotiationRound } from "@/db/purchase-negotiation-writer";
import { keepApprovedPcs, reopenPcs } from "@/db/purchase-pcs-reopen";
import { askPcs, removeQuote, savePcs, saveQuote } from "@/db/purchase-pcs-writer";
import { runAction, uuid } from "@/lib/actions/run-action";
import type { NegotiationInput } from "@/lib/purchase/negotiation";
import type { PcsInput, QuoteInput } from "@/lib/purchase/pcs";

const text = z.string().max(2000);
const quoteInput = z.object({
  vendorId: z.string().max(60),
  base: z.string().max(40),
  paymentDays: z.string().max(20),
  warrantyMonths: z.string().max(20),
  freight: z.string().max(40),
  tax: z.string().max(40),
  packing: z.string().max(40),
  leadWeeks: z.string().max(20),
  remark: text,
  fileId: uuid.nullable(),
});
const pcsInput = z.object({
  chosenQuoteId: uuid.nullable(),
  fewerReason: text,
  notLowestReason: text,
  customerName: z.string().max(1000),
  projectCost: z.string().max(40),
  vendorCost: z.string().max(40),
  acdriCost: z.string().max(40),
  remark: text,
});
const why = z.string().max(2000);
const negotiationInput = z.object({ offered: z.string().max(40), note: text, applyToQuote: z.boolean() });

/** Records a vendor's quotation on an approved request (quote id empty), or changes one. */
export async function saveQuoteAction(requestId: string, quoteId: string | null, input: z.input<typeof quoteInput>) {
  return runAction("purchase.quotes", async (me) => saveQuote(db, uuid.parse(requestId), quoteId ? uuid.parse(quoteId) : null, quoteInput.parse(input) as Partial<QuoteInput>, me.id), { module: "purchase" });
}

/** Records one round of negotiating a vendor's quotation: the price they now offer, a note, and whether it becomes the quotation's price. */
export async function addPurchaseNegotiationAction(quoteId: string, input: z.input<typeof negotiationInput>) {
  return runAction("purchase.quotes", async (me) => addNegotiationRound(db, uuid.parse(quoteId), negotiationInput.parse(input) as Partial<NegotiationInput>, me.id), { module: "purchase" });
}

/** Removes a quotation recorded by mistake, with a reason. */
export async function removeQuoteAction(quoteId: string, reason: string) {
  return runAction("purchase.quotes", async (me) => removeQuote(db, uuid.parse(quoteId), why.parse(reason), me.id), { module: "purchase" });
}

/** Saves the statement (the chosen supplier, the reasons, the outsourced-work figures). */
export async function savePcsAction(requestId: string, input: z.input<typeof pcsInput>) {
  return runAction("purchase.quotes", async (me) => savePcs(db, uuid.parse(requestId), pcsInput.parse(input) as Partial<PcsInput>, me.id), { module: "purchase" });
}

/** Opens an approved statement again to negotiate with the vendor (a reason); the approved version is kept. */
export async function reopenPcsAction(requestId: string, reason: string) {
  return runAction("purchase.quotes", async (me) => reopenPcs(db, uuid.parse(requestId), why.parse(reason), me.id), { module: "purchase" });
}

/** The vendor did not move: the approved statement stays, when nothing on it was changed. */
export async function keepApprovedPcsAction(requestId: string) {
  return runAction("purchase.quotes", async (me) => keepApprovedPcs(db, uuid.parse(requestId), me.id), { module: "purchase" });
}

/** Sends the statement for approval (row 13). */
export async function askPcsAction(requestId: string, reason: string) {
  return runAction("purchase.quotes", async (me) => askPcs(db, uuid.parse(requestId), me.id, why.parse(reason)), { module: "purchase" });
}
