"use client";

import { useState } from "react";
import { Field } from "@/components/forms/field";
import { fieldCls, useAct } from "@/components/projects/ui";
import { Button } from "@/components/ui/button";
import { saveFinancialYearStartAction } from "@/lib/actions/admin-settings";
import type { FinancialYearView } from "@/lib/admin/bill-views";
import { fyMonthName, fyRangeText } from "@/lib/admin/financial-year";

/**
 * Settings > Admin > Financial year: the month every year total in Admin starts from (April by default). Admin and Accounts may both set it. It changes only
 * what is shown, never what is saved, and it is the same month Invoicing uses for the year code of its numbers.
 */
export function FinancialYearSetting({ v }: { v: FinancialYearView }) {
  const { pending, run } = useAct();
  const [month, setMonth] = useState(String(v.month));
  const m = Number(month);
  return (
    <form
      className="flex flex-col gap-4 rounded-2xl border bg-card p-4"
      onSubmit={(e) => {
        e.preventDefault();
        run(() => saveFinancialYearStartAction({ month: m }), "The financial year start was saved.");
      }}
    >
      <div>
        <h2 className="text-lg font-semibold text-primary">Financial year</h2>
        <p className="text-sm text-muted-foreground">
          Every year total and every year choice in Admin (the expenses and the housekeeping and security bills) runs for a financial year, from this month to the month before it. It changes only what is shown, never what is saved.
        </p>
        <p className="mt-1 text-sm text-muted-foreground">This is the same month Invoicing uses for the year code of its numbers, so changing it here changes it there too.</p>
      </div>
      <Field label="The financial year starts in" required helper={`For example, a year that starts in ${fyMonthName(m)} 2026 runs ${fyRangeText(2026, m)}. Choose January for the calendar year.`}>
        {(p) => (
          <select {...p} className={fieldCls} value={month} onChange={(e) => setMonth(e.target.value)}>
            {Array.from({ length: 12 }, (_, i) => (
              <option key={i + 1} value={String(i + 1)}>
                {fyMonthName(i + 1)}
                {i + 1 === 4 ? " (usual)" : ""}
              </option>
            ))}
          </select>
        )}
      </Field>
      <div className="flex justify-end">
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : "Save the financial year"}
        </Button>
      </div>
    </form>
  );
}
