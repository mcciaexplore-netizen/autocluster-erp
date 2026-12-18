"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { recommendRequestAction, rejectByAuthorityAction, sendBackByAuthorityAction } from "@/lib/payadv/actions/approvals";

/**
 * Recommend / Send Back / Reject for a signed-in Recommending Authority (the original AuthorityQueueActions). Send back and Reject
 * need remarks. `revision` is the submission round the page is showing: if the submitter resubmitted meanwhile, the server refuses and
 * asks the reviewer to look again. Every rule is enforced by the action on the server; this only asks.
 */
export function AuthorityQueueActions({ requestId, revision }: { requestId: string; revision: number }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [showRemarks, setShowRemarks] = useState(false);
  const [remarks, setRemarks] = useState("");
  const [showFinalReject, setShowFinalReject] = useState(false);
  const [finalRemarks, setFinalRemarks] = useState("");
  const [error, setError] = useState<string | null>(null);

  const done = (message: string) => {
    toast.success(message);
    router.refresh();
  };
  const act = (run: () => Promise<{ ok: boolean; message?: string }>, success: string) => {
    setError(null);
    start(async () => {
      const r = await run();
      if (!r.ok) return setError(r.message ?? "Could not record this decision.");
      done(success);
    });
  };

  return (
    <div className="flex min-w-48 flex-col gap-2">
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => act(() => recommendRequestAction(requestId, revision), "Recommended. This has been forwarded to Finance for processing.")} disabled={pending} className="rounded bg-[#2e8b57] px-3 py-2 text-xs font-medium text-white disabled:opacity-50">
          Recommend
        </button>
        <button type="button" onClick={() => setShowRemarks((v) => !v)} disabled={pending} className="rounded border border-input px-3 py-2 text-xs font-medium disabled:opacity-50">
          Send Back
        </button>
        <button type="button" onClick={() => setShowFinalReject((v) => !v)} disabled={pending} className="rounded border border-red-500 px-3 py-2 text-xs font-medium text-red-950 disabled:opacity-50">
          Reject
        </button>
      </div>
      {showRemarks ? (
        <div className="flex flex-col gap-2">
          <textarea aria-label="Required remarks" placeholder="Required remarks" rows={2} value={remarks} onChange={(e) => setRemarks(e.target.value)} className="rounded-md border border-input bg-card px-3 py-2 text-sm" />
          <button type="button" onClick={() => act(() => sendBackByAuthorityAction(requestId, remarks, revision), "Sent back to the submitter with your remarks.")} disabled={pending || !remarks.trim()} className="rounded bg-primary px-3 py-2 text-xs font-medium text-primary-foreground disabled:opacity-50">
            Confirm Send Back
          </button>
        </div>
      ) : null}
      {showFinalReject ? (
        <div className="flex flex-col gap-2 rounded border border-red-400 bg-red-50 p-3">
          <p className="text-xs text-red-950">This permanently closes the submission. Its reference number will not be reused.</p>
          <textarea aria-label="Required rejection remarks" placeholder="Required rejection remarks" rows={2} value={finalRemarks} onChange={(e) => setFinalRemarks(e.target.value)} className="rounded-md border border-input bg-card px-3 py-2 text-sm" />
          <button type="button" onClick={() => act(() => rejectByAuthorityAction(requestId, finalRemarks, revision), "Rejected. The submission is permanently closed.")} disabled={pending || !finalRemarks.trim()} className="rounded bg-red-900 px-3 py-2 text-xs font-medium text-white disabled:opacity-50">
            Confirm Reject
          </button>
        </div>
      ) : null}
      {error ? <p className="text-xs text-red-700">{error}</p> : null}
    </div>
  );
}
