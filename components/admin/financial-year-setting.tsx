import Link from "next/link";
import type { FinancialYearView } from "@/lib/admin/bill-views";
import { fyMonthName, fyRangeText } from "@/lib/admin/financial-year";

/**
 * Settings > Admin > Financial year: it only SHOWS the month every year total in Admin starts from. The month is Invoicing's own setting (it is also the month
 * of the year code in invoice numbers), so it is changed in Settings > Invoicing and nowhere else: Admin has no form, no button and no action to change it.
 */
export function FinancialYearSetting({ v }: { v: FinancialYearView }) {
  return (
    <section className="flex flex-col gap-3 rounded-2xl border bg-card p-4" aria-labelledby="admin-fy-title">
      <div>
        <h2 id="admin-fy-title" className="text-lg font-semibold text-primary">
          Financial year
        </h2>
        <p className="text-sm text-muted-foreground">
          Every year total and every year choice in Admin (the expenses and the housekeeping and security bills) runs for a financial year, from the first month to the month before it. It changes only what is shown, never what is saved.
        </p>
      </div>
      <p className="text-sm">
        <span className="text-muted-foreground">The financial year starts in </span>
        <strong>{fyMonthName(v.month)}</strong>
        <span className="text-muted-foreground">. For example, the year that starts in {fyMonthName(v.month)} 2026 runs {fyRangeText(2026, v.month)}.</span>
      </p>
      <p className="text-sm text-muted-foreground">
        This month is set in{" "}
        <Link href="/settings/invoicing" className="font-medium text-primary underline-offset-2 hover:underline">
          Settings &gt; Invoicing
        </Link>
        , because Invoicing also uses it for the year code of its invoice numbers. It cannot be changed from the Admin settings.
      </p>
    </section>
  );
}
