"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { decideApprovalLevelAction } from "@/lib/payadv/actions/approvals";

/**
 * Approve / Send back / Reject for a person who is an assigned approver of the request's CURRENT approval level (an extra step an
 * organisation adds to its workflow). Send back and Reject need remarks. The server re-checks who may act, the order of the levels
 * and the submission round (`revision`); this only asks.
 */
export function ApprovalLevelActions({ requestId, stageId, stageName, revision }: { requestId: string; stageId: string; stageName: string; revision: number }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [mode, setMode] = useState<"SENT_BACK" | "REJECTED" | null>(null);
  const [remarks, setRemarks] = useState("");
  const [error, setError] = useState<string | null>(null);

  const decide = (decision: "APPROVED" | "SENT_BACK" | "REJECTED", success: string) => {
    setError(null);
    start(async () => {
      const r = await decideApprovalLevelAction(requestId, stageId, decision, remarks, revision);
      if (!r.ok) return setError(r.message);
      toast.success(success);
      router.refresh();
    });
  };

  return (
    <div className="flex min-w-48 flex-col gap-2">
      <p className="text-xs text-muted-foreground">Waiting for your decision: {stageName}.</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => decide("APPROVED", `Approved at ${stageName}.`)} disabled={pending} className="rounded bg-[#2e8b57] px-3 py-2 text-xs font-medium text-white disabled:opacity-50">
          Approve
        </button>
        <button type="button" onClick={() => setMode((m) => (m === "SENT_BACK" ? null : "SENT_BACK"))} disabled={pending} className="rounded border border-input px-3 py-2 text-xs font-medium disabled:opacity-50">
          Send Back
        </button>
        <button type="button" onClick={() => setMode((m) => (m === "REJECTED" ? null : "REJECTED"))} disabled={pending} className="rounded border border-red-500 px-3 py-2 text-xs font-medium text-red-950 disabled:opacity-50">
          Reject
        </button>
      </div>
      {mode ? (
        <div className={mode === "REJECTED" ? "flex flex-col gap-2 rounded border border-red-400 bg-red-50 p-3" : "flex flex-col gap-2"}>
          {mode === "REJECTED" ? <p className="text-xs text-red-950">This permanently closes the submission. Its reference number will not be reused.</p> : null}
          <textarea aria-label={mode === "REJECTED" ? "Required rejection remarks" : "Required remarks"} placeholder={mode === "REJECTED" ? "Required rejection remarks" : "Required remarks"} rows={2} value={remarks} onChange={(e) => setRemarks(e.target.value)} className="rounded-md border border-input bg-card px-3 py-2 text-sm" />
          <button
            type="button"
            onClick={() => decide(mode, mode === "REJECTED" ? "Rejected. The submission is permanently closed." : "Sent back to the submitter with your remarks.")}
            disabled={pending || !remarks.trim()}
            className={mode === "REJECTED" ? "rounded bg-red-900 px-3 py-2 text-xs font-medium text-white disabled:opacity-50" : "rounded bg-primary px-3 py-2 text-xs font-medium text-primary-foreground disabled:opacity-50"}
          >
            {mode === "REJECTED" ? "Confirm Reject" : "Confirm Send Back"}
          </button>
        </div>
      ) : null}
      {error ? <p className="text-xs text-red-700">{error}</p> : null}
    </div>
  );
}
