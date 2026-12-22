"use client";

import { useState } from "react";
import { Field } from "@/components/forms/field";
import { fieldCls, useAct } from "@/components/projects/ui";
import { Button } from "@/components/ui/button";
import { saveDashboardSettingsAction } from "@/lib/actions/dashboard-settings";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** Settings > Dashboard: the month the financial year starts. Quarters, half-years and the year on the dashboard follow it. */
export function DashboardSettings({ fyStartMonth }: { fyStartMonth: number }) {
  const { pending, run } = useAct();
  const [month, setMonth] = useState(String(fyStartMonth));
  return (
    <form
      className="flex flex-col gap-4 rounded-2xl border bg-card p-4"
      onSubmit={(e) => {
        e.preventDefault();
        run(() => saveDashboardSettingsAction({ fyStartMonth: Number(month) }), "Settings saved");
      }}
    >
      <Field label="The financial year starts in" required helper="India's financial year starts in April. Quarters, half-years and the year on the dashboard follow this month.">
        {(p) => (
          <select {...p} value={month} onChange={(e) => setMonth(e.target.value)} className={fieldCls}>
            {MONTHS.map((m, i) => (
              <option key={m} value={i + 1}>
                {m}
              </option>
            ))}
          </select>
        )}
      </Field>
      <div className="flex justify-end">
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : "Save the settings"}
        </Button>
      </div>
    </form>
  );
}
