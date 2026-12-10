"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { cn } from "@/lib/utils";

type Decision = "RECOMMEND" | "SEND_BACK" | "REJECT";

/**
 * The recommending authority's three choices on one third party refund: Recommend, Send back (the submitter
 * corrects and resubmits the same request) or Reject (final). Send back and Reject need a reason and a second
 * "Confirm" click, as on a Payment Advice. The page refreshes afterwards and shows the recorded decision instead
 * of these buttons. `compact` is the smaller version for a row of the Refund Requests list. `level` is set when
 * the person decides an approval level rather than the recommendation: the first button then says Approve.
 */
export function RefundDecisionActions({ refundId, compact = false, level }: { refundId: string; compact?: boolean; level?: string }) {
  const router = useRouter();
  const [open, setOpen] = useState<"SEND_BACK" | "REJECT" | null>(null);
  const [remarks, setRemarks] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function decide(decision: Decision) {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/payment-desk/refunds/${refundId}/decision`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(decision === "RECOMMEND" ? { decision } : { decision, remarks }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        setError(data.error ?? "Something went wrong. Please try again.");
        return;
      }
      router.refresh();
    } catch {
      setError("Could not reach the server. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  const size = compact ? "px-3 py-1.5 text-xs" : "px-5 py-2 text-sm";
  const toggle = (next: "SEND_BACK" | "REJECT") => {
    setOpen((current) => (current === next ? null : next));
    setError(null);
  };
  const rejecting = open === "REJECT";

  return (
    <div className={cn("flex flex-col gap-2", compact ? "max-w-xs" : "max-w-xl")}>
      {error ? (
        <div role="alert" className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">
          {error}
        </div>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={busy} onClick={() => decide("RECOMMEND")} className={cn("rounded-md bg-success font-medium text-white disabled:opacity-50", size)}>
          {busy && !open ? "Saving..." : level ? "Approve" : "Recommend"}
        </button>
        <button type="button" disabled={busy} aria-expanded={open === "SEND_BACK"} onClick={() => toggle("SEND_BACK")} className={cn("rounded-md border font-medium text-foreground hover:bg-muted disabled:opacity-50", size)}>
          Send back
        </button>
        <button type="button" disabled={busy} aria-expanded={rejecting} onClick={() => toggle("REJECT")} className={cn("rounded-md border border-red-500 font-medium text-red-950 hover:bg-red-50 disabled:opacity-50", size)}>
          Reject
        </button>
      </div>
      {open ? (
        <div className={cn("flex flex-col gap-2 rounded-md border p-3", rejecting ? "border-red-400 bg-red-50" : "bg-card")}>
          <label htmlFor={`refund-reason-${refundId}`} className="text-sm font-medium text-primary">
            {rejecting ? "Reason for rejecting (required)" : "Remarks for the submitter (required)"}
          </label>
          <textarea
            id={`refund-reason-${refundId}`}
            rows={3}
            maxLength={1000}
            value={remarks}
            onChange={(event) => setRemarks(event.target.value)}
            placeholder={rejecting ? "Why is this request rejected?" : "What needs to be corrected?"}
            className="rounded-md border border-input bg-card px-3 py-2 text-sm"
          />
          <p className="text-xs text-muted-foreground">
            {rejecting
              ? "Rejecting is final: the request is closed, cannot be recommended or paid, and the submitter is emailed this reason."
              : "The submitter is emailed these remarks, corrects the same request and resubmits it to you. Its reference number does not change."}
          </p>
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={busy || remarks.trim().length === 0} onClick={() => decide(open)} className={cn("rounded-md font-medium text-white disabled:opacity-50", size, rejecting ? "bg-red-900" : "bg-primary")}>
              {busy ? "Saving..." : rejecting ? "Confirm Reject" : "Confirm Send back"}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setOpen(null);
                setError(null);
              }}
              className={cn("rounded-md border font-medium text-foreground", size)}
            >
              Cancel
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
