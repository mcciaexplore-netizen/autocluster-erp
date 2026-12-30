"use client";

import { useState } from "react";
import { Field } from "@/components/forms/field";
import { fieldCls, useAct } from "@/components/projects/ui";
import { Button } from "@/components/ui/button";
import { saveAdminSettingsAction } from "@/lib/actions/admin-settings";
import { typedNumber } from "@/lib/quotes/strict-number";

/** Settings > Admin: the two reminders that an agreement is about to end, and the yearly rise in rent. */
export function AdminSettings({ expiryReminderFirstDays, expiryReminderSecondDays, annualEscalationPct }: { expiryReminderFirstDays: number; expiryReminderSecondDays: number; annualEscalationPct: string }) {
  const { pending, run } = useAct();
  const [first, setFirst] = useState(String(expiryReminderFirstDays));
  const [second, setSecond] = useState(String(expiryReminderSecondDays));
  const [rise, setRise] = useState(annualEscalationPct);
  return (
    <form
      className="flex flex-col gap-4 rounded-2xl border bg-card p-4"
      onSubmit={(e) => {
        e.preventDefault();
        run(() => saveAdminSettingsAction({ expiryReminderFirstDays: typedNumber(first), expiryReminderSecondDays: typedNumber(second), annualEscalationPct: rise.trim() === "" ? null : typedNumber(rise, 2) }), "Settings saved");
      }}
    >
      <Field label="First reminder, days before an agreement ends" required helper="Whole days, from 1 to 365.">
        {(p) => <input {...p} type="number" inputMode="numeric" min={1} max={365} step={1} value={first} onChange={(e) => setFirst(e.target.value)} className={fieldCls} />}
      </Field>
      <Field label="Second reminder, days before an agreement ends" required helper="Closer to the end than the first reminder, so a smaller number.">
        {(p) => <input {...p} type="number" inputMode="numeric" min={1} max={365} step={1} value={second} onChange={(e) => setSecond(e.target.value)} className={fieldCls} />}
      </Field>
      <Field label="Yearly rise in rent, in percent" optional helper="For example 5 or 7.5. Leave it empty until it is decided: nothing is raised on its own, it is only offered when a revised rent is asked for.">
        {(p) => <input {...p} type="number" inputMode="decimal" min={0} max={100} step="0.01" value={rise} onChange={(e) => setRise(e.target.value)} className={fieldCls} />}
      </Field>
      <div className="flex justify-end">
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : "Save the settings"}
        </Button>
      </div>
    </form>
  );
}
