import Link from "next/link";
import { PIPELINE_SUMMARY_STAGES } from "@/lib/payadv/dashboard/stages";
import { APPROVAL_STAGE_STYLE, STAGE_FOR_TAB, STAGE_STYLE, type StageStyle } from "@/lib/payadv/pipeline";

export type PipelineSummaryMetric = { tab: string; count: number; sum: number };
export type PipelineSummaryStage = {
  tab: string;
  label: string;
  /** Use another stage's colours (the "In Finance Processing" card uses "Received & In Process"); "approval" is the indigo family. */
  styleStage?: keyof typeof STAGE_STYLE | "approval";
};

const money = (value: number) => `₹ ${value.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const styleOf = (tab: string, styleStage?: PipelineSummaryStage["styleStage"]): StageStyle => {
  if (styleStage === "approval") return APPROVAL_STAGE_STYLE;
  if (styleStage) return STAGE_STYLE[styleStage];
  const standard = STAGE_FOR_TAB[tab as keyof typeof STAGE_FOR_TAB];
  return standard ? STAGE_STYLE[standard] : APPROVAL_STAGE_STYLE;
};

/** The pipeline cards: how many requests (and how much money) are at each stage. Generic: Finance may use it with its own list of stages. */
export function PipelineSummary({
  metrics,
  hrefFor,
  stages = PIPELINE_SUMMARY_STAGES,
  title = "Pipeline Summary",
}: {
  metrics: PipelineSummaryMetric[];
  hrefFor?: (tab: string) => string;
  stages?: PipelineSummaryStage[];
  /** Heading above the cards; null for none (when the caller supplies its own). */
  title?: string | null;
}) {
  return (
    <section>
      {title === null ? null : <h2 className="mb-3 text-xl font-semibold text-primary">{title}</h2>}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {stages.map(({ tab, label, styleStage }) => {
          const metric = metrics.find((row) => row.tab === tab) ?? { count: 0, sum: 0 };
          const style = styleOf(tab, styleStage);
          const content = (
            <>
              <span className="flex items-center gap-1.5 text-xs font-medium tracking-wide text-muted-foreground uppercase">
                <span className={`h-1.5 w-1.5 flex-none rounded-full ${style.dot}`} />
                {label}
              </span>
              <span className="text-3xl font-semibold text-primary">{metric.count}</span>
              <span className="text-xs text-muted-foreground">{money(metric.sum)}</span>
            </>
          );
          const classes = "flex min-h-32 flex-col justify-between rounded-lg border bg-card p-4";
          return hrefFor ? (
            <Link key={tab} href={hrefFor(tab)} className={`${classes} hover:border-primary hover:shadow-sm`}>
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
