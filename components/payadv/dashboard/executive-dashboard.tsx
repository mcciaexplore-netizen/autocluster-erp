import { PipelineSummary, type PipelineSummaryMetric, type PipelineSummaryStage } from "@/components/payadv/dashboard/pipeline-summary";
import { APPROVAL_LEVELS_TAB, formatDuration, type IntervalMetric } from "@/lib/payadv/dashboard/executive";

/**
 * The executive dashboard (the original "DG Executive Dashboard"): an organisation-wide pipeline overview and how long each
 * hand-over takes. Aggregates only; nobody sees a request they could not otherwise see.
 */
export function ExecutiveDashboard({ metrics, intervals, withApprovalLevels }: { metrics: PipelineSummaryMetric[]; intervals: IntervalMetric[]; withApprovalLevels: boolean }) {
  const stages: PipelineSummaryStage[] = [
    { tab: "waiting_authority", label: "Waiting on Authority" },
    ...(withApprovalLevels ? [{ tab: APPROVAL_LEVELS_TAB, label: "Waiting on Approval Levels", styleStage: "approval" as const }] : []),
    { tab: "awaiting_finance", label: "Awaiting Finance Review" },
    { tab: "finance_processing", label: "In Finance Processing", styleStage: "Received & In Process" },
    { tab: "sent_back", label: "Sent Back" },
  ];
  return (
    <div className="flex flex-col gap-8">
      <p className="text-sm text-muted-foreground">Organization-wide payment pipeline overview</p>
      <PipelineSummary metrics={metrics} stages={stages} />
      <section>
        <h2 className="mb-3 text-xl font-semibold text-primary">Processing Efficiency</h2>
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          {intervals.map((interval) => (
            <article key={interval.key} className="rounded-lg border bg-card p-5">
              <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{interval.label}</p>
              <p className="mt-1 text-xs text-muted-foreground">{interval.description}</p>
              <p className="mt-4 text-3xl font-semibold text-primary">{formatDuration(interval.averageHours)}</p>
              <p className="mt-1 text-xs text-muted-foreground">
                Average across {interval.completedCount} completed interval{interval.completedCount === 1 ? "" : "s"}
              </p>
              <div className="mt-4 border-t pt-3 text-sm">
                <p>
                  <span className="font-semibold text-primary">{interval.stuckCount}</span> currently waiting
                </p>
                {interval.longestPending ? (
                  <p className="mt-1 text-xs text-amber-700">
                    Longest: {interval.longestPending.reference} · {formatDuration(interval.longestPending.hours)}
                  </p>
                ) : (
                  <p className="mt-1 text-xs text-muted-foreground">No submission currently waiting.</p>
                )}
              </div>
            </article>
          ))}
        </div>
      </section>
      <p className="text-xs text-muted-foreground">Averages include only submissions that completed each interval. Pending submissions are shown separately and never counted as zero.</p>
    </div>
  );
}
