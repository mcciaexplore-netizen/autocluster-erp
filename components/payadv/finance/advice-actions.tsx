"use client";

import { useState } from "react";
import { BackLink } from "@/components/payadv/finance/back-link";
import { GstSettlementTracker } from "@/components/payadv/finance/gst-tracker";
import { PayableCalculator } from "@/components/payadv/finance/payable-calculator";
import { useFinanceAction } from "@/components/payadv/finance/use-finance-action";
import {
  markCashPaymentDoneAction,
  receiveAction,
  recordNeftPaymentAction,
  rejectAction,
  saveBillPassedForAction,
  sendBackAction,
  verifyAction,
} from "@/lib/payadv/actions/finance";
import { formatIstDate } from "@/lib/payadv/date-time";
import { cn } from "@/lib/utils";
import { typedNumber } from "@/lib/quotes/strict-number";

export type PaymentEntryDisplay = { id: string; amount: string; remarks: string; paidAt: string; paidBy: string };

const formatMoney = (value: string | number) => Number(value).toLocaleString("en-IN", { minimumFractionDigits: 2 });
const fieldClass = "mt-1 w-full rounded-lg border bg-background px-3 py-2 text-sm";
const primaryButton = "w-fit rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50";
const greenButton = "w-fit rounded-lg bg-[#2e8b57] px-4 py-2 text-sm font-medium text-white hover:bg-[#2e8b57]/90 disabled:opacity-50";
const errorClass = "text-sm font-medium text-[#b3261e]";
const FALLBACK = "/payment-desk/finance";

/** Every past payment entry: date, amount, remarks and who recorded it. NEFT only; a Cash Voucher never has any. */
function PaymentEntriesList({ entries }: { entries: PaymentEntryDisplay[] }) {
  if (entries.length === 0) return null;
  return (
    <div className="flex flex-col gap-2">
      <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">Payment History</p>
      <ul className="flex flex-col gap-2">
        {entries.map((entry) => (
          <li key={entry.id} className="rounded-lg border bg-card p-3 text-sm">
            <div className="flex items-baseline justify-between gap-2">
              <span className="font-medium text-primary">₹ {formatMoney(entry.amount)}</span>
              <span className="text-xs text-muted-foreground">
                {formatIstDate(entry.paidAt)} · {entry.paidBy}
              </span>
            </div>
            {entry.remarks ? <p className="mt-1 text-muted-foreground">{entry.remarks}</p> : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

export interface AdviceActionsProps {
  requestId: string;
  status: "SUBMITTED" | "SENT_BACK" | "REJECTED" | "APPROVED";
  paymentMode: "NEFT" | "CASH";
  /** The organisation's name for this document ("Payment Advice", "Cash Payment Voucher"). */
  documentLabel: string;
  pdfHref: string;
  initialBillPassedFor: string | null;
  /** The effective Basic amount (see basicAmountOf). */
  basicAmount: string | null;
  gstAmount: string | null;
  initialArrearsAmount: string | null;
  initialCurrentTdsPercent: string | null;
  initialPayableAmount: string | null;
  /** Where the submitter's one-time edit link lives (null when none is active), and the authority's link. */
  editPath: string | null;
  authorityPath: string | null;
  authorityName: string;
  authorityApprovedAt: string | null;
  authorityRejectedAt: string | null;
  financeReceivedAt: string | null;
  verifiedAt: string | null;
  verifiedBy: string | null;
  paymentDoneAt: string | null;
  paymentDoneBy: string | null;
  totalPaid: string;
  paymentEntries: PaymentEntryDisplay[];
  gstSettled: boolean;
  gstSettledBy: string | null;
  gstSettledAt: string | null;
  tdsRates: number[];
  /** What the stage guard allows right now (the server checks again), and the level the request is waiting on, if any. */
  allowed: { receive: boolean; verify: boolean; payment: boolean };
  waitingOn: { kind: "AUTHORITY" | "APPROVAL"; name: string } | null;
  viewerName: string;
  can: { receive: boolean; verify: boolean; payNeft: boolean; payCash: boolean; reject: boolean };
}

/**
 * The action panel of the Finance page. Only the step the request is actually at can be acted on, in the order the server
 * enforces: received -> verified -> payment (NEFT: payable calculation, then payments, then GST; Cash: Bill passed for, then
 * Mark Payment Done). Each button shows only for a person who holds that step's permission, and a role with only NEFT or only
 * Cash payment sees the other kind read-only. Port of the original AdviceActions.
 */
export function AdviceActions(props: AdviceActionsProps) {
  const p = props;
  const copyLink = (path: string, setCopied: (v: boolean) => void) => {
    void navigator.clipboard.writeText(`${window.location.origin}${path}`);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };
  const [authorityLinkCopied, setAuthorityLinkCopied] = useState(false);
  const [copied, setCopied] = useState(false);

  const [billPassedFor, setBillPassedFor] = useState(p.initialBillPassedFor ?? "");
  const billAction = useFinanceAction();
  const receiveAct = useFinanceAction();
  const verifyAct = useFinanceAction();
  const cashAct = useFinanceAction();
  const [entryAmount, setEntryAmount] = useState("");
  const [entryRemarks, setEntryRemarks] = useState("");
  const recordAct = useFinanceAction();
  const [showSendBack, setShowSendBack] = useState(false);
  const [remarks, setRemarks] = useState("");
  const sendBackAct = useFinanceAction();
  const [showReject, setShowReject] = useState(false);
  const [rejectionRemarks, setRejectionRemarks] = useState("");
  const rejectAct = useFinanceAction();

  const neft = p.paymentMode === "NEFT";
  const hasPaymentEntries = neft && p.paymentEntries.length > 0;
  const canManagePayments = neft ? p.can.payNeft : p.can.payCash;
  const remaining = p.initialPayableAmount != null ? Number(p.initialPayableAmount) - Number(p.totalPaid) : null;
  const billLabel = "Bill passed for Rs.";
  const backClass = "w-fit rounded-lg border px-4 py-2 text-sm font-medium text-muted-foreground hover:bg-muted";

  if (p.status === "REJECTED") {
    return (
      <div className="flex flex-col gap-4">
        <div className="rounded-xl border border-red-400 bg-red-50 p-4 text-sm text-red-950">This submission is permanently rejected. Its reference number remains assigned and will not be reused.</div>
        <BackLink label="Back to Submissions" fallbackHref={FALLBACK} className={backClass} />
      </div>
    );
  }

  if (p.status === "APPROVED" && !neft) {
    return (
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-2 rounded-xl border bg-card p-4">
          <p className="text-sm font-medium text-primary">
            {billLabel} {p.initialBillPassedFor ?? "-"}
          </p>
          <p className="text-sm text-muted-foreground">
            Payment Done{p.paymentDoneBy ? ` - ${p.paymentDoneBy}` : ""}
            {p.paymentDoneAt ? ` on ${formatIstDate(p.paymentDoneAt)}` : ""}.
          </p>
          <a href={`${p.pdfHref}?download=1`} className="inline-block w-fit rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90">
            Download {p.documentLabel}
          </a>
        </div>
        <BackLink label="Back to Submissions" fallbackHref={FALLBACK} className={backClass} />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-6 rounded-xl border bg-card p-4">
        <a href={p.pdfHref} className="inline-block w-fit rounded-lg border border-primary px-4 py-2 text-sm font-medium text-primary hover:bg-primary/5">
          {neft ? `Preview ${p.documentLabel} PDF (pre-approval, for signing)` : `Preview ${p.documentLabel} (pre-approval)`}
        </a>

        {!neft ? (
          <div className="flex flex-col gap-2">
            <label className="text-sm font-medium text-primary" htmlFor="bill-passed-for">
              {billLabel}
            </label>
            <div className="flex items-center gap-2">
              <input
                id="bill-passed-for"
                type="number"
                step="0.01"
                min="0.01"
                value={billPassedFor}
                onChange={(event) => setBillPassedFor(event.target.value)}
                disabled={!p.can.payCash}
                className="w-40 rounded-lg border bg-background px-3 py-2 text-sm disabled:bg-muted"
              />
              {p.can.payCash ? (
                <button
                  type="button"
                  onClick={() => billAction.run(() => saveBillPassedForAction(p.requestId, Number(billPassedFor)))}
                  disabled={billAction.pending || !billPassedFor}
                  className="rounded-lg border px-3 py-1.5 text-sm hover:bg-muted disabled:opacity-50"
                >
                  {billAction.pending ? "Saving…" : "Save"}
                </button>
              ) : null}
            </div>
            {billAction.error ? <p className={errorClass}>{billAction.error}</p> : null}
          </div>
        ) : null}

        {p.editPath ? (
          <div className="rounded-lg bg-muted p-3 text-sm">
            <p className="mb-2 text-muted-foreground">
              This entry was sent back{p.authorityRejectedAt ? ` by ${p.authorityName}` : ""}. Share the edit link with the submitter.
            </p>
            <button type="button" onClick={() => copyLink(p.editPath!, setCopied)} className="rounded-lg border px-3 py-1.5 hover:bg-card">
              {copied ? "Copied!" : "Copy edit link"}
            </button>
          </div>
        ) : null}

        {p.authorityApprovedAt ? (
          <div className="rounded-lg border border-[#2e8b57]/30 bg-[#2e8b57]/5 p-3 text-sm text-[#1e5c39]">
            Recommended by {p.authorityName} on {formatIstDate(p.authorityApprovedAt)}.
          </div>
        ) : (
          <div className="flex flex-col gap-2 rounded-lg border border-[#e8a33d]/40 bg-[#e8a33d]/10 p-3 text-sm text-[#8a5a12]">
            <p>
              Waiting on <span className="font-medium">{p.authorityName}</span> (Recommending Authority) to recommend before Finance can proceed.
            </p>
            {p.authorityPath ? (
              <button type="button" onClick={() => copyLink(p.authorityPath!, setAuthorityLinkCopied)} className="w-fit rounded-lg border border-[#8a5a12]/30 px-3 py-1.5 hover:bg-[#e8a33d]/10">
                {authorityLinkCopied ? "Copied!" : `Copy link to share with ${p.authorityName}`}
              </button>
            ) : null}
          </div>
        )}

        {p.authorityApprovedAt && p.waitingOn?.kind === "APPROVAL" ? (
          <div className="rounded-lg border border-[#e8a33d]/40 bg-[#e8a33d]/10 p-3 text-sm text-[#8a5a12]">
            Waiting on <span className="font-medium">{p.waitingOn.name}</span> before Finance can proceed.
          </div>
        ) : null}

        {/* Only one stage's action is actionable at a time, gated in the order the server enforces. */}
        {p.allowed.receive ? (
          <div className="flex flex-col gap-2 rounded-lg border border-[#e8a33d]/40 bg-[#e8a33d]/10 p-3 text-sm text-[#8a5a12]">
            <p>Ready for Finance to receive this submission.</p>
            {receiveAct.error ? <p className="font-medium text-[#b3261e]">{receiveAct.error}</p> : null}
            {p.can.receive ? (
              <button type="button" onClick={() => receiveAct.run(() => receiveAction(p.requestId))} disabled={receiveAct.pending} className={primaryButton}>
                {receiveAct.pending ? "Marking…" : "Mark Received & In Process"}
              </button>
            ) : (
              <p className="text-xs text-muted-foreground">Your role cannot mark requests Received & In Process.</p>
            )}
          </div>
        ) : null}

        {p.allowed.verify ? (
          <div className="flex flex-col gap-3 rounded-lg border border-[#e8a33d]/40 bg-[#e8a33d]/10 p-4 text-sm text-[#8a5a12]">
            {p.can.verify ? (
              <p>
                Will be recorded as verified by <span className="font-medium">{p.viewerName}</span>.
              </p>
            ) : (
              <p>Received. Waiting for someone who may verify requests.</p>
            )}
            {verifyAct.error ? <p className="font-medium text-[#b3261e]">{verifyAct.error}</p> : null}
            {p.can.verify ? (
              <button type="button" onClick={() => verifyAct.run(() => verifyAction(p.requestId))} disabled={verifyAct.pending} className={primaryButton}>
                {verifyAct.pending ? "Verifying…" : "Confirm Verification"}
              </button>
            ) : null}
          </div>
        ) : null}

        {p.verifiedAt ? (
          <div className="rounded-lg border border-[#2e8b57]/30 bg-[#2e8b57]/5 p-3 text-sm text-[#1e5c39]">
            Verified by {p.verifiedBy} on {formatIstDate(p.verifiedAt)}.
          </div>
        ) : null}

        {p.verifiedAt && neft ? (
          <PayableCalculator
            requestId={p.requestId}
            basicAmount={p.basicAmount}
            gstAmount={p.gstAmount}
            initialArrearsAmount={p.initialArrearsAmount}
            initialCurrentTdsPercent={p.initialCurrentTdsPercent}
            initialPayableAmount={p.initialPayableAmount}
            tdsRates={p.tdsRates}
            locked={hasPaymentEntries || p.status === "APPROVED"}
            canEdit={canManagePayments && p.status === "SUBMITTED"}
          />
        ) : null}

        {p.verifiedAt && neft && Number(p.gstAmount ?? 0) > 0 ? (
          <GstSettlementTracker
            requestId={p.requestId}
            gstAmount={p.gstAmount ?? "0"}
            gstSettled={p.gstSettled}
            gstSettledBy={p.gstSettledBy}
            gstSettledAt={p.gstSettledAt}
            canEdit={canManagePayments && (p.status === "SUBMITTED" || p.status === "APPROVED")}
          />
        ) : null}

        {/* "Ready for Payment" is automatic the moment the request is verified. Cash: one "Mark Payment Done". NEFT: multi-part "Record a Payment". */}
        {p.verifiedAt && p.status === "SUBMITTED" && !neft && !p.paymentDoneAt && p.allowed.payment ? (
          <div className="flex flex-col gap-3 rounded-xl border border-[#2e8b57]/30 bg-[#2e8b57]/5 p-4 text-sm">
            <p className="font-medium text-[#1e5c39]">Ready for Payment.</p>
            {p.can.payCash ? (
              <>
                <p className="text-[#1e5c39]">
                  Will be recorded as paid by <span className="font-medium">{p.viewerName}</span>.
                </p>
                {!billPassedFor ? <p className="text-xs text-muted-foreground">“{billLabel}” above must be saved before marking Payment Done.</p> : null}
                {cashAct.error ? <p className="font-medium text-[#b3261e]">{cashAct.error}</p> : null}
                <button
                  type="button"
                  onClick={() => cashAct.run(() => markCashPaymentDoneAction(p.requestId, billPassedFor ? Number(billPassedFor) : undefined))}
                  disabled={cashAct.pending || !billPassedFor}
                  className={greenButton}
                >
                  {cashAct.pending ? "Marking…" : "Mark Payment Done"}
                </button>
              </>
            ) : (
              <p className="text-xs text-muted-foreground">Only an account that may mark Cash Vouchers as paid can mark this Payment Done.</p>
            )}
          </div>
        ) : null}

        {p.verifiedAt && neft ? (
          <div className="flex flex-col gap-4 rounded-xl border border-[#2e8b57]/30 bg-[#2e8b57]/5 p-4 text-sm">
            <div>
              <p className="font-medium text-[#1e5c39]">{p.status === "APPROVED" ? "Fully Payment Settled." : Number(p.totalPaid) > 0 ? "Partial Payment Done." : "Ready for Payment."}</p>
              {/* The stored Basic and GST (nothing recalculated). Payments are against the basic amount after TDS; GST is settled separately. */}
              {p.basicAmount !== null || p.gstAmount !== null ? (
                <p className="mt-1 text-[#1e5c39]">
                  Basic amount: ₹ {formatMoney(p.basicAmount ?? "0")} · GST amount: ₹ {formatMoney(p.gstAmount ?? "0")}
                  {p.initialPayableAmount ? <> · Payable: ₹ {formatMoney(p.initialPayableAmount)}</> : null}
                </p>
              ) : null}
              {remaining !== null ? (
                <p className="mt-1 text-[#1e5c39]">
                  Paid so far: ₹ {formatMoney(p.totalPaid)} of ₹ {formatMoney(p.initialPayableAmount ?? "0")} - ₹ {formatMoney(remaining)} remaining.
                </p>
              ) : null}
            </div>

            <PaymentEntriesList entries={p.paymentEntries} />

            {p.status === "SUBMITTED" && canManagePayments && p.allowed.payment ? (
              !p.initialPayableAmount ? (
                <p className="text-xs font-medium text-amber-800">Payable amount not set. Save the payable calculation above before recording a payment.</p>
              ) : (
                <div className="flex flex-col gap-2 rounded-lg border border-[#2e8b57]/30 bg-card p-3">
                  <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">Record a Payment</p>
                  <label className="text-sm font-medium text-primary">
                    Amount (Rs.)
                    <input type="number" step="0.01" min="0.01" max={remaining ?? undefined} value={entryAmount} onChange={(event) => setEntryAmount(event.target.value)} className={fieldClass} />
                  </label>
                  <label className="text-sm font-medium text-primary">
                    Remarks <span className="text-xs font-normal text-muted-foreground">Optional</span>
                    <textarea value={entryRemarks} onChange={(event) => setEntryRemarks(event.target.value)} rows={2} className={fieldClass} />
                  </label>
                  {recordAct.error ? <p className={errorClass}>{recordAct.error}</p> : null}
                  <p className="text-xs text-muted-foreground">
                    Will be recorded as paid by <span className="font-medium">{p.viewerName}</span>.
                  </p>
                  <button
                    type="button"
                    onClick={() =>
                      recordAct.run(
                        () => recordNeftPaymentAction(p.requestId, { amount: typedNumber(entryAmount, 2), remarks: entryRemarks }),
                        () => {
                          setEntryAmount("");
                          setEntryRemarks("");
                        },
                      )
                    }
                    disabled={recordAct.pending || !entryAmount}
                    className={greenButton}
                  >
                    {recordAct.pending ? "Recording…" : "Record Payment"}
                  </button>
                </div>
              )
            ) : p.status === "SUBMITTED" && !canManagePayments ? (
              <p className="text-xs text-muted-foreground">Only an account that may record NEFT payments can record a payment.</p>
            ) : null}
          </div>
        ) : null}

        {p.status !== "APPROVED" ? (
          <div className="flex gap-3">
            {hasPaymentEntries ? (
              <p className="text-xs text-muted-foreground">Send Back is unavailable once a payment has been recorded against this advice.</p>
            ) : p.can.reject ? (
              <>
                <button type="button" onClick={() => setShowSendBack((v) => !v)} className="rounded-lg border px-4 py-2 text-sm font-medium text-muted-foreground hover:bg-muted">
                  Send Back
                </button>
                <button type="button" onClick={() => setShowReject((v) => !v)} className="rounded-lg border border-red-500 px-4 py-2 text-sm font-medium text-red-950 hover:bg-red-50">
                  Reject
                </button>
              </>
            ) : null}
          </div>
        ) : null}

        {showSendBack && !hasPaymentEntries && p.can.reject ? (
          <div className="flex flex-col gap-3 rounded-xl border bg-muted p-4">
            <label className="text-sm font-medium text-primary" htmlFor="send-back-remarks">
              Remarks for Submitter <span className="text-xs font-normal text-[#b3261e]">Required</span>
            </label>
            <textarea id="send-back-remarks" value={remarks} onChange={(event) => setRemarks(event.target.value)} rows={3} className={cn(fieldClass, "mt-0")} />
            {sendBackAct.error ? <p className={errorClass}>{sendBackAct.error}</p> : null}
            <div className="flex gap-2">
              <button type="button" onClick={() => sendBackAct.run(() => sendBackAction(p.requestId, remarks), () => setShowSendBack(false))} disabled={sendBackAct.pending || !remarks.trim()} className={primaryButton}>
                {sendBackAct.pending ? "Sending…" : "Confirm Send Back"}
              </button>
            </div>
          </div>
        ) : null}

        {showReject && !hasPaymentEntries && p.can.reject ? (
          <div className="flex flex-col gap-3 rounded-xl border border-red-400 bg-red-50 p-4">
            <p className="text-sm text-red-950">Permanently close this submission. The reference number will not be reused.</p>
            <label className="text-sm font-medium text-red-950" htmlFor="reject-remarks">
              Rejection remarks <span className="text-xs font-normal text-[#b3261e]">Required</span>
            </label>
            <textarea id="reject-remarks" value={rejectionRemarks} onChange={(event) => setRejectionRemarks(event.target.value)} rows={3} className={cn(fieldClass, "mt-0")} />
            {rejectAct.error ? <p className={errorClass}>{rejectAct.error}</p> : null}
            <button type="button" onClick={() => rejectAct.run(() => rejectAction(p.requestId, rejectionRemarks))} disabled={rejectAct.pending || !rejectionRemarks.trim()} className="w-fit rounded-lg bg-red-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-50">
              {rejectAct.pending ? "Rejecting…" : "Confirm Reject"}
            </button>
          </div>
        ) : null}
      </div>

      {/* A second way back to the list, below the whole panel: a long page leaves the top link out of view. Same history-back behaviour. */}
      <BackLink label="Back to Submissions" fallbackHref={FALLBACK} className={backClass} />
    </div>
  );
}
