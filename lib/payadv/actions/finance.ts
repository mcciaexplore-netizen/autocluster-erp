"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { db } from "@/db";
import {
  correctVerifierName,
  financeReject,
  financeSendBack,
  markCashPaymentDone,
  receiveRequest,
  recordNeftPayment,
  runBulkFinanceAction,
  saveBillPassedFor,
  savePayableCalculation,
  settleGst,
  verifyRequest,
  type FinanceCtx,
  type StageActionResult,
} from "@/db/payadv/finance-writer";
import { allowPa, paCan, type PaContext } from "@/lib/payadv/context";
import { bulkRequestSchema, type BulkResponse } from "@/lib/payadv/finance/bulk";
import { financeCtxFor } from "@/lib/payadv/finance/ctx";
import type { PaPermission } from "@/lib/payadv/permissions";
import { clientIpFrom } from "@/lib/payadv/vendor-review/vendor-requests";

/**
 * Finance server actions of the Payment Desk (port of the original's Finance buttons and /api/admin/advice/... routes).
 * Each one: the permission check FIRST (allowPa, in the person's own organisation), then the writer in
 * db/payadv/finance-writer.ts, which locks the request row, checks the stage and writes the audit row, and e-mails after commit.
 * The two payment kinds are checked again per request inside the writer, so a role with only "finance.pay_cash" can never act on
 * a NEFT request and the reverse. A refusal is always { ok: false, message } with the original's wording; nothing here throws.
 */
export type FinanceActionResult<T> = { ok: true; data: T } | { ok: false; message: string };

const NOT_AVAILABLE = "We couldn't complete that right now. Please try again.";

async function run<T, R>(perm: PaPermission | PaPermission[], fn: (fc: FinanceCtx, ctx: PaContext) => Promise<StageActionResult<T>>, shape: (data: T) => R): Promise<FinanceActionResult<R>> {
  const g = await allowPa(perm);
  if (!g.ok) return { ok: false, message: g.message };
  try {
    const ip = clientIpFrom((await headers()).get("x-forwarded-for"));
    const r = await fn(financeCtxFor(g.ctx, ip), g.ctx);
    if (!r.ok) return { ok: false, message: r.error };
    revalidatePath("/payment-desk", "layout");
    return { ok: true, data: shape(r.data) };
  } catch (e) {
    console.error("payadv finance action", e);
    return { ok: false, message: NOT_AVAILABLE };
  }
}

const idOf = (value: unknown) => (typeof value === "string" ? value : "");
const iso = (d: Date) => d.toISOString();

/** "Mark Received & In Process" (Awaiting Finance Review). */
export async function receiveAction(id: string) {
  return run("finance.receive", (fc) => receiveRequest(db, fc, idOf(id)), (d) => ({ financeReceivedAt: iso(d.financeReceivedAt) }));
}

/** "Verify": the signed-in person becomes "Verified by"; the submitter is e-mailed. */
export async function verifyAction(id: string) {
  return run("finance.verify", (fc) => verifyRequest(db, fc, idOf(id)), (d) => ({ verifiedAt: iso(d.verifiedAt) }));
}

/** Cash Voucher "Mark Payment Done" (optionally with the Bill passed for typed in the same step). */
export async function markCashPaymentDoneAction(id: string, billPassedFor?: number) {
  return run("finance.pay_cash", (fc) => markCashPaymentDone(db, fc, idOf(id), billPassedFor), (d) => ({ paymentDoneAt: iso(d.paymentDoneAt) }));
}

/** Cash Voucher "Bill passed for Rs." (saved before Mark Payment Done). */
export async function saveBillPassedForAction(id: string, billPassedFor: number) {
  return run("finance.pay_cash", (fc) => saveBillPassedFor(db, fc, idOf(id), billPassedFor), (d) => d);
}

/** NEFT "Record a Payment": one entry, partial or final. */
export async function recordNeftPaymentAction(id: string, input: { amount: number; remarks?: string }) {
  return run("finance.pay_neft", (fc) => recordNeftPayment(db, fc, idOf(id), input), (d) => ({ totalPaid: d.totalPaid, remaining: d.remaining, payableAmount: d.payableAmount, isFinal: d.isFinal, paidAt: iso(d.paidAt) }));
}

/** NEFT Arrears / TDS payable calculator "Save". */
export async function savePayableCalculationAction(id: string, input: { arrearsAmount?: number | null; currentTdsPercent: number }) {
  return run("finance.pay_neft", (fc) => savePayableCalculation(db, fc, idOf(id), input), (d) => d);
}

/** GST settlement ("Yes, settled"). */
export async function settleGstAction(id: string) {
  return run("finance.pay_neft", (fc) => settleGst(db, fc, idOf(id)), (d) => ({ gstSettledBy: d.gstSettledBy, gstSettledAt: iso(d.gstSettledAt) }));
}

/** Fixes only the recorded "Verified by" name (the name must be one of the organisation's verifiers). */
export async function correctVerifierAction(id: string, name: string) {
  return run("finance.verify", (fc) => correctVerifierName(db, fc, idOf(id), name), (d) => d);
}

/** Send back to the submitter with remarks (a fresh one-time edit link is e-mailed). */
export async function sendBackAction(id: string, remarks: string) {
  return run("finance.reject", (fc) => financeSendBack(db, fc, idOf(id), { adminRemarks: remarks }), (d) => ({ editTokenExpiresAt: iso(d.editTokenExpiresAt) }));
}

/** Reject for good with remarks. */
export async function rejectAction(id: string, remarks: string) {
  return run("finance.reject", (fc) => financeReject(db, fc, idOf(id), { remarks }), (d) => ({ rejectedAt: iso(d.rejectedAt) }));
}

/**
 * Bulk Received / Verified / Payment on the dashboard: needs finance.bulk AND the permission of the action itself (receive,
 * verify, or the payment kind of each row). `dryRun` only reports what would be skipped / is invalid.
 */
export async function runBulkAction(input: unknown): Promise<FinanceActionResult<BulkResponse>> {
  const g = await allowPa("finance.bulk");
  if (!g.ok) return { ok: false, message: g.message };
  try {
    const parsed = bulkRequestSchema(g.ctx.settings.bulkLimit).safeParse(input);
    if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Please check the selected submissions." };
    const request = parsed.data;
    const needed: PaPermission[] = request.action === "receive" ? ["finance.receive"] : request.action === "verify" ? ["finance.verify"] : ["finance.pay_neft", "finance.pay_cash"];
    if (!paCan(g.ctx, needed)) {
      const label = request.action === "receive" ? "mark requests Received & In Process" : request.action === "verify" ? "verify requests" : "record payments";
      return { ok: false, message: `You don't have permission to ${label}. Ask your organisation administrator if you need it.` };
    }
    const ip = clientIpFrom((await headers()).get("x-forwarded-for"));
    const data = await runBulkFinanceAction(db, financeCtxFor(g.ctx, ip), request);
    if (data.kind === "processed") revalidatePath("/payment-desk", "layout");
    return { ok: true, data };
  } catch (e) {
    console.error("payadv finance bulk", e);
    return { ok: false, message: NOT_AVAILABLE };
  }
}
