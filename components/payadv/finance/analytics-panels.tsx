import { formatDateOnlyShort } from "@/lib/payadv/date-time";
import { formatApprovalTime, type FinanceAnalytics } from "@/lib/payadv/finance/analytics";

const money = (value: number) => `₹ ${value.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function Panel({ title, subtitle, children }: { title: string; subtitle: string; children: React.ReactNode }) {
  return (
    <section className="rounded-lg border bg-card p-5">
      <h2 className="font-title text-xl text-primary">{title}</h2>
      <p className="mb-5 text-xs text-muted-foreground">{subtitle}</p>
      {children}
    </section>
  );
}

function TotalCard({ label, value, detail }: { label: string; value: number; detail: string }) {
  return (
    <div className="rounded-lg border bg-card p-5">
      <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{label}</p>
      <p className="mt-2 font-title text-3xl text-primary">{money(value)}</p>
      <p className="mt-1 text-xs text-muted-foreground">{detail}</p>
    </div>
  );
}

/** The overview under the pipeline summary: weekly submissions, payment type, top vendors, authority recommendation time, financial year totals. */
export function AnalyticsPanels({ analytics }: { analytics: FinanceAnalytics }) {
  const a = analytics;
  return (
    <div className="flex flex-col gap-8">
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Panel title="Submissions over time" subtitle="Weekly count · last 90 days">
          <div className="flex h-48 items-end gap-2 border-b pt-6">
            {a.weeks.map((week) => (
              <div key={week.start} className="flex min-w-0 flex-1 flex-col items-center justify-end gap-2">
                <span className="text-xs font-medium text-primary">{week.count || ""}</span>
                <div className="w-full rounded-t bg-[#2e8b57]" style={{ height: `${Math.max(week.count ? 8 : 2, (week.count / a.maxWeeklyCount) * 120)}px` }} />
                <span className="hidden text-[10px] text-muted-foreground sm:block">{formatDateOnlyShort(week.start)}</span>
              </div>
            ))}
          </div>
        </Panel>

        <Panel title="Breakdown by payment type" subtitle="Current financial year">
          <div className="divide-y">
            {a.modes.map((mode) => (
              <div key={mode.key} className="flex items-center justify-between gap-4 py-4 first:pt-0 last:pb-0">
                <div>
                  <p className="font-medium text-primary">{mode.label}</p>
                  <p className="text-xs text-muted-foreground">
                    {mode.count} submission{mode.count === 1 ? "" : "s"}
                  </p>
                </div>
                <p className="font-title text-xl text-primary">{money(mode.amount)}</p>
              </div>
            ))}
          </div>
        </Panel>

        <Panel title="Top vendors by amount" subtitle={`Top 5 · ${a.financialYear}`}>
          {a.topVendors.length ? (
            <ol className="divide-y">
              {a.topVendors.map((vendor, index) => (
                <li key={vendor.name} className="flex items-center justify-between gap-4 py-3 first:pt-0 last:pb-0">
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="text-sm text-muted-foreground">{index + 1}</span>
                    <div className="min-w-0">
                      <p className="truncate font-medium text-primary">{vendor.name}</p>
                      <p className="text-xs text-muted-foreground">
                        {vendor.count} submission{vendor.count === 1 ? "" : "s"}
                      </p>
                    </div>
                  </div>
                  <span className="text-sm font-medium whitespace-nowrap">{money(vendor.amount)}</span>
                </li>
              ))}
            </ol>
          ) : (
            <p className="text-sm text-muted-foreground">No submissions in this financial year.</p>
          )}
        </Panel>

        <Panel title="Authority recommendation time" subtitle="Average for recommended submissions this financial year">
          <p className="font-title text-4xl text-primary">{formatApprovalTime(a.averageApprovalHours)}</p>
          <p className="mt-2 text-sm text-muted-foreground">
            Based on {a.approvalCount} recommended submission{a.approvalCount === 1 ? "" : "s"}.
          </p>
        </Panel>
      </div>

      <section>
        <h2 className="mb-3 font-title text-xl text-primary">Financial Year Totals</h2>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <TotalCard label="Submitted" value={a.totalSubmitted} detail={`${a.submissionCount} submissions`} />
          <TotalCard label="Paid / Settled" value={a.totalPaid} detail="Cash completed + NEFT payments recorded" />
          <TotalCard label="Still Pending" value={a.stillPending} detail="Submitted amount less paid / settled" />
        </div>
      </section>
    </div>
  );
}
