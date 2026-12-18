"use client";

import { useFinanceAction } from "@/components/payadv/finance/use-finance-action";
import { settleGstAction } from "@/lib/payadv/actions/finance";
import { formatIstDateTime } from "@/lib/payadv/date-time";

const money = (value: string | number) => Number(value).toLocaleString("en-IN", { minimumFractionDigits: 2 });

/** "Has the GST amount been settled?" No / Yes. Once marked Yes it stays Yes (no undo), exactly as the original. */
export function GstSettlementTracker({
  requestId,
  gstAmount,
  gstSettled,
  gstSettledBy,
  gstSettledAt,
  canEdit,
}: {
  requestId: string;
  gstAmount: string;
  gstSettled: boolean;
  gstSettledBy: string | null;
  gstSettledAt: string | null;
  canEdit: boolean;
}) {
  const { pending, error, run } = useFinanceAction();

  function markSettled() {
    if (gstSettled || !canEdit || pending) return;
    run(() => settleGstAction(requestId));
  }

  return (
    <div className="flex flex-col gap-4 rounded-xl border border-sky-300 bg-sky-50 p-4 text-sm">
      <div>
        <p className="font-medium text-primary">Has the GST amount been settled?</p>
        <p className="mt-1 text-muted-foreground">Submitted GST Amount: ₹ {money(gstAmount)}</p>
      </div>

      <div className="flex flex-wrap gap-5">
        <label className="flex items-center gap-2 text-primary">
          <input type="radio" name={`gst-settled-${requestId}`} value="no" checked={!gstSettled} onChange={() => undefined} disabled={!canEdit || pending || gstSettled} />
          No
        </label>
        <label className="flex items-center gap-2 text-primary">
          <input type="radio" name={`gst-settled-${requestId}`} value="yes" checked={gstSettled} onChange={markSettled} disabled={!canEdit || pending || gstSettled} />
          {pending ? "Saving…" : "Yes"}
        </label>
      </div>

      {gstSettled ? (
        <p className="text-[#1e5c39]">
          Marked settled by <span className="font-medium">{gstSettledBy ?? "Unknown"}</span>
          {gstSettledAt ? ` on ${formatIstDateTime(gstSettledAt)}` : ""}.
        </p>
      ) : (
        <p className="text-muted-foreground">GST has not been marked as settled.</p>
      )}
      {error ? <p className="font-medium text-[#b3261e]">{error}</p> : null}
    </div>
  );
}
