import Link from "next/link";
import { standardStageOfTab } from "@/lib/payadv/finance/filters";
import { APPROVAL_STAGE_STYLE, STAGE_STYLE, type StageTab } from "@/lib/payadv/pipeline";
import { cn } from "@/lib/utils";

const money = (value: number) => `₹ ${value.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export interface PipelineSummaryMetric {
  tab: StageTab;
  label: string;
  count: number;
  /** Rupees. */
  sum: number;
}

/** "Pipeline Summary": one card per stage with its count and total amount; each card opens that stage's tab. Port of the original PipelineSummary. */
export function PipelineSummary({ metrics, hrefFor, title = "Pipeline Summary" }: { metrics: PipelineSummaryMetric[]; hrefFor?: (tab: StageTab) => string; title?: string | null }) {
  return (
    <section>
      {title === null ? null : <h2 className="mb-3 font-title text-xl text-primary">{title}</h2>}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {metrics.map(({ tab, label, count, sum }) => {
          const standard = standardStageOfTab(tab);
          const style = standard ? STAGE_STYLE[standard] : APPROVAL_STAGE_STYLE;
          const content = (
            <>
              <span className="flex items-center gap-1.5 text-xs font-medium tracking-wide text-muted-foreground uppercase">
                <span className={cn("size-1.5 flex-none rounded-full", style.dot)} />
                {label}
              </span>
              <span className="font-title text-3xl text-primary">{count}</span>
              <span className="text-xs text-muted-foreground">{money(sum)}</span>
            </>
          );
          const classes = "flex min-h-32 flex-col justify-between rounded-lg border bg-card p-4";
          return hrefFor ? (
            <Link key={tab} href={hrefFor(tab)} className={cn(classes, "hover:border-primary hover:shadow-sm")}>
              {content}
            </Link>
          ) : (
            <div key={tab} className={classes}>
              {content}
            </div>
          );
        })}
      </div>
    </section>
  );
}
