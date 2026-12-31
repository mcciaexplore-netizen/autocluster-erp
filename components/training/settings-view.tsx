"use client";

import { useState } from "react";
import { HistoryList } from "@/components/documents/ui";
import { Field } from "@/components/forms/field";
import { Section } from "@/components/maintenance/ui";
import { fieldCls, useAct } from "@/components/projects/ui";
import { Button } from "@/components/ui/button";
import { saveTrainingSettingsAction } from "@/lib/actions/training";
import { typedNumber } from "@/lib/quotes/strict-number";
import type { TrainingSettingsView } from "@/lib/training-data";

const area = "w-full rounded-xl border border-input bg-card px-3 py-2 text-base";

/** Settings > Skill Development. */
export function TrainingSettings({ data }: { data: TrainingSettingsView }) {
  const { pending, run } = useAct();
  const { history, ...start } = data;
  const [v, setV] = useState(start);
  const set = (p: Partial<typeof v>) => setV((x) => ({ ...x, ...p }));
  const line = (k: keyof typeof v, label: string, helper?: string, optional?: boolean) => (
    <Field label={label} helper={helper} required={!optional} optional={optional}>
      {(p) => <input {...p} value={v[k]} onChange={(e) => set({ [k]: e.target.value })} maxLength={120} className={fieldCls} autoComplete="off" />}
    </Field>
  );
  return (
    <form noValidate className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); run(() => saveTrainingSettingsAction({ ...v, gstPct: typedNumber(v.gstPct, 2), minAttendancePct: typedNumber(v.minAttendancePct), lateDays: typedNumber(v.lateDays) }), "Settings saved"); }}>
      <Section title="Feedback" hint="Each question is answered from 1 to 5. Feedback already recorded keeps its own questions.">
        <Field label="Questions for the participants, one on each line" required>{(p) => <textarea {...p} rows={5} value={v.questions} onChange={(e) => set({ questions: e.target.value })} className={area} />}</Field>
      <div className="mt-4"><Field label="Questions for the trainer, one on each line" required>{(p) => <textarea {...p} rows={5} value={v.trainerQuestions} onChange={(e) => set({ trainerQuestions: e.target.value })} className={area} />}</Field></div>
      </Section>
      <Section title="Late entries" hint="After these days, only the AGM or the MD can open a finished programme for entries again.">
        {line("lateDays", "Days after the last day", "0 closes the programme the day after it ends.")}
      </Section>
      <Section title="GST invoice of a paid programme" hint="Used on new draft invoices. A programme marked Receipt only has no invoice.">
        <div className="grid gap-4 sm:grid-cols-2">
          {line("sacCode", "SAC code")}
          {line("gstPct", "GST rate (%)")}
        </div>
      </Section>
      <Section title="Certificate">
        <div className="flex flex-col gap-4">
          {line("minAttendancePct", "Smallest attendance (% of the days)", "0 means one day is enough.")}
          {line("certificateTitle", "Title")}
          <Field label="Words" required helper="{name}, {programme} and {dates} are filled in.">{(p) => <textarea {...p} rows={3} maxLength={600} value={v.certificateText} onChange={(e) => set({ certificateText: e.target.value })} className={area} />}</Field>
          <div className="grid gap-4 sm:grid-cols-2">
            {line("signatoryName", "Signed by", undefined, true)}
            {line("signatoryTitle", "Their title", undefined, true)}
          </div>
        </div>
      </Section>
      <div className="flex justify-end"><Button type="submit" disabled={pending}>{pending ? "Saving…" : "Save the settings"}</Button></div>
      <Section title="What was changed here"><HistoryList rows={history} /></Section>
    </form>
  );
}
