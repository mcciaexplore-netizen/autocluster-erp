import Link from "next/link";
import { StageLegend } from "@/components/payadv/finance/badges";
import { searchParamsRecordToURLSearchParams, standardStageOfTab, type SearchParamsRecord } from "@/lib/payadv/finance/filters";
import { APPROVAL_STAGE_STYLE, STAGE_STYLE, type StageTab } from "@/lib/payadv/pipeline";
import { cn } from "@/lib/utils";

export const FINANCE_PATH = "/payment-desk/finance";

/** The address of the dashboard with some parameters changed (an empty value removes one). Used by every link that keeps the filters. */
export function financeQuery(base: SearchParamsRecord, updates: Record<string, string | undefined>): string {
  const params = searchParamsRecordToURLSearchParams(base);
  for (const [key, value] of Object.entries(updates)) {
    if (value === undefined || value === "") params.delete(key);
    else params.set(key, value);
  }
  const text = params.toString();
  return text ? `?${text}` : "?";
}

/** The colours of a tab: its own stage's, the "approval level" family for an extra level, neutral for "All". */
function tabStyle(tab: StageTab) {
  if (tab === "all") return null;
  const standard = standardStageOfTab(tab);
  return standard ? STAGE_STYLE[standard] : APPROVAL_STAGE_STYLE;
}

/** The tab bar: one tab per stage (and one "Waiting on level N" per approval level in flight), each with its count under the current filters. */
export function FinanceTabs({ tabs, active, searchParams }: { tabs: { tab: StageTab; label: string; count: number | null }[]; active: StageTab; searchParams: SearchParamsRecord }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      {tabs.map(({ tab, label, count }) => {
        const style = tabStyle(tab);
        const isActive = tab === active;
        return (
          <Link
            key={tab}
            href={financeQuery(searchParams, { tab, page: undefined, needsPayable: undefined })}
            aria-current={isActive ? "page" : undefined}
            className={cn(
              "rounded-md border px-4 py-2 text-sm font-medium",
              isActive ? (style ? style.tabActive : "border-primary bg-primary text-primary-foreground") : style ? style.tabInactive : "bg-card text-muted-foreground hover:border-primary hover:text-primary",
            )}
          >
            {label}
            {count !== null ? ` (${count})` : ""}
          </Link>
        );
      })}
      <StageLegend />
    </div>
  );
}
