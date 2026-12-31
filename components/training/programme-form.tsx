"use client";

import { useState } from "react";
import { Field } from "@/components/forms/field";
import { FormDialog, fieldCls, useAct } from "@/components/projects/ui";
import { programmeForSessionAction } from "@/lib/actions/incubation-more";
import { createProgrammeAction, updateProgrammeAction } from "@/lib/actions/training";
import type { ProgrammeListView } from "@/lib/training-data";
import { typedNumber } from "@/lib/quotes/strict-number";
import { KIND_LABEL, PAY_LABEL, type PayMethod, type ProgrammeKind, TRN_LIMIT } from "@/lib/training/rules";

export interface ProgrammeFormValue { kind: ProgrammeKind; title: string; description: string; startsOn: string; endsOn: string; timing: string; venue: string; seats: string; payMethod: PayMethod; fee: string; receiptOnly: boolean; gstApplies: boolean; facultyIds: string[] }

/** Makes a programme, or changes one. `approved`: the title, the fee and the billing are as they were approved, and a reason is asked. */
export function ProgrammeForm({ id, value, approved, faculty, offered = [], askId, onClose, onCreated }: { offered?: ProgrammeListView["offered"]; /** The session Incubation asked for: the kind stays. */ askId?: string; id: string | null; value: ProgrammeFormValue; approved?: boolean; faculty: { id: string; name: string; organisation: string; isActive: boolean }[]; onClose: () => void; onCreated?: (id: string) => void }) {
  const { pending, run } = useAct();
  const [v, setV] = useState(value);
  const [reason, setReason] = useState("");
  const set = (p: Partial<ProgrammeFormValue>) => setV((x) => ({ ...x, ...p }));
  const submit = () => {
    const data = { ...v, seats: typedNumber(v.seats) };
    if (id) run(() => updateProgrammeAction(id, data, reason), "Saved", onClose);
    else run(() => (askId ? programmeForSessionAction(askId, data) : createProgrammeAction(data)), "Programme made", (r) => { onClose(); onCreated?.(r.id); });
  };
  const list = faculty.filter((f) => f.isActive || v.facultyIds.includes(f.id));
  const start = (id: string) => {
    const c = offered.find((x) => String(x.id) === id);
    if (c) set({ title: c.title, kind: c.kind, fee: Number(c.fee) ? String(Number(c.fee)) : "", payMethod: c.payMethod, description: c.description });
  };
  return (
    <FormDialog open wide onOpenChange={(o) => !o && onClose()} title={id ? "Change the programme" : "New programme"} description={approved ? "The kind, the title, the fee and the billing were approved, so they stay as they are." : undefined} submitLabel={id ? "Save" : "Make the programme"} pending={pending} onSubmit={submit}>
      {!id && offered.length ? (
        <Field label="From the programme list" optional helper="Fills the title, kind, fee and description. You can change them.">
          {(p) => <select {...p} defaultValue="" onChange={(e) => start(e.target.value)} className={fieldCls}><option value="">Not from the list</option>{offered.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}</select>}
        </Field>
      ) : null}
      <Field label="Kind" required helper={v.kind === "VISIT" ? "Approved by Admin and then the AGM. Every head of department is told." : "Approved by Accounts and then the HR and Admin head."}>
        {(p) => (
          <select {...p} value={v.kind} disabled={approved || !!askId} onChange={(e) => set({ kind: e.target.value as ProgrammeKind })} className={fieldCls}>
            {(Object.keys(KIND_LABEL) as ProgrammeKind[]).map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
          </select>
        )}
      </Field>
      <Field label="Title" required>
        {(p) => <input {...p} value={v.title} disabled={approved} onChange={(e) => set({ title: e.target.value })} maxLength={TRN_LIMIT.title} className={fieldCls} autoComplete="off" />}
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="First day" required>
          {(p) => <input {...p} type="date" value={v.startsOn} onChange={(e) => set({ startsOn: e.target.value, endsOn: v.endsOn && v.endsOn >= e.target.value ? v.endsOn : e.target.value })} className={fieldCls} />}
        </Field>
        <Field label="Last day" required>
          {(p) => <input {...p} type="date" value={v.endsOn} min={v.startsOn} onChange={(e) => set({ endsOn: e.target.value })} className={fieldCls} />}
        </Field>
        <Field label="Timing" optional helper="For example 10 a.m. to 5 p.m.">
          {(p) => <input {...p} value={v.timing} onChange={(e) => set({ timing: e.target.value })} maxLength={TRN_LIMIT.timing} className={fieldCls} autoComplete="off" />}
        </Field>
        <Field label="Venue" required>
          {(p) => <input {...p} value={v.venue} onChange={(e) => set({ venue: e.target.value })} maxLength={TRN_LIMIT.venue} className={fieldCls} autoComplete="off" />}
        </Field>
        <Field label="Seats" required>
          {(p) => <input {...p} inputMode="numeric" value={v.seats} onChange={(e) => set({ seats: e.target.value })} className={fieldCls} autoComplete="off" />}
        </Field>
        <Field label="How the fee is paid" required>
          {(p) => (
            <select {...p} value={v.payMethod} disabled={approved} onChange={(e) => set({ payMethod: e.target.value as PayMethod })} className={fieldCls}>
              {(Object.keys(PAY_LABEL) as PayMethod[]).map((k) => <option key={k} value={k}>{PAY_LABEL[k]}</option>)}
            </select>
          )}
        </Field>
        <Field label={v.payMethod === "LUMP" ? "Fee for the whole programme (₹)" : "Fee for one person (₹)"} helper={v.receiptOnly || !v.gstApplies ? "The whole amount. Leave empty when it is free." : "Before GST. Leave empty when it is free."}>
          {(p) => <input {...p} inputMode="decimal" value={v.fee} disabled={approved} onChange={(e) => set({ fee: e.target.value })} className={fieldCls} autoComplete="off" />}
        </Field>
      </div>
      <label className="flex min-h-11 items-start gap-3 rounded-xl border p-3 text-base">
        <input type="checkbox" className="mt-1 size-5 shrink-0" checked={v.receiptOnly} disabled={approved} onChange={(e) => set({ receiptOnly: e.target.checked })} />
        <span>
          Receipt only
          <span className="block text-sm text-muted-foreground">No GST invoice is made. The money is recorded here and a receipt is printed.</span>
        </span>
      </label>
      {v.receiptOnly ? null : (
        <label className="flex min-h-11 items-start gap-3 rounded-xl border p-3 text-base">
          <input type="checkbox" className="mt-1 size-5 shrink-0" checked={v.gstApplies} disabled={approved} onChange={(e) => set({ gstApplies: e.target.checked })} />
          <span>
            GST applies
            <span className="block text-sm text-muted-foreground">Untick it only for a programme without GST. The invoice is then made at 0%.</span>
          </span>
        </label>
      )}
      <fieldset>
        <legend className="mb-1.5 text-base font-medium">Faculty</legend>
        {list.length ? (
          <div className="grid gap-2 sm:grid-cols-2">
            {list.map((f) => (
              <label key={f.id} className="flex min-h-11 items-center gap-3 rounded-xl border px-3 py-2 text-base">
                <input type="checkbox" className="size-5 shrink-0" checked={v.facultyIds.includes(f.id)} onChange={(e) => set({ facultyIds: e.target.checked ? [...v.facultyIds, f.id] : v.facultyIds.filter((x) => x !== f.id) })} />
                <span className="min-w-0 wrap-anywhere">{f.name}{f.organisation ? `, ${f.organisation}` : ""}</span>
              </label>
            ))}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">No faculty yet. The head of Skill Development registers them under Faculty and committee.</p>
        )}
      </fieldset>
      <Field label="Description" optional>
        {(p) => <textarea {...p} value={v.description} onChange={(e) => set({ description: e.target.value })} maxLength={TRN_LIMIT.text} rows={3} className="w-full rounded-xl border border-input bg-card px-3 py-2 text-base" />}
      </Field>
      {approved ? (
        <Field label="Why is it changing?" required>
          {(p) => <input {...p} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} className={fieldCls} autoComplete="off" />}
        </Field>
      ) : null}
    </FormDialog>
  );
}
