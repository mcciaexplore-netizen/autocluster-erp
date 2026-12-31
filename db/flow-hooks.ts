/**
 * What each module does with the answer to an approval request (db/flow-writer.ts registerFlowHook). Importing this file registers
 * them, so every action that raises or decides a request imports it. The flow itself knows nothing about these modules.
 *
 *   quote_rate      a quotation with a special rate, a rate deviation or a special discount (row 1)
 *   quote_revision  a revision, amendment or supplementary quotation (rows 1 to 3)
 *   quote_special   a customer's special rate (row 1)
 *   rate_contract   a customer rate contract (row 17)
 *   company_flag    an escalation of a suspicious customer (row 23): approved = the red flag is set
 *   project_cancel  cancelling a project (row 4): approved = the project is cancelled
 *   plan_change     a change to a department's plan (rows 6 and 7): approved = the change is made
 *   lab_report      a test report: row 9 (final review) authorises it, row 8 (edit after authorisation) opens it for one amendment
 *   sales_order_cancel / invoice_doc_cancel   cancelling a confirmed sales order or a raised tax invoice (row 5): approved = it is cancelled
 *   purchase_vendor a vendor's registration or a change of its services (row 16): approved = the vendor may be sent orders
 *   purchase_request a purchase request (row 12): approved = Purchase may ask vendors for quotations
 *   purchase_pcs     a price comparison statement (row 13): approved = an order may be made to the chosen supplier
 *   purchase_order   a purchase order (row 14): approved = the order may be sent to the vendor; its request is then Converted
 *   purchase_order_amendment  a change to an approved order (row 15): approved = the change is applied and the old version kept
 *   purchase_vendor_contract  a fixed-rate contract with a vendor (row 17): approved = orders to that vendor need no new quotation or PCS
 *   adm_rate_change  a change to an Admin tenant's rent or electricity rate (row 21): approved = the new rent period or electricity term starts on its day
 *   inc_extension    a longer stay of an incubatee (row 20): approved = the agreement ends later
 *   trn_programme    a training programme (row 18): approved = registration opens
 */
import { eq } from "drizzle-orm";
import { reportActivity } from "../lib/auth/actor";
import { withReason } from "@/lib/reason";
import { applyRevision } from "./quote-acdri-writer";
import { applyProjectCancel, cancelRefused } from "./project-writer";
import { applyApprovedPlanChange, planRequestEnded } from "./project-plan-writer";
import { applyReportApproved, REPORT_SUBJECT, reportBeforeFinal, reportRequestEnded } from "./lab-report-writer";
import { applyInvoiceCancel, DOC_CANCEL_SUBJECT, invoiceCancelBeforeFinal, invoiceCancelRefused } from "./invoicing-doc-writer";
import { applySalesOrderCancel, salesOrderCancelRefused, SO_CANCEL_SUBJECT, soCancelBeforeFinal } from "./invoicing-so-writer";
import { applyRateApproved, RATE_SUBJECT, rateBeforeFinal, rateEnded } from "./admin-rate-writer";
import { registerFlowHook } from "./flow-writer";
import { EXTENSION_SUBJECT, extensionBeforeFinal, extensionDecided } from "./incubation-writer";
import { PROGRAMME_SUBJECT, programmeDecided } from "./training-writer";
import { CONTRACT_SUBJECT, GRN_REVERSAL_SUBJECT, GRN_SUBJECT, ORDER_SUBJECT, PCS_SUBJECT, REQUEST_SUBJECT, VENDOR_SUBJECT } from "./purchase-common";
import { applyContractApproved, contractEnded } from "./purchase-contract-writer";
import { applyGrnApproved, applyReversalApproved, beforeGrnApproved, grnEnded, reversalEnded } from "./purchase-grn-writer";
import { AMENDMENT_SUBJECT, amendmentEnded, applyAmendmentApproved, applyOrderApproved, beforeOrderApproved, orderEnded } from "./purchase-order-writer";
import { applyPcsApproved, pcsEnded } from "./purchase-pcs-writer";
import { applyRequestApproved, requestEnded } from "./purchase-request-writer";
import { applyVendorApproved, vendorRequestEnded } from "./purchase-vendor-writer";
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

registerFlowHook("project_cancel", {
  onApproved: async (tx, r) => {
    if (r.subjectId) await applyProjectCancel(tx, r.subjectId, r.reason, r.requestedBy);
  },
  onRejected: async (tx, r) => {
    if (r.subjectId) await cancelRefused(tx, r.subjectId, "rejected");
  },
  onCancelled: async (tx, r) => {
    if (r.subjectId) await cancelRefused(tx, r.subjectId, "withdrawn");
  },
});

registerFlowHook("plan_change", {
  onApproved: async (tx, r) => applyApprovedPlanChange(tx, r),
  onRejected: async (tx, r) => planRequestEnded(tx, r, "rejected"),
  onCancelled: async (tx, r) => planRequestEnded(tx, r, "withdrawn"),
});

registerFlowHook(SO_CANCEL_SUBJECT, {
  beforeFinalApproval: async (tx, r) => soCancelBeforeFinal(tx, r.subjectId),
  onApproved: async (tx, r) => {
    if (r.subjectId) await applySalesOrderCancel(tx, r.subjectId, r.reason, r.requestedBy);
  },
  onRejected: async (tx, r) => {
    if (r.subjectId) await salesOrderCancelRefused(tx, r.subjectId, "rejected");
  },
  onCancelled: async (tx, r) => {
    if (r.subjectId) await salesOrderCancelRefused(tx, r.subjectId, "withdrawn");
  },
});

registerFlowHook(DOC_CANCEL_SUBJECT, {
  beforeFinalApproval: async (tx, r) => invoiceCancelBeforeFinal(tx, r.subjectId),
  onApproved: async (tx, r) => {
    if (r.subjectId) await applyInvoiceCancel(tx, r.subjectId, r.reason, r.requestedBy);
  },
  onRejected: async (tx, r) => {
    if (r.subjectId) await invoiceCancelRefused(tx, r.subjectId, "rejected");
  },
  onCancelled: async (tx, r) => {
    if (r.subjectId) await invoiceCancelRefused(tx, r.subjectId, "withdrawn");
  },
});

registerFlowHook(REPORT_SUBJECT, {
  beforeFinalApproval: async (tx, r) => reportBeforeFinal(tx, r),
  onApproved: async (tx, r) => applyReportApproved(tx, r),
  onRejected: async (tx, r) => reportRequestEnded(tx, r, "rejected"),
  onCancelled: async (tx, r) => reportRequestEnded(tx, r, "withdrawn"),
});

registerFlowHook(VENDOR_SUBJECT, {
  onApproved: async (tx, r) => applyVendorApproved(tx, r),
  onRejected: async (tx, r) => vendorRequestEnded(tx, r, "rejected"),
  onCancelled: async (tx, r) => vendorRequestEnded(tx, r, "withdrawn"),
});

registerFlowHook(CONTRACT_SUBJECT, {
  onApproved: async (tx, r) => applyContractApproved(tx, r),
  onRejected: async (tx, r) => contractEnded(tx, r, "rejected"),
  onCancelled: async (tx, r) => contractEnded(tx, r, "withdrawn"),
});

registerFlowHook(REQUEST_SUBJECT, {
  onApproved: async (tx, r) => applyRequestApproved(tx, r),
  onRejected: async (tx, r) => requestEnded(tx, r, "rejected"),
  onCancelled: async (tx, r) => requestEnded(tx, r, "withdrawn"),
});

registerFlowHook(PCS_SUBJECT, {
  onApproved: async (tx, r) => applyPcsApproved(tx, r),
  onRejected: async (tx, r) => pcsEnded(tx, r, "rejected"),
  onCancelled: async (tx, r) => pcsEnded(tx, r, "withdrawn"),
});

registerFlowHook(ORDER_SUBJECT, {
  beforeFinalApproval: async (tx, r) => beforeOrderApproved(tx, r),
  onApproved: async (tx, r) => applyOrderApproved(tx, r),
  onRejected: async (tx, r) => orderEnded(tx, r, "rejected"),
  onCancelled: async (tx, r) => orderEnded(tx, r, "withdrawn"),
});

registerFlowHook(AMENDMENT_SUBJECT, {
  onApproved: async (tx, r) => applyAmendmentApproved(tx, r),
  onRejected: async (tx, r) => amendmentEnded(tx, r, "rejected"),
  onCancelled: async (tx, r) => amendmentEnded(tx, r, "withdrawn"),
});

// An emergency goods receipt (row 11) goes into stock when it is approved; reversing an accepted receipt (row 10) takes the goods out again.
registerFlowHook(GRN_SUBJECT, {
  beforeFinalApproval: async (tx, r) => beforeGrnApproved(tx, r),
  onApproved: async (tx, r) => applyGrnApproved(tx, r),
  onRejected: async (tx, r) => grnEnded(tx, r, "rejected"),
  onCancelled: async (tx, r) => grnEnded(tx, r, "withdrawn"),
});

registerFlowHook(GRN_REVERSAL_SUBJECT, {
  onApproved: async (tx, r) => applyReversalApproved(tx, r),
  onRejected: async (tx, r) => reversalEnded(tx, r, "rejected"),
  onCancelled: async (tx, r) => reversalEnded(tx, r, "withdrawn"),
});

// A change to an Admin tenant's rent or electricity (row 21): the new rent period or electricity term starts only when the MD's final approval is given.
registerFlowHook(RATE_SUBJECT, {
  beforeFinalApproval: async (tx, r) => rateBeforeFinal(tx, r),
  onApproved: async (tx, r) => applyRateApproved(tx, r),
  onRejected: async (tx, r) => rateEnded(tx, r, "rejected"),
  onCancelled: async (tx, r) => rateEnded(tx, r, "withdrawn"),
});

registerFlowHook(PROGRAMME_SUBJECT, {
  onApproved: async (tx, r) => programmeDecided(tx, r, "approved"),
  onRejected: async (tx, r) => programmeDecided(tx, r, "refused"),
  onCancelled: async (tx, r) => programmeDecided(tx, r, "withdrawn"),
});

// An incubatee's longer stay (row 20): the agreement's end date moves only when the final approval is given.
registerFlowHook(EXTENSION_SUBJECT, {
  beforeFinalApproval: async (tx, r) => extensionBeforeFinal(tx, r),
  onApproved: async (tx, r) => extensionDecided(tx, r, "APPROVED"),
  onRejected: async (tx, r) => extensionDecided(tx, r, "REJECTED"),
  onCancelled: async (tx, r) => extensionDecided(tx, r, "CANCELLED"),
});
