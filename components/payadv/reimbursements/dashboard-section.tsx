import Link from "next/link";
import { getReimbursementsDashboard, type ReimbursementRow, type ReimbursementStageMetric } from "@/lib/payadv/data/reimbursements";
import { STAGE_FOR_TAB, STAGE_STYLE, type FixedStageTab } from "@/lib/payadv/pipeline";
import { REIMBURSEMENTS_PATH, formatAmount, reimbursementsHeading, type PaymentModeFilter } from "@/lib/payadv/vendor-review/reimbursements";
import { ReimbursementsTable } from "./reimbursements-view";

const LATEST = 5;

/** What the section shows: data in, markup out (the original's ReimbursementsDashboardView). */
export function ReimbursementsDashboardView({
  metrics,
  rows,
  roleMode,
  label,
}: {
  metrics: ReimbursementStageMetric[];
  rows: ReimbursementRow[];
  roleMode?: PaymentModeFilter | null;
  label: string;
}) {
  const total = metrics.reduce((sum, metric) => sum + metric.count, 0);
  const modeQuery = roleMode ? `paymentMode=${roleMode}` : "";
  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-title text-xl text-primary">{reimbursementsHeading(label)}</h2>
          <p className="text-xs text-muted-foreground">Expense reimbursements for staff, Cash and Online. Same stages as Submissions.</p>
        </div>
        <Link href={`${REIMBURSEMENTS_PATH}${modeQuery ? `?${modeQuery}` : ""}`} className="text-sm font-medium text-primary underline hover:no-underline">
          View all
        </Link>
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {metrics.map((metric) => {
          const style = STAGE_STYLE[STAGE_FOR_TAB[metric.tab as Exclude<FixedStageTab, "all">]];
          return (
            <Link key={metric.tab} href={`${REIMBURSEMENTS_PATH}?tab=${metric.tab}${modeQuery ? `&${modeQuery}` : ""}`} className="rounded-xl border bg-card p-3 hover:bg-secondary/40">
              <span className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
                <span className={`size-2.5 rounded-full ${style.dot}`} aria-hidden />
                {metric.label}
              </span>
              <span className="mt-1 block text-2xl font-semibold text-primary tabular-nums">{metric.count}</span>
              <span className="block text-xs text-muted-foreground tabular-nums">₹ {formatAmount(metric.sum)}</span>
            </Link>
          );
        })}
      </div>
      {total === 0 ? (
        <p className="rounded-xl border px-4 py-6 text-center text-sm text-muted-foreground">No reimbursements yet.</p>
      ) : (
        <>
          <h3 className="text-sm font-medium text-primary">Latest {Math.min(LATEST, rows.length)}</h3>
          <ReimbursementsTable rows={rows} label={label} />
        </>
      )}
    </section>
  );
}

/**
 * The Reimbursements section of the Finance dashboard (for a person with `finance.view`): a card per stage
 * and the latest five. Scoped like the rest of the dashboard: `roleMode` (a Cash admin sees Cash, a Payment
 * Advice admin Online) defaults to what the person's own permissions give; pass null for everything.
 */
export async function ReimbursementsDashboardSection({ roleMode }: { roleMode?: PaymentModeFilter | null }) {
  const data = await getReimbursementsDashboard(roleMode);
  return <ReimbursementsDashboardView metrics={data.metrics} rows={data.rows} roleMode={data.roleMode} label={data.label} />;
}
