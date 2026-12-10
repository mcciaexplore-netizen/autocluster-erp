import { APPROVAL_STAGE_STYLE, PIPELINE_STAGE_ORDER, STAGE_STYLE } from "@/lib/payadv/pipeline";

/**
 * Compact, collapsed-by-default legend (a native <details>, no client script) mapping every stage's colour to its full name
 * and short badge text. "Paid" alone does not say whether that is Cash or NEFT, so the legend spells out both. An
 * organisation's extra approval levels share one indigo family, listed last.
 */
export function StageLegend({ withApprovalLevels = false }: { withApprovalLevels?: boolean }) {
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
              <span className={`h-2.5 w-2.5 flex-none rounded-full ${style.dot}`} />
              <span className="font-medium text-foreground">{style.shortLabel}</span>
              <span className="text-muted-foreground/70">- {stage}</span>
            </div>
          );
        })}
        {withApprovalLevels ? (
          <div className="flex items-center gap-2 text-xs whitespace-nowrap text-muted-foreground">
            <span className={`h-2.5 w-2.5 flex-none rounded-full ${APPROVAL_STAGE_STYLE.dot}`} />
            <span className="font-medium text-foreground">{APPROVAL_STAGE_STYLE.shortLabel}</span>
            <span className="text-muted-foreground/70">- Waiting on an approval level</span>
          </div>
        ) : null}
      </div>
    </details>
  );
}
