"use server";

/**
 * ACDRI's quotation sheet (Module 4): make one from an enquiry, change a draft, revise a sent one, supplementary quotations, status,
 * cancel, negotiation rounds, and the customer escalation. Every action checks its permission; every edit, cancellation and
 * revision asks for a reason (lib/reason.ts), which is kept in the History pop-up.
 */
import { askPurchaseToNegotiate } from "@/db/quote-negotiate-ask";
import "@/db/flow-hooks";
import { z } from "zod";
import { db } from "@/db";
import { raiseFlow } from "@/db/flow-writer";
import { addCompanyIssue, addNegotiation, askQuotationApproval, cancelAcdriQuotation, createAcdriQuotation, reviseAcdriQuotation, setAcdriStatus, updateAcdriQuotation, type QuoteSheetInput } from "@/db/quote-acdri-writer";
import { assertLeadsInScope, leadScopeOf } from "@/lib/crm/lead-scope";
import { can } from "@/lib/auth/can";
import { moduleOn } from "@/lib/module-switches";
import { runAction, uuid, day } from "@/lib/actions/run-action";
import { parseSheet } from "@/lib/quotes/sheet-schema";
import { UserFacingError } from "@/db/quote-writer";
import { eq } from "drizzle-orm";


/** A quotation made from an enquiry needs the enquiry to be one this person may see (their own departments, for a department-limited role). */
async function leadAllowed(me: Parameters<typeof leadScopeOf>[0], leadId: string | null) {
  if (!leadId) return;
  if (!can(me as Parameters<typeof can>[0], "crm.view")) throw new UserFacingError("You need to be able to see enquiries to make a quotation from one.");
  await assertLeadsInScope(leadScopeOf(me), [leadId]);
}

export async function createQuotationAction(input: QuoteSheetInput, backdatedReason?: string) {
  return runAction("quotes.edit", async (me) => {
    const v = parseSheet(input);
    await leadAllowed(me, v.leadId);
    if (v.lines.some((l) => l.pcsId) && !(await moduleOn("purchase"))) throw new UserFacingError("Purchase is switched off, so a price from it cannot be used on a new quotation.");
    return createAcdriQuotation(db, v, me.id, backdatedReason);
  });
}

export async function updateQuotationAction(id: string, input: QuoteSheetInput, reason: string) {
  return runAction("quotes.edit", async (me) => updateAcdriQuotation(db, uuid.parse(id), parseSheet(input), me.id, reason));
}

export async function reviseQuotationAction(id: string, input: QuoteSheetInput, extra: { kind: "REVISION" | "AMENDMENT" | "SUPPLEMENTARY"; reason: string; emailId?: string | null; emailFileId?: string | null; poFileId?: string | null }) {
  return runAction("quotes.edit", async (me) => {
    const e = z.object({ kind: z.enum(["REVISION", "AMENDMENT", "SUPPLEMENTARY"]), reason: z.string().max(600), emailId: uuid.nullish(), emailFileId: uuid.nullish(), poFileId: uuid.nullish() }).parse(extra);
    return reviseAcdriQuotation(db, uuid.parse(id), parseSheet(input), me.id, e);
  });
}

/** Sending needs "quotes.edit"; Accepted and Rejected are the customer's answer and need "quotes.status". */
export async function setQuotationStatusAction(id: string, status: "SENT" | "ACCEPTED" | "REJECTED", reason?: string) {
  const perm = status === "SENT" ? "quotes.edit" : "quotes.status";
  return runAction(perm, async (me) => setAcdriStatus(db, uuid.parse(id), z.enum(["SENT", "ACCEPTED", "REJECTED"]).parse(status), me.id, reason));
}

export async function cancelQuotationAction(id: string, reason: string) {
  return runAction("quotes.edit", async (me) => cancelAcdriQuotation(db, uuid.parse(id), me.id, reason));
}

export async function addNegotiationAction(quotationId: string, input: { heldOn: string; note: string; emailId?: string | null }) {
  return runAction("quotes.edit", async (me) => {
    const v = z.object({ heldOn: day, note: z.string().max(2500), emailId: uuid.nullish() }).parse(input);
    return addNegotiation(db, uuid.parse(quotationId), v, me.id);
  });
}

/** Asks Purchase to go back to the vendor for a better price on the outsourced work of this quotation. */
export async function askNegotiateAgainAction(id: string, said: string) {
  return runAction("quotes.edit", async (me) => {
    if (!(await moduleOn("purchase"))) throw new UserFacingError("Purchase is switched off in Settings > Modules.");
    return askPurchaseToNegotiate(db, uuid.parse(id), z.string().max(600).parse(said), me.id);
  });
}

/**
 * The head of the department (whoever the approval table lists for row 1) asks for the approval of a rate or discount that is waiting for
 * their request: on a draft quotation (also after an answer of "no"), or on a revision that changes the special discount. The approval
 * table decides who may ask, so a person who is not listed is told so.
 */
export async function askQuotationApprovalAction(id: string, reason: string) {
  return runAction("quotes.view", async (me) => askQuotationApproval(db, uuid.parse(id), me.id, reason));
}

/** Escalate a suspicious customer (approval table row 23: asked by the HOD, then the AGM, then the MD). Approved = the red flag is set. */
export async function escalateCompanyAction(companyId: string, reason: string) {
  return runAction("quotes.view", async (me) => {
    const { crmCompanies } = await import("@/db/schema");
    const cid = uuid.parse(companyId);
    const [c] = await db.select().from(crmCompanies).where(eq(crmCompanies.id, cid));
    if (!c) throw new UserFacingError("This company could not be found.");
    if (c.redFlag) throw new UserFacingError("This company already has a red flag.");
    const req = await raiseFlow(db, { ruleKey: "suspicious_party_escalation", subjectKind: "company_flag", subjectId: cid, subjectLabel: c.name, link: `/crm/companies/${cid}`, summary: `Escalation: ${c.name} looks suspicious`, reason, requestedBy: me.id });
    return { id: req.id };
  });
}

export async function addCompanyIssueAction(companyId: string, note: string) {
  return runAction("quotes.edit", async (me) => {
    await addCompanyIssue(db, uuid.parse(companyId), note, me.id);
    return {};
  });
}
