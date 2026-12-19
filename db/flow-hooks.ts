/**
 * What each module does with the answer to an approval request (db/flow-writer.ts registerFlowHook). Importing this file registers
 * them, so every action that raises or decides a request imports it. The flow itself knows nothing about these modules.
 *
 *   quote_rate      a quotation with a special rate, a rate deviation or a special discount (row 1)
 *   quote_revision  a revision, amendment or supplementary quotation (rows 1 to 3)
 *   quote_special   a customer's special rate (row 1)
 *   rate_contract   a customer rate contract (row 17)
 *   company_flag    an escalation of a suspicious customer (row 23): approved = the red flag is set
 */
import { eq } from "drizzle-orm";
import { reportActivity } from "../lib/auth/actor";
import { withReason } from "@/lib/reason";
import { applyRevision } from "./quote-acdri-writer";
import { registerFlowHook } from "./flow-writer";
import { crmCompanies, quoteRateContracts, quoteRates, quoteRevisions, quotations } from "./schema";

registerFlowHook("quote_rate", {
  onApproved: async (tx, r) => void (await tx.update(quotations).set({ approvalState: "APPROVED" }).where(eq(quotations.id, r.subjectId ?? ""))),
  onRejected: async (tx, r) => void (await tx.update(quotations).set({ approvalState: "REJECTED" }).where(eq(quotations.id, r.subjectId ?? ""))),
  onCancelled: async (tx, r) => void (await tx.update(quotations).set({ approvalState: "REJECTED" }).where(eq(quotations.id, r.subjectId ?? ""))),
});

registerFlowHook("quote_revision", {
  onApproved: async (tx, r) => {
    if (r.subjectId) await applyRevision(tx, r.subjectId);
  },
  onRejected: async (tx, r) => void (await tx.update(quoteRevisions).set({ status: "REJECTED" }).where(eq(quoteRevisions.id, r.subjectId ?? ""))),
  onCancelled: async (tx, r) => void (await tx.update(quoteRevisions).set({ status: "CANCELLED" }).where(eq(quoteRevisions.id, r.subjectId ?? ""))),
});

registerFlowHook("quote_special", {
  onApproved: async (tx, r) => void (await tx.update(quoteRates).set({ status: "ACTIVE" }).where(eq(quoteRates.id, r.subjectId ?? ""))),
  onRejected: async (tx, r) => void (await tx.update(quoteRates).set({ status: "REJECTED" }).where(eq(quoteRates.id, r.subjectId ?? ""))),
  onCancelled: async (tx, r) => void (await tx.update(quoteRates).set({ status: "CANCELLED" }).where(eq(quoteRates.id, r.subjectId ?? ""))),
});

registerFlowHook("rate_contract", {
  onApproved: async (tx, r) => void (await tx.update(quoteRateContracts).set({ status: "ACTIVE" }).where(eq(quoteRateContracts.id, r.subjectId ?? ""))),
  onRejected: async (tx, r) => void (await tx.update(quoteRateContracts).set({ status: "REJECTED" }).where(eq(quoteRateContracts.id, r.subjectId ?? ""))),
  onCancelled: async (tx, r) => void (await tx.update(quoteRateContracts).set({ status: "CANCELLED" }).where(eq(quoteRateContracts.id, r.subjectId ?? ""))),
});

registerFlowHook("company_flag", {
  onApproved: async (tx, r) => {
    if (!r.subjectId) return;
    await tx.update(crmCompanies).set({ redFlag: true, redFlagReason: r.reason, redFlagAt: new Date(), redFlagRequestId: r.id }).where(eq(crmCompanies.id, r.subjectId));
    await reportActivity(tx, { area: "Quotations", action: "red flag", summary: withReason("A red flag was set on this company after the escalation was approved.", r.reason), entityType: "crm_company", entityId: r.subjectId });
  },
});
