"use client";

import { useState } from "react";
import { AttachmentPreview } from "@/components/payadv/dashboard/attachment-preview";
import { formatIstDate } from "@/lib/payadv/date-time";

type ReviewFields = {
  payeeName: string;
  amount: string;
  natureOfExpenditure: string;
  billReference: string;
  paymentMode: string;
  submittedByName: string;
  formDate: string;
};

type ReviewDoc = { id: string; fileName: string; label: string };

/**
 * The page of the emailed Recommending Authority link (port of the original AuthorityApprovalView): the request, its documents,
 * the e-mail confirmation and Recommend / Send Back / Reject. Every call goes to /api/pd-token/authority/[token]/..., which checks
 * the token, the confirmation cookie and the state again on the server; nothing here is trusted.
 */
export function AuthorityApprovalView({
  token,
  authorityName,
  identityConfirmed,
  alreadyApproved,
  alreadyRejected,
  approvedAt,
  rejectedAt,
  rejectedRemarks,
  finallyRejected,
  finalRejectedAt,
  finalRejectionRemarks,
  allowFinalReject,
  submittedByName,
  fields,
  documents,
}: {
  token: string;
  authorityName: string;
  identityConfirmed: boolean;
  alreadyApproved: boolean;
  alreadyRejected: boolean;
  approvedAt: string | null;
  rejectedAt: string | null;
  rejectedRemarks: string | null;
  finallyRejected: boolean;
  finalRejectedAt: string | null;
  finalRejectionRemarks: string | null;
  allowFinalReject: boolean;
  submittedByName: string;
  fields: ReviewFields;
  documents: ReviewDoc[];
}) {
  const base = `/api/pd-token/authority/${encodeURIComponent(token)}`;
  const [justApproved, setJustApproved] = useState(false);
  const [justRejected, setJustRejected] = useState(false);
  const [justFinallyRejected, setJustFinallyRejected] = useState(false);

  const [showReject, setShowReject] = useState(false);
  const [showFinalReject, setShowFinalReject] = useState(false);
  const [finalRemarks, setFinalRemarks] = useState("");
  const [remarks, setRemarks] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [confirmed, setConfirmed] = useState(identityConfirmed);
  const [emailInput, setEmailInput] = useState("");
  const [identityError, setIdentityError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);

  async function post(path: string, body: unknown, fallback: string): Promise<boolean> {
    setError(null);
    setSubmitting(true);
    try {
      const res = await fetch(`${base}/${path}`, { method: "POST", headers: body === undefined ? undefined : { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error ?? fallback);
        return false;
      }
      return true;
    } catch {
      setError("Could not reach the server. Please try again.");
      return false;
    } finally {
      setSubmitting(false);
    }
  }

  async function confirmIdentity() {
    setIdentityError(null);
    setConfirming(true);
    try {
      const res = await fetch(`${base}/confirm-identity`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: emailInput }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setIdentityError(data.error ?? "Could not confirm your email.");
        return;
      }
      setConfirmed(true);
    } catch {
      setIdentityError("Could not reach the server. Please try again.");
    } finally {
      setConfirming(false);
    }
  }

  const approve = async () => {
    if (await post("approve", undefined, "Could not record your recommendation.")) setJustApproved(true);
  };
  const reject = async () => {
    if (await post("reject", { remarks }, "Could not send this back.")) setJustRejected(true);
  };
  const rejectFinal = async () => {
    if (await post("reject-final", { remarks: finalRemarks }, "Could not reject this submission.")) setJustFinallyRejected(true);
  };

  const isApproved = alreadyApproved || justApproved;
  const isRejected = (alreadyRejected || justRejected) && !isApproved;

  if (finallyRejected || justFinallyRejected)
    return (
      <ConfirmationBanner tone="rejected">
        Permanently rejected{finalRejectedAt ? ` on ${formatIstDate(finalRejectedAt)}` : ""}.
        {finalRejectionRemarks ? <span className="mt-2 block">Remarks: {finalRejectionRemarks}</span> : null} The reference number remains assigned and will not be reused.
      </ConfirmationBanner>
    );

  if (justApproved) return <ConfirmationBanner tone="approved">Recommended. This has been forwarded to Finance for processing. No further action needed from you.</ConfirmationBanner>;

  if (justRejected) return <ConfirmationBanner tone="rejected">Sent back to {submittedByName} with your remarks. They&apos;ve been notified to make corrections and resubmit.</ConfirmationBanner>;

  if (isApproved) return <ConfirmationBanner tone="approved">You already recommended this{approvedAt ? ` on ${formatIstDate(approvedAt)}` : ""}.</ConfirmationBanner>;

  if (isRejected)
    return (
      <ConfirmationBanner tone="rejected">
        You already sent this back{rejectedAt ? ` on ${formatIstDate(rejectedAt)}` : ""}.
        {rejectedRemarks ? <span className="mt-2 block text-sm font-normal text-[#78350f]">Your remarks: {rejectedRemarks}</span> : null}
      </ConfirmationBanner>
    );

  const field = "w-full rounded-md border border-input bg-card px-3 py-2 text-sm";
  return (
    <div className="flex flex-col gap-8">
      <section className="flex flex-col gap-2 rounded-md border p-4">
        <Row label="Payee" value={fields.payeeName} />
        <Row label="Amount" value={`₹ ${fields.amount}`} />
        <Row label="Nature of Expenditure" value={fields.natureOfExpenditure} block />
        <Row label="Bill / Reference No." value={fields.billReference} />
        <Row label="Payment Mode" value={fields.paymentMode} />
        <Row label="Submitted By" value={fields.submittedByName} />
        <Row label="Date" value={fields.formDate} />
      </section>

      <section className="flex flex-col gap-2 rounded-md border p-4">
        <h2 className="text-lg font-semibold text-primary">Attached Documents</h2>
        {documents.length === 0 ? (
          <p className="text-sm text-muted-foreground">No documents attached.</p>
        ) : (
          <ul className="flex flex-col gap-1">
            {documents.map((doc) => (
              <li key={doc.id}>
                <span className="text-sm">
                  {doc.label}: {doc.fileName} ·{" "}
                </span>
                <AttachmentPreview fileName={doc.fileName} href={`${base}/attachments/${doc.id}`} />
              </li>
            ))}
          </ul>
        )}
      </section>

      {confirmed ? (
        <>
          {error ? <div className="rounded-md border border-[#b3261e]/30 bg-[#b3261e]/5 px-4 py-3 text-sm font-medium text-[#b3261e]">{error}</div> : null}

          <div className="flex flex-wrap gap-3">
            <button type="button" onClick={approve} disabled={submitting} className="rounded-md bg-[#2e8b57] px-6 py-2.5 text-sm font-medium text-white hover:bg-[#2e8b57]/90 disabled:opacity-50">
              {submitting ? "Recommending…" : "Recommend"}
            </button>
            <button type="button" onClick={() => setShowReject((v) => !v)} disabled={submitting} className="rounded-md border border-input px-6 py-2.5 text-sm font-medium hover:bg-muted disabled:opacity-50">
              Send Back
            </button>
            {allowFinalReject ? (
              <button type="button" onClick={() => setShowFinalReject((v) => !v)} disabled={submitting} className="rounded-md border border-red-500 px-6 py-2.5 text-sm font-medium text-red-950 hover:bg-red-50 disabled:opacity-50">
                Reject
              </button>
            ) : null}
          </div>

          {showReject ? (
            <div className="flex flex-col gap-3 rounded-md border bg-muted/40 p-4">
              <label className="text-sm font-medium text-primary" htmlFor="authority-remarks">
                Remarks for {submittedByName} <span className="text-xs font-normal text-[#b3261e]">Required</span>
              </label>
              <textarea id="authority-remarks" value={remarks} onChange={(e) => setRemarks(e.target.value)} rows={3} className={field} />
              <div className="flex gap-2">
                <button type="button" onClick={reject} disabled={submitting || !remarks.trim()} className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50">
                  {submitting ? "Sending…" : "Submit & Send Back"}
                </button>
              </div>
            </div>
          ) : null}
          {showFinalReject && allowFinalReject ? (
            <div className="flex flex-col gap-3 rounded-md border border-red-400 bg-red-50 p-4">
              <p className="text-sm text-red-950">This permanently closes the submission. Its reference number will not be reused.</p>
              <label className="text-sm font-medium text-red-950" htmlFor="authority-final-remarks">
                Rejection remarks <span className="text-xs font-normal text-[#b3261e]">Required</span>
              </label>
              <textarea id="authority-final-remarks" value={finalRemarks} onChange={(e) => setFinalRemarks(e.target.value)} rows={3} className={field} />
              <button type="button" onClick={rejectFinal} disabled={submitting || !finalRemarks.trim()} className="w-fit rounded-md bg-red-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-50">
                {submitting ? "Rejecting…" : "Confirm Reject"}
              </button>
            </div>
          ) : null}

          <p className="text-xs text-muted-foreground">Reviewing as {authorityName}.</p>
        </>
      ) : (
        <div className="flex flex-col gap-3 rounded-md border bg-muted/40 p-4">
          <label className="text-sm font-medium text-primary" htmlFor="authority-identity-email">
            Confirm your email to continue
          </label>
          <p className="text-xs text-muted-foreground">For security, please confirm the email address this recommendation request was sent to before reviewing or actioning it.</p>
          <input
            id="authority-identity-email"
            type="email"
            value={emailInput}
            onChange={(e) => setEmailInput(e.target.value)}
            placeholder="you@example.com"
            autoComplete="email"
            className={field}
            onKeyDown={(e) => {
              if (e.key === "Enter" && emailInput.trim() && !confirming) confirmIdentity();
            }}
          />
          {identityError ? <div className="rounded-md border border-[#b3261e]/30 bg-[#b3261e]/5 px-4 py-3 text-sm font-medium text-[#b3261e]">{identityError}</div> : null}
          <div>
            <button type="button" onClick={confirmIdentity} disabled={confirming || !emailInput.trim()} className="rounded-md bg-primary px-6 py-2.5 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50">
              {confirming ? "Confirming…" : "Continue"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function ConfirmationBanner({ tone, children }: { tone: "approved" | "rejected"; children: React.ReactNode }) {
  const styles = tone === "approved" ? "border-[#2e8b57]/40 bg-[#2e8b57]/10 text-[#1e5c39]" : "border-[#e8a33d]/40 bg-[#e8a33d]/10 text-[#8a5a12]";
  return <div className={`rounded-md border p-6 text-sm font-medium ${styles}`}>{children}</div>;
}

function Row({ label, value, block }: { label: string; value: string; block?: boolean }) {
  return (
    <div className={block ? "flex flex-col gap-1" : "flex items-baseline gap-2 text-sm"}>
      <span className="min-w-[200px] text-xs font-medium tracking-wide text-muted-foreground uppercase">{label}</span>
      <span className={block ? "text-sm whitespace-pre-wrap" : "text-sm"}>{value}</span>
    </div>
  );
}
