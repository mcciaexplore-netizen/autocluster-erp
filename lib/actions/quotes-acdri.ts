"use server";

/**
 * ACDRI's quotation sheet (Module 4): make one from an enquiry, change a draft, revise a sent one, supplementary quotations, status,
 * cancel, negotiation rounds, and the customer escalation. Every action checks its permission; every edit, cancellation and
 * revision asks for a reason (lib/reason.ts), which is kept in the History pop-up.
 */
import "@/db/flow-hooks";
import { z } from "zod";
import { db } from "@/db";
import { raiseFlow } from "@/db/flow-writer";
import { addCompanyIssue, addNegotiation, cancelAcdriQuotation, createAcdriQuotation, reviseAcdriQuotation, setAcdriStatus, updateAcdriQuotation, type QuoteSheetInput } from "@/db/quote-acdri-writer";
import { assertLeadsInScope, leadScopeOf } from "@/lib/crm/lead-scope";
import { can } from "@/lib/auth/can";
import { runAction, uuid, day } from "@/lib/actions/run-action";
import { UserFacingError } from "@/db/quote-writer";
import { quotations } from "@/db/schema";
import { eq } from "drizzle-orm";
import { cleanReason } from "@/lib/reason";


const num = z.number().finite();
const sheetSchema = z.object({
  leadId: uuid.nullable(),
  companyId: uuid,
  contactId: uuid.nullable(),
  deptCode: z.string().min(1, { message: "Please choose the department." }).max(10),
  subject: z.string().max(300),
  quoteDate: day,
  validUntil: day,
  sacCode: z.string().max(40),
  leadTimeDays: z.number().int().min(0).max(1000).nullable(),
  kindAttention: z.string().max(200),
  contactDetails: z.string().max(300),
  contactEmail: z.string().max(200),
  refEmailSubject: z.string().max(300),
  refEmailDate: day.nullable(),
  lines: z
    .array(
      z.object({
        testDetails: z.string().max(600),
        facility: z.string().max(200),
        ratePaise: num.int().min(0).max(1_000_000_000),
        hours: num.min(0).max(100_000),
      }),
    )
    .min(1, { message: "Please add at least one line." })
    .max(100),
  discountKinds: z.array(z.string().max(20)).max(10),
  specialDiscountPct: num.min(0).max(100).nullable(),
  paymentTermId: uuid.nullable(),
  terms: z.string().max(6000),
  termsOverridden: z.boolean(),
});

/** A quotation made from an enquiry needs the enquiry to be one this person may see (their own departments, for a department-limited role). */
async function leadAllowed(me: Parameters<typeof leadScopeOf>[0], leadId: string | null) {
  if (!leadId) return;
  if (!can(me as Parameters<typeof can>[0], "crm.view")) throw new UserFacingError("You need to be able to see enquiries to make a quotation from one.");
  await assertLeadsInScope(leadScopeOf(me), [leadId]);
}

export async function createQuotationAction(input: QuoteSheetInput, backdatedReason?: string) {
  return runAction("quotes.edit", async (me) => {
    const v = sheetSchema.parse(input);
    await leadAllowed(me, v.leadId);
    return createAcdriQuotation(db, v, me.id, backdatedReason);
  });
}

export async function updateQuotationAction(id: string, input: QuoteSheetInput, reason: string) {
  return runAction("quotes.edit", async (me) => updateAcdriQuotation(db, uuid.parse(id), sheetSchema.parse(input), me.id, reason));
}

export async function reviseQuotationAction(id: string, input: QuoteSheetInput, extra: { kind: "REVISION" | "AMENDMENT" | "SUPPLEMENTARY"; reason: string; emailId?: string | null; poFileId?: string | null }) {
  return runAction("quotes.edit", async (me) => {
    const e = z.object({ kind: z.enum(["REVISION", "AMENDMENT", "SUPPLEMENTARY"]), reason: z.string().max(600), emailId: uuid.nullish(), poFileId: uuid.nullish() }).parse(extra);
    return reviseAcdriQuotation(db, uuid.parse(id), sheetSchema.parse(input), me.id, e);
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

/** Ask again for the approval of a quotation whose request was rejected or withdrawn (the same rates, a new reason). */
export async function askQuotationApprovalAgainAction(id: string, reason: string) {
  return runAction("quotes.edit", async (me) => {
    const qid = uuid.parse(id);
    const [q] = await db.select().from(quotations).where(eq(quotations.id, qid));
    if (!q || q.layout !== "ACDRI") throw new UserFacingError("This quotation could not be found.");
    if (q.status !== "DRAFT" || q.approvalState !== "REJECTED") throw new UserFacingError("Only a draft whose approval was not given can ask again.");
    const why = cleanReason(reason);
    if (!why.ok) throw new UserFacingError(why.message);
    const req = await raiseFlow(db, { ruleKey: "quote_special_rate", subjectKind: "quote_rate", subjectId: qid, subjectLabel: `Quotation ${q.quoteNo}`, link: `/quotations/${qid}`, deptCode: q.deptCode, summary: `Quotation ${q.quoteNo}: rates or discount asked for again`, reason: why.reason, requestedBy: me.id, checkRequester: false });
    await db.update(quotations).set({ approvalState: "WAITING", approvalRequestId: req.id }).where(eq(quotations.id, qid));
    return { id: req.id };
  });
}

/** Escalate a suspicious customer (approval table row 23: HOD, then AGM, then MD). Approved = the red flag is set. */
export async function escalateCompanyAction(companyId: string, reason: string) {
  return runAction("quotes.view", async (me) => {
    const { crmCompanies } = await import("@/db/schema");
    const cid = uuid.parse(companyId);
    const [c] = await db.select().from(crmCompanies).where(eq(crmCompanies.id, cid));
    if (!c) throw new UserFacingError("This company could not be found.");
    if (c.redFlag) throw new UserFacingError("This company already has a red flag.");
    const req = await raiseFlow(db, { ruleKey: "suspicious_party_escalation", subjectKind: "company_flag", subjectId: cid, subjectLabel: c.name, link: `/crm/companies/${cid}`, summary: `Escalation: ${c.name} looks suspicious`, reason, requestedBy: me.id, checkRequester: false });
    return { id: req.id };
  });
}

export async function addCompanyIssueAction(companyId: string, note: string) {
  return runAction("quotes.edit", async (me) => {
    await addCompanyIssue(db, uuid.parse(companyId), note, me.id);
    return {};
  });
}
