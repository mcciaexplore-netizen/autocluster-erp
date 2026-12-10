import { PIPELINE_STAGE_ORDER, STAGE_STYLE, stageStyleFor } from "@/lib/payadv/pipeline";
import type { SentBackStatus } from "@/lib/payadv/send-back-status";
import { cn } from "@/lib/utils";

/**
 * The stage of a row as a coloured chip: a short label in the stage's colour (the colour reinforces, the text carries the meaning).
 * Port of the original StageBadge; one extra "Waiting on <level>" colour family for an organisation's own approval levels.
 */
export function StageBadge({ stage, className, label }: { stage: string; className?: string; label?: string }) {
  const style = stageStyleFor(stage);
  return (
    <span title={stage} className={cn("inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium", style.badge, className)}>
      {label ?? style.shortLabel}
    </span>
  );
}

/** Collapsed-by-default legend of the stage colours (native <details>, no script). Port of the original StageLegend. */
export function StageLegend() {
  return (
    <details className="group w-fit rounded-md border bg-card text-sm open:shadow-sm">
      <summary className="cursor-pointer list-none px-3 py-1.5 font-medium text-muted-foreground marker:content-none hover:text-primary">
        <span className="inline-flex items-center gap-1.5">
          Stage colors
          <span className="text-muted-foreground/70 transition-transform group-open:rotate-180">▾</span>
        </span>
      </summary>
      <div className="grid grid-cols-1 gap-x-6 gap-y-1.5 border-t px-3 py-2.5 sm:grid-cols-2">
        {PIPELINE_STAGE_ORDER.map((stage) => {
          const style = STAGE_STYLE[stage];
          return (
            <div key={stage} className="flex items-center gap-2 text-xs whitespace-nowrap text-muted-foreground">
              <span className={cn("size-2.5 flex-none rounded-full", style.dot)} />
              <span className="font-medium text-foreground">{style.shortLabel}</span>
              <span className="text-muted-foreground/70">- {stage}</span>
            </div>
          );
        })}
      </div>
    </details>
  );
}

/** "3 days in Verified - Ready for Payment", amber once it is stale (the organisation's own number of days). */
export function StageAgingIndicator({ aging }: { aging: { label: string; isStale: boolean } | null }) {
  if (!aging) return null;
  return <span className={cn("mt-1 inline-flex rounded-full px-2 py-1 text-xs font-medium", aging.isStale ? "bg-amber-100 text-amber-900" : "bg-muted text-muted-foreground")}>{aging.label}</span>;
}

/** How long a request has been sent back, and whether the submitter's edit link has expired. */
export function SentBackIndicators({ status }: { status: SentBackStatus | null }) {
  if (!status) return null;
  return (
    <div className="flex flex-wrap gap-1.5">
      <span className={cn("rounded-full px-2 py-1 text-xs font-medium", status.isStale ? "bg-amber-100 text-amber-900" : "bg-muted text-muted-foreground")}>{status.label}</span>
      {status.isExpired ? <span className="rounded-full bg-red-100 px-2 py-1 text-xs font-semibold text-red-800">Edit link expired</span> : null}
    </div>
  );
}

/** Flags a request whose invoice printed different bank details than the vendor's account on file (the account on file was used). */
export function BankDetailsMismatchBadge({ bankDetailsMismatch }: { bankDetailsMismatch: boolean }) {
  if (!bankDetailsMismatch) return null;
  return (
    <span
      title="The invoice's printed bank details didn't match what's on file for this vendor - the system record was used. Verify before paying."
      className="inline-flex items-center gap-1 rounded-full bg-[#b3261e]/10 px-2 py-0.5 text-[11px] font-semibold text-[#b3261e]"
    >
      ⚠ Bank details mismatch
    </span>
  );
}
