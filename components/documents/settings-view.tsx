"use client";

import { useState } from "react";
import { FileDropzone } from "@/components/common/file-dropzone";
import { Field } from "@/components/forms/field";
import { Notice, Section } from "@/components/maintenance/ui";
import { fieldCls, Tag, useAct } from "@/components/projects/ui";
import { Button } from "@/components/ui/button";
import { saveDocumentSettingsAction, saveDocumentTypeAction } from "@/lib/actions/documents";
import type { DocSettingsView } from "@/lib/documents-data";
import { DOC_LIMIT } from "@/lib/documents/rules";
import { typedNumber } from "@/lib/quotes/strict-number";
import { HistoryList } from "./ui";

/** Settings > Documents. */
export function DocumentSettings({ data }: { data: DocSettingsView }) {
  const { pending, run } = useAct();
  const [v, setV] = useState({ qualityManagerId: data.qualityManagerId, stampText: data.stampText, nablReminderDays: data.nablReminderDays, reviewLeadDays: String(data.reviewLeadDays), notCoveredText: data.notCoveredText, nablMarkFileId: data.nablMarkFileId });
  const [error, setError] = useState<string | null>(null);
  const set = (x: Partial<typeof v>) => setV({ ...v, ...x });
  const save = () => {
    const days = typedNumber(v.reviewLeadDays);
    if (!Number.isInteger(days)) return setError("Please write the days before the review date as a whole number.");
    setError(null);
    run(() => saveDocumentSettingsAction({ ...v, qualityManagerId: v.qualityManagerId || null, reviewLeadDays: days }), "Settings saved");
  };
  return (
    <div className="flex flex-col gap-4">
      <form
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <Section title="Quality Manager" hint="Approves every document, and looks after the NABL scope, the audits and the usage page.">
          <Field label="Quality Manager" helper={data.adminsActing ? "Nobody is named, so the Admins do this work." : "Admin still manages the documents, and approves only what the Quality Manager wrote."}>
            {(p) => (
              <select {...p} value={v.qualityManagerId} onChange={(e) => set({ qualityManagerId: e.target.value })} className={fieldCls}>
                <option value="">Nobody yet (Admin)</option>
                {data.people.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ))}
              </select>
            )}
          </Field>
          {data.adminsActing && data.admins < 2 ? (
            <div className="mt-3">
              <Notice tone="warn">Only one person can approve now. Nobody approves what they wrote themselves, so name a Quality Manager or a second Admin.</Notice>
            </div>
          ) : null}
        </Section>
        <Section title="Copies of a document">
          <Field label="Words at the foot of every page" required>
            {(p) => <input {...p} value={v.stampText} onChange={(e) => set({ stampText: e.target.value })} maxLength={DOC_LIMIT.stamp} className={fieldCls} autoComplete="off" />}
          </Field>
        </Section>
        <Section title="Reminders" hint="Sent to the bell of the Quality Manager and the HOD, from 9 a.m. India time.">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Days before a NABL certificate ends" required helper="Whole numbers with commas, for example 90, 60, 30.">
              {(p) => <input {...p} value={v.nablReminderDays} onChange={(e) => set({ nablReminderDays: e.target.value })} className={fieldCls} autoComplete="off" />}
            </Field>
            <Field label="Days before a document's review date" required helper="0 reminds on the day itself.">
              {(p) => <input {...p} inputMode="numeric" value={v.reviewLeadDays} onChange={(e) => set({ reviewLeadDays: e.target.value })} className={fieldCls} autoComplete="off" />}
            </Field>
          </div>
        </Section>
        <Section title="Test reports" hint="Used once a lab has tests on its NABL scope.">
          <Field label="Sentence for a test that is not covered" required helper="The names of the tests are printed after it.">
            {(p) => <input {...p} value={v.notCoveredText} onChange={(e) => set({ notCoveredText: e.target.value })} maxLength={DOC_LIMIT.text} className={fieldCls} autoComplete="off" />}
          </Field>
          <div className="mt-4">
            <p className="mb-1.5 text-base font-medium">NABL mark</p>
            {v.nablMarkFileId ? (
              <div className="flex flex-wrap items-center gap-3">
                <a className="text-primary underline" href={`/api/files/${v.nablMarkFileId}`} target="_blank" rel="noreferrer">
                  Mark uploaded
                </a>
                <Button type="button" size="sm" variant="ghost" onClick={() => set({ nablMarkFileId: null })}>
                  Remove
                </Button>
              </div>
            ) : (
              <FileDropzone id="nabl-mark" env={data.uploadEnv} multiple={false} hint="PNG or JPG" onUploaded={(f) => f[0] && set({ nablMarkFileId: f[0].id })} />
            )}
            <p className="mt-1 text-sm text-muted-foreground">Printed at the top right of a report whose tests are all covered, with the certificate number.</p>
          </div>
        </Section>
        {error ? (
          <p role="alert" className="text-sm font-medium text-destructive">
            {error}
          </p>
        ) : null}
        <div className="flex justify-end">
          <Button type="submit" disabled={pending}>
            {pending ? "Saving…" : "Save the settings"}
          </Button>
        </div>
      </form>
      <Section title="Types of document" hint="A type that is switched off stays on its documents, and is not offered for new ones.">
        <ul className="flex flex-col gap-2">
          {data.types.map((t) => (
            <TypeRow key={`${t.id}-${t.name}-${t.isActive}`} t={t} />
          ))}
          <TypeRow key={`new-${data.types.length}`} t={null} />
        </ul>
      </Section>
      <Section title="What was changed here">
        <HistoryList rows={data.history} />
      </Section>
    </div>
  );
}

function TypeRow({ t }: { t: DocSettingsView["types"][number] | null }) {
  const { pending, run } = useAct();
  const [name, setName] = useState(t?.name ?? "");
  const save = (isActive: boolean) => run(() => saveDocumentTypeAction({ id: t?.id ?? null, name, isActive }), t ? "Type saved" : "Type added");
  return (
    <li className="flex flex-wrap items-center gap-2 rounded-xl border p-2">
      <input aria-label={t ? `Name of the type ${t.name}` : "New type"} placeholder={t ? undefined : "Add a type"} value={name} onChange={(e) => setName(e.target.value)} maxLength={80} className={`${fieldCls} flex-1 basis-48`} />
      {t && !t.isActive ? <Tag tone="cancelled">Off</Tag> : null}
      {t ? <span className="text-sm text-muted-foreground">{t.used} in use</span> : null}
      {!t || name.trim() !== t.name ? (
        <Button type="button" size="sm" disabled={pending || !name.trim()} onClick={() => save(t?.isActive ?? true)}>
          {t ? "Save" : "Add"}
        </Button>
      ) : (
        <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => save(!t.isActive)}>
          {t.isActive ? "Switch off" : "Switch on"}
        </Button>
      )}
    </li>
  );
}
