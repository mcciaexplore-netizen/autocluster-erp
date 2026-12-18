/** "3 days in Verified - Ready for Payment", amber once it is stale (the original StageAgingIndicator). Nothing for a finished request. */
export function StageAgingIndicator({ aging }: { aging: { label: string; isStale: boolean } | null }) {
  if (!aging) return null;
  return <span className={`mt-1 inline-flex rounded-full px-2 py-1 text-xs font-medium ${aging.isStale ? "bg-amber-100 text-amber-900" : "bg-muted text-muted-foreground"}`}>{aging.label}</span>;
}

/** "Sent back 3 days ago" and, once the emailed edit link has run out, "Edit link expired" (the original SentBackIndicators). */
export function SentBackIndicators({ status }: { status: { label: string; isStale: boolean; isExpired: boolean } | null }) {
  if (!status) return null;
  return (
    <div className="flex flex-wrap gap-1.5">
      <span className={`rounded-full px-2 py-1 text-xs font-medium ${status.isStale ? "bg-amber-100 text-amber-900" : "bg-muted text-muted-foreground"}`}>{status.label}</span>
      {status.isExpired ? <span className="rounded-full bg-red-100 px-2 py-1 text-xs font-semibold text-red-800">Edit link expired</span> : null}
    </div>
  );
}
