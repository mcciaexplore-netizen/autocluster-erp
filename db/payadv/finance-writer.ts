/**
 * The Finance stage actions of the Payment Desk: Received, Verified, Cash "Payment Done", NEFT "Record a Payment"
 * (multi-part), the payable calculation, the Cash "Bill passed for", GST settlement, the verifier's name correction,
 * Finance's own Send back / Reject, and the bulk runner. Port of the original lib/advice/finance-stage-actions.ts and
 * lib/advice/bulk-finance-actions.ts, plus the routes under app/api/admin/advice/[id]/.
 *
 * Every function takes the organisation (`fc.org`) and filters on it: a request id of another organisation is
 * "not found". Each one opens its own transaction, locks the request row FOR UPDATE, checks the stage with
 * `assertCanActOnStage` (the same rule the original's stage guards enforce: receive needs the authority's
 * recommendation, verify needs received, payment needs verified), writes its change AND its audit row, and only after
 * the commit sends the e-mail (which never fails the step). The double click and the two-Finance-users cases therefore
 * resolve in the lock: the loser sees the row already moved on and gets the original's 409 text.
 *
 * Results are `{ ok: true, data } | { ok: false, status, error }` (status = the HTTP code the original returned), because
 * the bulk runner turns 404 / 409 into "skipped" and anything else into "failed", exactly as the original does.
 *
 * Who may call each function (finance.receive, finance.verify, finance.pay_neft, finance.pay_cash, finance.reject,
 * finance.bulk) is decided by lib/payadv/actions/finance.ts; the two payment kinds are ALSO checked here per request,
 * so a role with only finance.pay_cash can never act on a NEFT request and the reverse (`fc.canPayNeft` / `fc.canPayCash`).
 */
import { and, count, eq, inArray, or, sql } from "drizzle-orm";
import type { DB, Tx } from "../client";
import {
  paMemberRoles,
  paOptions,
  paOrgMembers,
  paPaymentEntries,
  paRequests,
  paRoles,
  type PaOrganization,
  type PaRequest,
} from "../schema-payadv";
import { appUsers } from "../schema";
import { absoluteLink } from "../../lib/payadv/server-links";
import { editLinkPath } from "../../lib/payadv/links";
import { documentLabelFor, displayNoFor, type PaymentMode, type RequestTypeLabels } from "../../lib/payadv/document-identity";
import { notifyPaymentDone, notifyPaymentEntry, notifySentBack, notifySubmissionRejected, notifyVerified } from "../../lib/payadv/email/notify";
import type { OrgSettings } from "../../lib/payadv/org-settings";
import { DEFAULT_TDS_PERCENTAGES, calculatePayable, parseTdsRates } from "../../lib/payadv/payment-calculator";
import {
  StageGuardError,
  assertCanActOnStage,
  pipelineStageFor,
  stageCondition,
  type PipelineRow,
} from "../../lib/payadv/pipeline";
import { toPaise } from "../../lib/pricing";
import { billPassedForSchema, buildPayableCalculatorSchema, paymentEntrySchema, sendBackSchema, rejectSubmissionSchema } from "../../lib/payadv/validation/finance-actions";
import {
  BULK_ACTION_TABS,
  BULK_BASIC_PAYABLE_NOTE,
  BULK_CASH_VOUCHER_AMOUNT_NOTE,
  validatePaymentRow,
  type BulkAction,
  type BulkItemResult,
  type BulkRequest,
  type BulkResponse,
  type BulkRowError,
} from "../../lib/payadv/finance/bulk";
import { basicAmountOf, formatMoney } from "../../lib/payadv/finance/display";
import { approvalRecordsFor } from "./approval-writer";
import { writeAudit } from "./audit-writer";
import { RequestActionError, loadRequestTypeLabels, rejectRequest, sendBackRequest, type PaActor } from "./request-state-writer";

// ---------------------------------------------------------------------------------------------
// Shared types and helpers
// ---------------------------------------------------------------------------------------------

/** What a Finance action needs to know about who is acting; built from the PaContext by lib/payadv/finance/ctx.ts. */
export interface FinanceCtx {
  org: Pick<PaOrganization, "id" | "name" | "address" | "letterheadTitle" | "logoUrl" | "settings">;
  settings: Pick<OrgSettings, "editLinkDays">;
  actor: PaActor;
  /** The client address for the audit rows (null when unknown). */
  ip: string | null;
  /** finance.pay_neft / finance.pay_cash. */
  canPayNeft: boolean;
  canPayCash: boolean;
  /** Merged into the audit details; the bulk runner tags every row with { bulk, batchId, bulkBy }. */
  extra?: Record<string, unknown>;
  now?: Date;
}

export type StageActionResult<T> = { ok: true; data: T } | { ok: false; status: number; error: string };
const fail = (status: number, error: string) => ({ ok: false as const, status, error });

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const NOT_FOUND = "Not found";

/** 403 text when the person may not pay this kind of request (same sentences the original used, in the organisation's own terms). */
export function paymentRoleError(paymentMode: string): string {
  return paymentMode === "CASH"
    ? "You don't have permission to mark Cash Vouchers as paid. Ask your organisation administrator if you need it."
    : "You don't have permission to record NEFT payments, save the payable calculation and settle GST. Ask your organisation administrator if you need it.";
}

const pipelineRowOf = (r: PaRequest): PipelineRow => ({
  status: r.status,
  paymentMode: r.paymentMode,
  totalPaid: r.totalPaid,
  authorityApprovedAt: r.authorityApprovedAt,
  financeReceivedAt: r.financeReceivedAt,
  verifiedAt: r.verifiedAt,
  paymentDoneAt: r.paymentDoneAt,
  revisionCount: r.revisionCount,
});

/** Locks one request of this organisation FOR UPDATE (undefined when the id is malformed or belongs to another organisation). */
async function lockOne(tx: Tx, orgId: string, id: string): Promise<PaRequest | undefined> {
  if (!UUID_RE.test(id)) return undefined;
  const [row] = await tx.select().from(paRequests).where(and(eq(paRequests.id, id), eq(paRequests.orgId, orgId))).for("update");
  return row;
}

/** The stage guard: null when the step may be acted on now, otherwise the refusal (409, the original's wording). */
async function stageRefusal(tx: Tx, row: PaRequest, target: "RECEIVE" | "VERIFY" | "PAYMENT"): Promise<StageActionResult<never> | null> {
  const approvals = (await approvalRecordsFor(tx, row.orgId, [row.id])).get(row.id) ?? [];
  try {
    assertCanActOnStage(target, pipelineRowOf(row), row.stagePlan, approvals);
    return null;
  } catch (e) {
    if (e instanceof StageGuardError) return fail(409, e.message);
    throw e;
  }
}

/** An e-mail is a notification, never a gate: whatever happens in it, the step already committed. */
async function safely(send: () => Promise<unknown>) {
  try {
    await send();
  } catch (e) {
    console.error("[Payment Desk] e-mail after a Finance step failed", e);
  }
}

const audit = (tx: Tx, fc: FinanceCtx, requestId: string, action: string, details: Record<string, unknown>) =>
  writeAudit(tx, { orgId: fc.org.id, requestId, action, actor: fc.actor.name, actorUserId: fc.actor.userId, ip: fc.ip, details: { ...details, ...fc.extra } });

/** The facts every e-mail about a request carries. */
function mailFacts(r: PaRequest, labels: RequestTypeLabels) {
  const mode = r.paymentMode as PaymentMode;
  return {
    displayNo: displayNoFor(mode, r.serialNo, r.cashVoucherNo),
    documentLabel: documentLabelFor(mode, labels),
    submittedByName: r.submittedByName,
    payeeName: r.payeeName,
    amount: formatMoney(r.amount),
    formDate: r.formDate,
  };
}

// ---------------------------------------------------------------------------------------------
// Step 1: Received & In Process
// ---------------------------------------------------------------------------------------------

/** "Received & In Process". Records the Finance person who did it in the audit entry; sends no e-mail (as the original). */
export async function receiveRequest(db: DB, fc: FinanceCtx, id: string): Promise<StageActionResult<{ financeReceivedAt: Date }>> {
  const now = fc.now ?? new Date();
  return db.transaction(async (tx): Promise<StageActionResult<{ financeReceivedAt: Date }>> => {
    const r = await lockOne(tx, fc.org.id, id);
    if (!r) return fail(404, NOT_FOUND);
    const refused = await stageRefusal(tx, r, "RECEIVE");
    if (refused) return refused;
    await tx.update(paRequests).set({ financeReceivedAt: now, updatedAt: now }).where(and(eq(paRequests.id, r.id), eq(paRequests.orgId, fc.org.id)));
    await audit(tx, fc, r.id, "FINANCE_RECEIVED", { receivedBy: fc.actor.name });
    return { ok: true, data: { financeReceivedAt: now } };
  });
}

// ---------------------------------------------------------------------------------------------
// Step 2: Verified
// ---------------------------------------------------------------------------------------------

/** Finance verifies; verified_by is the signed-in person; e-mails the submitter after commit. */
export async function verifyRequest(db: DB, fc: FinanceCtx, id: string): Promise<StageActionResult<{ verifiedAt: Date }>> {
  const now = fc.now ?? new Date();
  const done = await db.transaction(async (tx): Promise<StageActionResult<{ verifiedAt: Date; row: PaRequest; labels: RequestTypeLabels }>> => {
    const r = await lockOne(tx, fc.org.id, id);
    if (!r) return fail(404, NOT_FOUND);
    const refused = await stageRefusal(tx, r, "VERIFY");
    if (refused) return refused;
    await tx.update(paRequests).set({ verifiedAt: now, verifiedBy: fc.actor.name, updatedAt: now }).where(and(eq(paRequests.id, r.id), eq(paRequests.orgId, fc.org.id)));
    await audit(tx, fc, r.id, "VERIFIED", { verifiedBy: fc.actor.name });
    return { ok: true, data: { verifiedAt: now, row: r, labels: await loadRequestTypeLabels(tx, fc.org.id) } };
  });
  if (!done.ok) return done;
  const { row, labels } = done.data;
  await safely(() => notifyVerified(fc.org, { ...mailFacts(row, labels), verifiedBy: fc.actor.name }, row.submittedByEmail, { requestId: row.id }));
  return { ok: true, data: { verifiedAt: now } };
}

// ---------------------------------------------------------------------------------------------
// Cash: Bill passed for, and the terminal "Mark Payment Done"
// ---------------------------------------------------------------------------------------------

/**
 * Saves a Cash Voucher's "Bill passed for Rs." (it must be above 0 and at most the voucher amount). Port of the Cash branch of
 * PATCH app/api/admin/advice/[id]/route.ts: a body that is not a number is "Invalid data", a paid voucher can no longer be edited,
 * and nothing else is checked or audited there (no stage rule, no audit row). The permission (finance.pay_cash) is the ERP1 gate.
 */
export async function saveBillPassedFor(db: DB, fc: FinanceCtx, id: string, billPassedFor: unknown): Promise<StageActionResult<{ billPassedFor: string }>> {
  const now = fc.now ?? new Date();
  return db.transaction(async (tx): Promise<StageActionResult<{ billPassedFor: string }>> => {
    const r = await lockOne(tx, fc.org.id, id);
    if (!r) return fail(404, NOT_FOUND);
    if (r.paymentMode !== "CASH") return fail(409, "Bill passed for Rs. is only saved on a Cash Voucher.");
    if (!fc.canPayCash) return fail(403, paymentRoleError("CASH"));
    if (typeof billPassedFor !== "number" || Number.isNaN(billPassedFor) || !Number.isFinite(billPassedFor)) return fail(400, "Invalid data");
    if (r.status === "APPROVED") return fail(409, "This Cash Voucher is already paid and can no longer be edited.");
    const check = billPassedForSchema(Number(r.amount)).safeParse(billPassedFor);
    if (!check.success) return fail(400, check.error.issues[0]?.message ?? "Invalid amount");
    await tx.update(paRequests).set({ billPassedFor: check.data.toFixed(2), updatedAt: now }).where(and(eq(paRequests.id, r.id), eq(paRequests.orgId, fc.org.id)));
    return { ok: true, data: { billPassedFor: check.data.toFixed(2) } };
  });
}

/**
 * The Cash Voucher's terminal "Mark Payment Done". `bodyBillPassedFor` is the optional number a caller passed; the stored
 * Bill passed for is used otherwise, exactly as before. Writes status APPROVED and the approved_at / approved_by_name pair
 * the Excel export and the PDF read, like the original.
 */
export async function markCashPaymentDone(db: DB, fc: FinanceCtx, id: string, bodyBillPassedFor?: unknown): Promise<StageActionResult<{ paymentDoneAt: Date }>> {
  const now = fc.now ?? new Date();
  const done = await db.transaction(async (tx): Promise<StageActionResult<{ row: PaRequest; labels: RequestTypeLabels }>> => {
    const r = await lockOne(tx, fc.org.id, id);
    if (!r) return fail(404, NOT_FOUND);
    // The original checks the role against the request's own payment mode (ownsSubmissionType), then the steps in this order.
    if (!(r.paymentMode === "NEFT" ? fc.canPayNeft : fc.canPayCash)) return fail(403, paymentRoleError(r.paymentMode));
    if (!r.verifiedAt) return fail(409, "Must be verified before Payment Done.");
    if (r.paymentDoneAt || r.status === "APPROVED") return fail(409, "Already marked Payment Done.");
    const refused = await stageRefusal(tx, r, "PAYMENT"); // the request's own approval steps (not in the original)
    if (refused) return refused;
    const input = typeof bodyBillPassedFor === "number" ? bodyBillPassedFor : r.billPassedFor ? Number(r.billPassedFor) : undefined;
    if (input === undefined) return fail(400, "Bill passed for Rs. must be filled before marking Payment Done.");
    const check = billPassedForSchema(Number(r.amount)).safeParse(input);
    if (!check.success) return fail(400, check.error.issues[0]?.message ?? "Invalid amount");
    await tx
      .update(paRequests)
      .set({ paymentDoneAt: now, paymentDoneBy: fc.actor.name, billPassedFor: check.data.toFixed(2), status: "APPROVED", approvedAt: now, approvedByName: fc.actor.name, updatedAt: now })
      .where(and(eq(paRequests.id, r.id), eq(paRequests.orgId, fc.org.id)));
    await audit(tx, fc, r.id, "PAYMENT_DONE", { paymentDoneBy: fc.actor.name, billPassedFor: check.data });
    return { ok: true, data: { row: r, labels: await loadRequestTypeLabels(tx, fc.org.id) } };
  });
  if (!done.ok) return done;
  const { row, labels } = done.data;
  await safely(() => notifyPaymentDone(fc.org, mailFacts(row, labels), row.submittedByEmail, { requestId: row.id }));
  return { ok: true, data: { paymentDoneAt: now } };
}

// ---------------------------------------------------------------------------------------------
// NEFT: payable calculation, payment entries, GST
// ---------------------------------------------------------------------------------------------

/** The organisation's allowed TDS rates (list TDS_RATE), as numbers; a new organisation's default list when it has none. */
export async function loadTdsRates(db: DB | Tx, orgId: string): Promise<number[]> {
  const rows = await db
    .select({ value: paOptions.value })
    .from(paOptions)
    .where(and(eq(paOptions.orgId, orgId), eq(paOptions.listKey, "TDS_RATE"), eq(paOptions.isActive, true)))
    .orderBy(paOptions.sortOrder);
  const rates = parseTdsRates(rows.map((r) => r.value));
  return rates.length ? rates : [...DEFAULT_TDS_PERCENTAGES];
}

async function entryCount(tx: Tx, orgId: string, requestId: string): Promise<number> {
  const [r] = await tx.select({ n: count() }).from(paPaymentEntries).where(and(eq(paPaymentEntries.orgId, orgId), eq(paPaymentEntries.requestId, requestId)));
  return r?.n ?? 0;
}

export interface PayableSaved {
  payableAmount: string;
  arrearsTdsAmount: string;
  currentTdsAmount: string;
  totalTdsAmount: string;
}

/**
 * Saves Finance's Arrears / TDS payable calculation (Payable = Basic - TDS(Basic) - TDS(Arrears), one shared rate), for a NEFT
 * request after Verification. Locked once a payment has been recorded; the saved payable caps every later payment.
 */
export async function savePayableCalculation(db: DB, fc: FinanceCtx, id: string, body: unknown): Promise<StageActionResult<PayableSaved>> {
  const now = fc.now ?? new Date();
  return db.transaction(async (tx): Promise<StageActionResult<PayableSaved>> => {
    const r = await lockOne(tx, fc.org.id, id);
    if (!r) return fail(404, NOT_FOUND);
    if (r.paymentMode !== "NEFT") return fail(409, "The payable calculation is only available for NEFT Payment Advices.");
    if (!fc.canPayNeft) return fail(403, paymentRoleError("NEFT"));
    if (!r.verifiedAt) return fail(409, "Verify this submission before saving its payable calculation.");
    const parsed = buildPayableCalculatorSchema(await loadTdsRates(tx, fc.org.id)).safeParse(body);
    if (!parsed.success) return fail(400, parsed.error.issues[0]?.message ?? "Invalid calculator data");
    if (r.status === "APPROVED") return fail(409, "This submission is already fully paid; its calculation is read-only.");
    if (r.status !== "SUBMITTED") return fail(409, "The payable calculation is unavailable while this submission is not active.");
    if ((await entryCount(tx, fc.org.id, r.id)) > 0) return fail(409, "The payable calculation is locked once a payment has been recorded.");
    const basic = Number(basicAmountOf(r));
    if (!Number.isFinite(basic) || basic <= 0) return fail(409, "Basic Amount is unavailable for this submission; contact Accounts before paying it.");
    const calculation = calculatePayable({ basicAmount: basic, arrearsAmount: parsed.data.arrearsAmount, currentTdsPercent: parsed.data.currentTdsPercent });
    if (calculation.payableAmount <= 0) return fail(400, "The calculated Payable Amount must be greater than 0.");
    const arrears = parsed.data.arrearsAmount ?? 0;
    await tx
      .update(paRequests)
      .set({
        arrearsAmount: arrears.toFixed(2),
        // A compatibility mirror (the calculator has one shared rate and cannot store a different Arrears TDS percentage).
        arrearsTdsPercent: parsed.data.currentTdsPercent.toFixed(2),
        currentTdsPercent: parsed.data.currentTdsPercent.toFixed(2),
        payableAmount: calculation.payableAmount.toFixed(2),
        updatedAt: now,
      })
      .where(and(eq(paRequests.id, r.id), eq(paRequests.orgId, fc.org.id)));
    await audit(tx, fc, r.id, "PAYABLE_CALCULATION_SAVED", {
      arrearsAmount: arrears,
      arrearsTdsPercent: parsed.data.currentTdsPercent,
      currentTdsPercent: parsed.data.currentTdsPercent,
      payableAmount: calculation.payableAmount,
    });
    return {
      ok: true,
      data: {
        payableAmount: calculation.payableAmount.toFixed(2),
        arrearsTdsAmount: calculation.arrearsTdsAmount.toFixed(2),
        currentTdsAmount: calculation.currentTdsAmount.toFixed(2),
        totalTdsAmount: calculation.totalTdsAmount.toFixed(2),
      },
    };
  });
}

export type NeftPaymentData = { totalPaid: string; remaining: string; payableAmount: string; isFinal: boolean; paidAt: Date };

/**
 * NEFT "Record a Payment": one pa_payment_entries row, capped at the remaining balance inside the request's row lock; the entry
 * that reaches the payable amount settles the request (status APPROVED). `expectedTotalPaid` (bulk only) is the total paid the
 * person saw: if another payment was recorded in the meantime the entry is refused rather than recorded on top of it.
 * `payableFromBasicIfUnset` (bulk only): a request with no saved payable calculation is paid on its Basic amount with no
 * deductions; that calculation (TDS 0, no arrears) is saved in the same transaction, before the entry, with its own
 * PAYABLE_CALCULATION_SAVED audit row. Every check runs before any write, and an error in any write rolls everything back.
 */
export async function recordNeftPayment(
  db: DB,
  fc: FinanceCtx,
  id: string,
  body: unknown,
  opts: { expectedTotalPaid?: string; payableFromBasicIfUnset?: boolean } = {},
): Promise<StageActionResult<NeftPaymentData>> {
  const now = fc.now ?? new Date();
  const result = await db.transaction(async (tx): Promise<StageActionResult<NeftPaymentData & { row: PaRequest; remarks: string; entryAmount: number; labels: RequestTypeLabels }>> => {
    const r = await lockOne(tx, fc.org.id, id);
    if (!r) return fail(404, NOT_FOUND);
    if (r.paymentMode !== "NEFT") return fail(409, "Record a Payment is only available for NEFT Payment Advices.");
    if (!fc.canPayNeft) return fail(403, paymentRoleError("NEFT"));
    if (!r.verifiedAt) return fail(409, "Must be verified before recording a payment.");
    const parsed = paymentEntrySchema.safeParse(body);
    if (!parsed.success) return fail(400, parsed.error.issues[0]?.message ?? "Invalid data");
    if (r.status === "APPROVED") return fail(409, "This advice is already fully settled.");
    if (r.status !== "SUBMITTED") return fail(409, "Payments can only be recorded against an active submission.");
    const refused = await stageRefusal(tx, r, "PAYMENT"); // the request's own approval steps (not in the original)
    if (refused) return refused;
    if (!r.payableAmount && !opts.payableFromBasicIfUnset) return fail(400, "Save the Arrears/TDS payable calculation before recording a payment.");

    const totalPaidPaise = toPaise(r.totalPaid);
    const setFromBasic = !r.payableAmount;
    let payableAmount = r.payableAmount;
    if (setFromBasic) {
      const basic = Number(basicAmountOf(r));
      if (!Number.isFinite(basic) || basic <= 0) return fail(409, "Basic Amount is unavailable for this submission; contact Accounts before paying it.");
      // No saved calculation means no payment yet (a payment needs one).
      if (totalPaidPaise !== 0) return fail(409, "This advice has payments but no payable calculation. Open it and check before paying.");
      payableAmount = basic.toFixed(2);
    }
    const payablePaise = toPaise(payableAmount!);
    if (opts.expectedTotalPaid !== undefined && toPaise(opts.expectedTotalPaid) !== totalPaidPaise) {
      return fail(409, "Another payment was recorded on this advice meanwhile. Reload and check the balance.");
    }
    const amountPaise = toPaise(parsed.data.amount);
    const remainingPaise = payablePaise - totalPaidPaise;
    if (amountPaise > remainingPaise) return fail(400, `Amount exceeds the remaining balance of ₹ ${formatMoney(remainingPaise / 100)}.`);

    const newTotalPaidPaise = totalPaidPaise + amountPaise;
    const newTotalPaid = (newTotalPaidPaise / 100).toFixed(2);
    const isFinal = newTotalPaidPaise >= payablePaise;
    const remarks = parsed.data.remarks ?? "";

    if (setFromBasic) {
      // Same fields and audit action as saving the calculator with TDS 0% and no arrears.
      await tx
        .update(paRequests)
        .set({ arrearsAmount: "0.00", arrearsTdsPercent: "0.00", currentTdsPercent: "0.00", payableAmount, updatedAt: now })
        .where(and(eq(paRequests.id, r.id), eq(paRequests.orgId, fc.org.id)));
      await audit(tx, fc, r.id, "PAYABLE_CALCULATION_SAVED", { arrearsAmount: 0, arrearsTdsPercent: 0, currentTdsPercent: 0, payableAmount: Number(payableAmount), note: BULK_BASIC_PAYABLE_NOTE });
    }
    await tx.insert(paPaymentEntries).values({ orgId: fc.org.id, requestId: r.id, amount: parsed.data.amount.toFixed(2), remarks, paidAt: now, paidBy: fc.actor.name });
    await tx
      .update(paRequests)
      .set({ totalPaid: newTotalPaid, updatedAt: now, ...(isFinal ? { status: "APPROVED", approvedAt: now, approvedByName: fc.actor.name } : {}) })
      .where(and(eq(paRequests.id, r.id), eq(paRequests.orgId, fc.org.id)));
    await audit(tx, fc, r.id, "PAYMENT_ENTRY_RECORDED", { amount: parsed.data.amount, remarks, totalPaid: newTotalPaid, payableAmount, isFinal });
    return {
      ok: true,
      data: {
        totalPaid: newTotalPaid,
        remaining: ((payablePaise - newTotalPaidPaise) / 100).toFixed(2),
        payableAmount: payableAmount!,
        isFinal,
        paidAt: now,
        row: r,
        remarks,
        entryAmount: parsed.data.amount,
        labels: await loadRequestTypeLabels(tx, fc.org.id),
      },
    };
  });
  if (!result.ok) return result;
  const { row, remarks, entryAmount, labels, ...data } = result.data;
  await safely(() =>
    notifyPaymentEntry(
      fc.org,
      {
        displayNo: displayNoFor("NEFT", row.serialNo, row.cashVoucherNo),
        submittedByName: row.submittedByName,
        documentLabel: documentLabelFor("NEFT", labels),
        payeeName: row.payeeName,
        entryAmount: formatMoney(entryAmount),
        remarks,
        isFinal: data.isFinal,
        totalPaid: formatMoney(data.totalPaid),
        payableAmount: formatMoney(data.payableAmount),
        remaining: formatMoney(data.remaining),
        formDate: row.formDate,
      },
      row.submittedByEmail,
      { requestId: row.id },
    ),
  );
  return { ok: true, data };
}

/** The independent Yes/No GST settlement flag of a NEFT request with GST, after Verification (it stays actionable after full payment). */
export async function settleGst(db: DB, fc: FinanceCtx, id: string): Promise<StageActionResult<{ gstSettledBy: string; gstSettledAt: Date }>> {
  const now = fc.now ?? new Date();
  // The original checks the role before it looks at the request.
  if (!fc.canPayNeft) return fail(403, "Your account cannot record GST settlements.");
  return db.transaction(async (tx): Promise<StageActionResult<{ gstSettledBy: string; gstSettledAt: Date }>> => {
    const r = await lockOne(tx, fc.org.id, id);
    if (!r) return fail(404, NOT_FOUND);
    if (r.paymentMode !== "NEFT" || Number(r.gstAmount ?? 0) <= 0) return fail(409, "GST settlement tracking is only available for Payment Advice with GST.");
    if (!r.verifiedAt) return fail(409, "Verify this Payment Advice before recording GST settlement.");
    if (r.status !== "SUBMITTED" && r.status !== "APPROVED") return fail(409, "GST settlement is unavailable while this submission is not active.");
    if (r.gstSettled) return fail(409, "GST has already been marked as settled.");
    await tx
      .update(paRequests)
      .set({ gstSettled: true, gstSettledBy: fc.actor.name, gstSettledAt: now, updatedAt: now })
      .where(and(eq(paRequests.id, r.id), eq(paRequests.orgId, fc.org.id)));
    await audit(tx, fc, r.id, "GST_SETTLEMENT_RECORDED", { gstSettled: true });
    return { ok: true, data: { gstSettledBy: fc.actor.name, gstSettledAt: now } };
  });
}

// ---------------------------------------------------------------------------------------------
// Name correction
// ---------------------------------------------------------------------------------------------

/** The names the "Verified by" correction may choose: the organisation's active people who may verify (finance.verify). */
export async function listVerifierNames(db: DB | Tx, orgId: string): Promise<string[]> {
  const rows = await db
    .selectDistinct({ name: appUsers.fullName })
    .from(paOrgMembers)
    .innerJoin(appUsers, eq(appUsers.id, paOrgMembers.appUserId))
    .innerJoin(paMemberRoles, eq(paMemberRoles.memberId, paOrgMembers.id))
    .innerJoin(paRoles, and(eq(paRoles.id, paMemberRoles.roleId), eq(paRoles.orgId, orgId)))
    .where(and(eq(paOrgMembers.orgId, orgId), eq(paOrgMembers.isActive, true), sql`'finance.verify' = any(${paRoles.permissions})`))
    .orderBy(appUsers.fullName);
  return rows.map((r) => r.name);
}

/**
 * Narrow correction path (not an undo): fixes ONLY `verified_by`, when the wrong name was recorded. `verified_at` is left
 * untouched and the submitter is not e-mailed again. The new name must be one of the organisation's verifiers.
 */
export async function correctVerifierName(db: DB, fc: FinanceCtx, id: string, newName: unknown): Promise<StageActionResult<{ verifiedBy: string }>> {
  const now = fc.now ?? new Date();
  const allowed = await listVerifierNames(db, fc.org.id);
  return db.transaction(async (tx): Promise<StageActionResult<{ verifiedBy: string }>> => {
    const r = await lockOne(tx, fc.org.id, id);
    if (!r) return fail(404, NOT_FOUND);
    if (!r.verifiedAt) return fail(409, "Not yet verified - nothing to correct.");
    const name = typeof newName === "string" ? newName.trim() : "";
    if (!name || !allowed.includes(name)) return fail(400, "Choose one of the names in the list.");
    if (r.verifiedBy === name) return fail(409, "That's already the recorded name.");
    await tx.update(paRequests).set({ verifiedBy: name, updatedAt: now }).where(and(eq(paRequests.id, r.id), eq(paRequests.orgId, fc.org.id)));
    await audit(tx, fc, r.id, "VERIFIER_NAME_CORRECTED", { oldVerifiedBy: r.verifiedBy, newVerifiedBy: name });
    return { ok: true, data: { verifiedBy: name } };
  });
}

// ---------------------------------------------------------------------------------------------
// Send back and Reject (Finance's own buttons; the state change itself is shared with the authority: request-state-writer.ts)
// ---------------------------------------------------------------------------------------------

const refusal = (e: unknown): StageActionResult<never> | null => (e instanceof RequestActionError ? fail(e.status, e.message) : null);

/** Sends a request back to the submitter with remarks (a fresh one-time edit link), then e-mails them. Refused once a payment is recorded. */
export async function financeSendBack(db: DB, fc: FinanceCtx, id: string, body: unknown): Promise<StageActionResult<{ editToken: string; editTokenExpiresAt: Date }>> {
  const parsed = sendBackSchema.safeParse(body);
  if (!parsed.success) return fail(400, parsed.error.issues[0]?.message ?? "Remarks are required");
  if (!UUID_RE.test(id)) return fail(404, NOT_FOUND);
  try {
    const done = await db.transaction(async (tx) => ({
      sent: await sendBackRequest(tx, { orgId: fc.org.id, requestId: id, actor: fc.actor, remarks: parsed.data.adminRemarks, settings: fc.settings, now: fc.now, details: fc.extra, ip: fc.ip }),
      labels: await loadRequestTypeLabels(tx, fc.org.id),
    }));
    const row = done.sent.request;
    const link = await absoluteLink(editLinkPath(done.sent.editToken));
    await safely(() =>
      notifySentBack(
        fc.org,
        { ...mailFacts(row, done.labels), sentBackBy: fc.actor.name, remarks: parsed.data.adminRemarks, editLink: link },
        row.submittedByEmail,
        { requestId: row.id },
      ),
    );
    return { ok: true, data: { editToken: done.sent.editToken, editTokenExpiresAt: done.sent.editTokenExpiresAt } };
  } catch (e) {
    const r = refusal(e);
    if (r) return r;
    throw e;
  }
}

/** Permanently rejects a request (its number is never reused), then e-mails the submitter. Refused once a payment is recorded. */
export async function financeReject(db: DB, fc: FinanceCtx, id: string, body: unknown): Promise<StageActionResult<{ rejectedAt: Date }>> {
  const parsed = rejectSubmissionSchema.safeParse(body);
  if (!parsed.success) return fail(400, parsed.error.issues[0]?.message ?? "Remarks are required");
  if (!UUID_RE.test(id)) return fail(404, NOT_FOUND);
  try {
    const done = await db.transaction(async (tx) => ({
      row: await rejectRequest(tx, { orgId: fc.org.id, requestId: id, actor: fc.actor, remarks: parsed.data.remarks, now: fc.now, details: fc.extra, ip: fc.ip }),
      labels: await loadRequestTypeLabels(tx, fc.org.id),
    }));
    const row = done.row;
    const { amount, ...facts } = mailFacts(row, done.labels);
    await safely(() => notifySubmissionRejected(fc.org, { displayNo: facts.displayNo, documentLabel: facts.documentLabel, submittedByName: facts.submittedByName, rejectedBy: fc.actor.name, remarks: parsed.data.remarks, payeeName: facts.payeeName, amount }, row.submittedByEmail, { requestId: row.id }));
    return { ok: true, data: { rejectedAt: row.rejectedAt ?? new Date() } };
  } catch (e) {
    const r = refusal(e);
    if (r) return r;
    throw e;
  }
}

// ---------------------------------------------------------------------------------------------
// Bulk
// ---------------------------------------------------------------------------------------------

const STAGE_NAME: Record<BulkAction, string> = { receive: "Awaiting Finance Review", verify: "Received & In Process", payment: "Verified, Ready for Payment" };

const referenceOf = (r: Pick<PaRequest, "paymentMode" | "serialNo" | "cashVoucherNo">) => displayNoFor(r.paymentMode as PaymentMode, r.serialNo, r.cashVoucherNo);

/**
 * Runs one bulk request (already parsed with `bulkRequestSchema`). Items are processed one by one through the same functions
 * the single actions use; a failure never stops the others (404 / 409 count as skipped, anything else as failed). `deadlineMs`
 * keeps the loop inside the time limit of the caller; items not reached are reported as not processed.
 */
export async function runBulkFinanceAction(db: DB, fc: FinanceCtx, request: BulkRequest, opts: { deadlineMs?: number } = {}): Promise<BulkResponse> {
  const ids = request.items.map((item) => item.id).filter((id) => UUID_RE.test(id));
  const loaded = ids.length ? await db.select().from(paRequests).where(and(eq(paRequests.orgId, fc.org.id), inArray(paRequests.id, ids))) : [];
  const rows = new Map(loaded.map((r) => [r.id, r]));
  const approvals = await approvalRecordsFor(db, fc.org.id, ids);
  const stageConditions = BULK_ACTION_TABS[request.action].map((tab) => stageCondition(tab)!);
  const eligibleRows = ids.length ? await db.select({ id: paRequests.id }).from(paRequests).where(and(eq(paRequests.orgId, fc.org.id), inArray(paRequests.id, ids), stageConditions.length === 1 ? stageConditions[0] : or(...stageConditions))) : [];
  const eligible = new Set(eligibleRows.map((r) => r.id));

  const skipped: BulkItemResult[] = [];
  const runnable: BulkRequest["items"] = [];
  for (const item of request.items) {
    const row = rows.get(item.id);
    if (!row) {
      skipped.push({ id: item.id, reference: item.id, outcome: "skipped", message: "Not found." });
      continue;
    }
    const reference = referenceOf(row);
    if (!eligible.has(item.id)) {
      skipped.push({ id: item.id, reference, outcome: "skipped", message: `No longer in ${STAGE_NAME[request.action]} (now: ${pipelineStageFor(pipelineRowOf(row), row.stagePlan, approvals.get(row.id) ?? [])}).` });
      continue;
    }
    if (request.action === "payment" && !(row.paymentMode === "NEFT" ? fc.canPayNeft : fc.canPayCash)) {
      skipped.push({ id: item.id, reference, outcome: "skipped", message: `Your role cannot record payments for ${row.paymentMode === "NEFT" ? "Payment Advices" : "Cash Vouchers"}.` });
      continue;
    }
    runnable.push(item);
  }

  if (request.action === "payment") {
    const errors: BulkRowError[] = [];
    for (const item of runnable) {
      const row = rows.get(item.id)!;
      const error = validatePaymentRow({ ...row, basicAmount: basicAmountOf(row) }, item);
      if (error) errors.push({ id: item.id, reference: referenceOf(row), error });
    }
    if (errors.length) return { kind: "invalid", errors };
  }
  if (request.dryRun) return { kind: "checked", skipped };

  const batchFc: FinanceCtx = { ...fc, extra: { ...fc.extra, bulk: true, batchId: request.batchId, bulkBy: fc.actor.name } };
  const deadline = opts.deadlineMs ?? Date.now() + 45_000;
  const results: BulkItemResult[] = [...skipped];
  for (const item of runnable) {
    const row = rows.get(item.id)!;
    const reference = referenceOf(row);
    if (Date.now() > deadline) {
      results.push({ id: item.id, reference, outcome: "failed", message: "Not processed: time limit reached. Run it again." });
      continue;
    }
    let result: StageActionResult<unknown>;
    try {
      if (request.action === "receive") result = await receiveRequest(db, batchFc, item.id);
      else if (request.action === "verify") result = await verifyRequest(db, batchFc, item.id);
      else if (row.paymentMode === "NEFT") {
        // Basic payment only: GST is never touched here (it is settled separately per item). UTR goes into remarks only when given.
        // No saved payable calculation: paid on Basic, no deductions.
        result = await recordNeftPayment(db, batchFc, item.id, { amount: item.amount, ...(item.reference ? { remarks: `UTR / Ref: ${item.reference}` } : {}) }, { expectedTotalPaid: item.expectedTotalPaid, payableFromBasicIfUnset: true });
      } else if (!row.billPassedFor) {
        result = await markCashPaymentDone(db, { ...batchFc, extra: { ...batchFc.extra, note: BULK_CASH_VOUCHER_AMOUNT_NOTE } }, item.id, Number(row.amount));
      } else {
        result = await markCashPaymentDone(db, batchFc, item.id);
      }
    } catch (error) {
      console.error("[Bulk] item failed", item.id, error instanceof Error ? error.message : error);
      results.push({ id: item.id, reference, outcome: "failed", message: "Unexpected error. Nothing was changed for this item." });
      continue;
    }
    if (result.ok) {
      const data = result.data as { isFinal?: boolean };
      const message =
        request.action === "receive"
          ? "Marked Received & In Process."
          : request.action === "verify"
            ? "Verified. Submitter emailed."
            : row.paymentMode === "NEFT"
              ? data.isFinal
                ? "Payment recorded. Fully settled. Submitter emailed."
                : "Partial payment recorded. Submitter emailed."
              : "Payment Done. Submitter emailed.";
      results.push({ id: item.id, reference, outcome: "done", message });
    } else {
      results.push({ id: item.id, reference, outcome: result.status === 409 || result.status === 404 ? "skipped" : "failed", message: result.error });
    }
  }
  return { kind: "processed", results };
}
