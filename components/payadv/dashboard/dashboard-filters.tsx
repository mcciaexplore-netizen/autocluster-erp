import Link from "next/link";
import { DECISIONS, SORTS, hasActiveFilters, type DashboardCounts, type DashboardFilters as Filters } from "@/lib/payadv/dashboard/filters";
import { stageButtons } from "@/lib/payadv/dashboard/stages";
import { tabStyle } from "@/lib/payadv/dashboard/stages";

const neutralActive = "border-primary bg-primary text-primary-foreground";
const neutralInactive = "border-input bg-card text-muted-foreground hover:border-primary hover:text-primary";
const buttonClass = "rounded-md border px-3 py-1.5 text-sm font-medium";
const fieldClass = "rounded-md border border-input bg-card px-3 py-2 text-sm text-foreground";

/** The report's address for a dashboard: the same query string as the table (tab, stage, decision, search, dates, sort) on the report route. */
export function reportHref(kind: "history" | "requests" | "team", base: Record<string, string>, filters: Filters): string {
  const query = new URLSearchParams({ kind });
  const next: Record<string, string | undefined> = { ...(base.scope ? { scope: base.scope } : {}), stage: filters.stage, decision: filters.decision, q: filters.q, dateFrom: filters.dateFrom, dateTo: filters.dateTo, sort: filters.sort };
  for (const [name, value] of Object.entries(next)) if (value) query.set(name, value);
  return `/api/payment-desk/approvals/report?${query.toString()}`;
}

/**
 * The stage filter (and, on History, the Decision filter), the sort, the search box and the submitted date range above a dashboard
 * table, with the Excel report button. One component for every dashboard tab so they cannot drift. Plain links and a GET form: the
 * state lives in the address, and the tab links carry none of it, so switching tabs resets to All. Counts come from the dashboard's
 * own scoped query; this only renders them. Generic: `path` is the page it filters, `base` the tab's own parameters.
 */
export function DashboardFilters({
  path,
  base,
  filters,
  counts,
  levels,
  showDecision,
  report,
}: {
  path: string;
  /** The tab's own address parameters, kept on every link (the tab, or the Team scope). */
  base: Record<string, string>;
  filters: Filters;
  counts: DashboardCounts;
  /** How many extra approval levels the stage buttons offer ("Waiting on level N"). */
  levels: number;
  showDecision: boolean;
  /** Which report the button downloads; omit for none. */
  report?: "history" | "requests" | "team";
}) {
  const href = (patch: Partial<Record<keyof Filters, string | undefined>>) => {
    const next: Record<string, string | undefined> = { ...base, stage: filters.stage, decision: filters.decision, q: filters.q, dateFrom: filters.dateFrom, dateTo: filters.dateTo, sort: filters.sort, ...patch };
    const query = new URLSearchParams(Object.entries(next).filter((entry): entry is [string, string] => Boolean(entry[1])));
    return `${path}?${query.toString()}`;
  };
  // Only stages with rows, plus the selected one so it can always be undone.
  const stages = stageButtons(levels).filter(({ tab }) => (counts.stages[tab] ?? 0) > 0 || filters.stage === tab);
  const decisions = DECISIONS.filter(({ value }) => counts.decisions[value] > 0 || filters.decision === value);

  return (
    <section aria-label="Filter submissions" className="flex flex-col gap-3">
      <div role="group" aria-label="Filter by stage" className="flex flex-wrap items-center gap-2">
        <Link href={href({ stage: undefined })} aria-current={!filters.stage ? "true" : undefined} className={`${buttonClass} ${!filters.stage ? neutralActive : neutralInactive}`}>
          All ({counts.all})
        </Link>
        {stages.map(({ tab, label }) => {
          const style = tabStyle(tab);
          const active = filters.stage === tab;
          return (
            <Link key={tab} href={href({ stage: tab })} aria-current={active ? "true" : undefined} className={`${buttonClass} ${active ? style.tabActive : style.tabInactive}`}>
              {label} ({counts.stages[tab] ?? 0})
            </Link>
          );
        })}
        {report && counts.all > 0 ? (
          <a href={reportHref(report, base, filters)} download className={`${buttonClass} inline-flex items-center gap-1.5 border-emerald-700 bg-emerald-700 text-white hover:bg-emerald-800`} title="Download the submissions listed below as an Excel file">
            <svg aria-hidden="true" viewBox="0 0 20 20" fill="currentColor" className="h-4 w-4">
              <path d="M10 2a1 1 0 0 1 1 1v8.586l2.293-2.293a1 1 0 1 1 1.414 1.414l-4 4a1 1 0 0 1-1.414 0l-4-4a1 1 0 1 1 1.414-1.414L9 11.586V3a1 1 0 0 1 1-1ZM4 15a1 1 0 0 1 1 1v1h10v-1a1 1 0 1 1 2 0v1a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-1a1 1 0 0 1 1-1Z" />
            </svg>
            Download Report
          </a>
        ) : null}
      </div>
      {showDecision ? (
        <div role="group" aria-label="Filter by decision" className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-muted-foreground">Decision:</span>
          <Link href={href({ decision: undefined })} aria-current={!filters.decision ? "true" : undefined} className={`${buttonClass} ${!filters.decision ? neutralActive : neutralInactive}`}>
            All
          </Link>
          {decisions.map(({ value, label }) => {
            const active = filters.decision === value;
            return (
              <Link key={value} href={href({ decision: value })} aria-current={active ? "true" : undefined} className={`${buttonClass} ${active ? neutralActive : neutralInactive}`}>
                {label} ({counts.decisions[value]})
              </Link>
            );
          })}
        </div>
      ) : null}
      <div role="group" aria-label="Sort submissions" className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-muted-foreground">Sort:</span>
        <Link href={href({ sort: undefined })} aria-current={!filters.sort ? "true" : undefined} className={`${buttonClass} ${!filters.sort ? neutralActive : neutralInactive}`}>
          Default
        </Link>
        {SORTS.map(({ value, label }) => {
          const active = filters.sort === value;
          return (
            <Link key={value} href={href({ sort: value })} aria-current={active ? "true" : undefined} className={`${buttonClass} ${active ? neutralActive : neutralInactive}`}>
              {label}
            </Link>
          );
        })}
      </div>
      <form method="get" action={path} className="flex flex-wrap items-end gap-3 rounded-md border p-3">
        {Object.entries(base).map(([name, value]) => (
          <input key={name} type="hidden" name={name} value={value} />
        ))}
        {filters.stage ? <input type="hidden" name="stage" value={filters.stage} /> : null}
        {filters.decision ? <input type="hidden" name="decision" value={filters.decision} /> : null}
        {filters.sort ? <input type="hidden" name="sort" value={filters.sort} /> : null}
        <label className="flex min-w-0 flex-1 basis-56 flex-col gap-1 text-xs font-medium text-muted-foreground">
          Search
          <input type="search" name="q" defaultValue={filters.q ?? ""} maxLength={100} placeholder="Reference, payee or particulars" className={`w-full ${fieldClass}`} />
        </label>
        <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
          From
          <input type="date" name="dateFrom" defaultValue={filters.dateFrom ?? ""} className={fieldClass} />
        </label>
        <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
          To
          <input type="date" name="dateTo" defaultValue={filters.dateTo ?? ""} className={fieldClass} />
        </label>
        <div className="flex gap-2">
          <button type="submit" className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90">
            Apply
          </button>
          {hasActiveFilters(filters) ? (
            <Link href={clearFiltersHref(path, base)} className="rounded-md border border-input px-4 py-2 text-sm font-medium text-foreground hover:bg-muted">
              Clear
            </Link>
          ) : null}
        </div>
      </form>
    </section>
  );
}

/** The tab with no filters: "All", no search, no dates (and the default order). */
export function clearFiltersHref(path: string, base: Record<string, string>) {
  const query = new URLSearchParams(base).toString();
  return query ? `${path}?${query}` : path;
}

/** Shown instead of the table when filters leave nothing. */
export function FilteredEmptyState({ path, base, filters }: { path: string; base: Record<string, string>; filters: Filters }) {
  return (
    <div className="rounded-lg border p-10 text-center text-sm text-muted-foreground">
      {filters.stage ? "No submissions in this stage" : "No submissions match these filters"}.{" "}
      <Link href={clearFiltersHref(path, base)} className="font-medium text-primary underline">
        Clear the filter
      </Link>
    </div>
  );
}
