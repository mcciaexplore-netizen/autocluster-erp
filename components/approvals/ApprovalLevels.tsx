"use client";

import { useState } from "react";
import { api, useAction } from "@/components/approvals/api";
import { useToast } from "@/components/approvals/host/Toast";
import { formatINR, parseINR } from "@/lib/approvals/format";
import type { FormLevels, LevelForm, Person } from "@/lib/approvals/levels";

const TITLE: Record<LevelForm, string> = { hr: "HR requests", spending: "Spending (both expense forms)", budget: "Budget approvals" };
const INTRO: Record<LevelForm, string> = {
  hr: "Each HR request goes through these levels in order.",
  spending: "Each expense goes through these levels in order. Give a level a starting amount to use it only from that amount up: below it, the request stops at the earlier levels.",
  budget: "A budget first goes to the approver its requester picks. Levels added here come after that person, for example a final approver from an amount up.",
};
const WHO: Record<LevelForm, string> = {
  hr: "People with the HR approver or Final approver permission",
  spending: "People with the Spending approver or Final approver permission",
  budget: "People with the Spending approver or Final approver permission",
};

type Row = { label: string; from: string; below: string; approverUserIds: string[] };
const toRows = (f: FormLevels): Row[] =>
  f.levels.map((l) => ({ label: l.label, from: l.minAmountPaise ? formatINR(l.minAmountPaise) : "", below: l.maxAmountPaise == null ? "" : formatINR(l.maxAmountPaise), approverUserIds: l.approverUserIds }));

function FormEditor({ data, people }: { data: FormLevels; people: Person[] }) {
  const { run, pending } = useAction();
  const toast = useToast();
  const [rows, setRows] = useState<Row[]>(toRows(data));
  const name = (id: string) => people.find((p) => p.id === id)?.name ?? "Someone without the permission any more";
  const set = (i: number, patch: Partial<Row>) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const move = (i: number, by: number) => setRows((rs) => { const n = [...rs]; const [x] = n.splice(i, 1); n.splice(i + by, 0, x); return n; });

  const save = () => {
    const levels: { label: string; minAmountPaise: number; maxAmountPaise: number | null; approverUserIds: string[] }[] = [];
    for (const [i, r] of rows.entries()) {
      const min = r.from.trim() ? parseINR(r.from) : 0;
      const max = r.below.trim() ? parseINR(r.below) : null;
      if (min === null || (r.below.trim() && max === null)) return toast.error(`Level ${i + 1}: enter amounts like 10,000.00`);
      levels.push({ label: r.label, minAmountPaise: min, maxAmountPaise: max, approverUserIds: r.approverUserIds });
    }
    run(() => api("PUT", "/api/approvals/levels", { form: data.form, levels }), "Approval levels saved");
  };
  const reset = () => run(() => api("PUT", "/api/approvals/levels", { form: data.form, levels: null }), "Default levels put back", () => location.reload());

  return (
    <section className="space-y-4 rounded-xl border border-line bg-white p-5">
      <div>
        <h2 className="text-base font-semibold">{TITLE[data.form]}</h2>
        <p className="text-sm text-muted">{INTRO[data.form]}</p>
        <p className="mt-1 text-xs text-subtle">
          {data.saved ? "Saved levels." : data.form === "budget" ? "No levels yet: a budget goes only to the approver its requester picks." : "Default levels, from the permissions in Settings > Roles. Save to fix them."}
        </p>
      </div>
      {rows.map((r, i) => (
        <div key={i} className="space-y-3 rounded-lg border border-line p-4">
          <div className="flex flex-wrap items-end gap-3">
            <label className="text-sm">
              <span className="block font-medium">Level {data.form === "budget" ? i + 2 : i + 1}</span>
              <input className="input w-56" value={r.label} onChange={(e) => set(i, { label: e.target.value })} aria-label={`Name of level ${i + 1}`} />
            </label>
            <label className="text-sm">
              <span className="block font-medium">From amount (₹)</span>
              <input className="input w-36" inputMode="decimal" placeholder="Any amount" value={r.from} onChange={(e) => set(i, { from: e.target.value })} />
            </label>
            <label className="text-sm">
              <span className="block font-medium">Below amount (₹)</span>
              <input className="input w-36" inputMode="decimal" placeholder="No limit" value={r.below} onChange={(e) => set(i, { below: e.target.value })} />
            </label>
            <div className="ml-auto flex gap-1">
              <button type="button" className="btn btn-ghost btn-sm" disabled={i === 0} onClick={() => move(i, -1)} aria-label={`Move level ${i + 1} up`}>Up</button>
              <button type="button" className="btn btn-ghost btn-sm" disabled={i === rows.length - 1} onClick={() => move(i, 1)} aria-label={`Move level ${i + 1} down`}>Down</button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))}>Remove</button>
            </div>
          </div>
          <div className="text-sm">
            <span className="block font-medium">Who approves</span>
            <span className="block text-xs text-subtle">The first person listed who did not raise the request decides. Add more people as stand-ins.</span>
            <ol className="mt-2 space-y-1">
              {r.approverUserIds.map((id, k) => (
                <li key={id} className="flex items-center gap-2">
                  <span>{k + 1}. {name(id)}</span>
                  <button type="button" className="text-xs text-subtle underline" onClick={() => set(i, { approverUserIds: r.approverUserIds.filter((x) => x !== id) })}>remove</button>
                </li>
              ))}
            </ol>
            <select
              className="input mt-2 w-72" value="" aria-label={`Add an approver to level ${i + 1}`}
              onChange={(e) => e.target.value && set(i, { approverUserIds: [...r.approverUserIds, e.target.value] })}
            >
              <option value="">Add a person…</option>
              {people.filter((p) => !r.approverUserIds.includes(p.id)).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
            {people.length === 0 && <p className="mt-1 text-xs text-subtle">Nobody can be chosen yet. {WHO[data.form]} appear here: give the permission in Settings &gt; Roles.</p>}
          </div>
        </div>
      ))}
      <p className="text-xs text-subtle">{WHO[data.form]} can be chosen.</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn btn-ghost btn-sm" disabled={rows.length >= 6} onClick={() => setRows((rs) => [...rs, { label: rs.length ? "Final approver" : "Approver", from: "", below: "", approverUserIds: [] }])}>Add a level</button>
        <button type="button" className="btn btn-primary btn-sm" disabled={pending || rows.length === 0} onClick={save}>Save levels</button>
        {data.saved && <button type="button" className="btn btn-ghost btn-sm" disabled={pending} onClick={reset}>Put back the defaults</button>}
      </div>
    </section>
  );
}

/** Settings > Approvals > Approval levels: who approves each kind of request, level by level, with amount limits. */
export function ApprovalLevels({ forms, people }: { forms: FormLevels[]; people: Record<LevelForm, Person[]> }) {
  return (
    <div className="max-w-4xl space-y-6">
      {forms.map((f) => <FormEditor key={`${f.form}-${f.saved}-${f.levels.length}`} data={f} people={people[f.form]} />)}
    </div>
  );
}
