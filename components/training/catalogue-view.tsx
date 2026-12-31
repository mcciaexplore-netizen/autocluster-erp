"use client";

import { Plus, Upload } from "lucide-react";
import { useState } from "react";
import { PageHeader } from "@/components/common/page-header";
import { Field } from "@/components/forms/field";
import { HistoryList } from "@/components/documents/ui";
import { Section } from "@/components/maintenance/ui";
import { fieldCls, FormDialog, Tag, useAct } from "@/components/projects/ui";
import { Button } from "@/components/ui/button";
import { saveCatalogueItemAction } from "@/lib/actions/training";
import type { CatalogueView } from "@/lib/training-data";
import { KIND_LABEL, kindLabel, PAY_LABEL, type PayMethod, type ProgrammeKind, TRN_LIMIT } from "@/lib/training/rules";
import { ImportDialog } from "./import-dialog";
import { money } from "./ui";

type Row = CatalogueView["rows"][number];

export function Catalogue({ data }: { data: CatalogueView }) {
  const [open, setOpen] = useState<"import" | "new" | Row | null>(null);
  const [find, setFind] = useState("");
  const rows = data.rows.filter((r) => `${r.title} ${r.description}`.toLowerCase().includes(find.trim().toLowerCase()));
  return (
    <div>
      <PageHeader
        title="Programme list"
        description="The programmes on offer. A new programme can be started from one of them."
        actions={
          data.manage ? (
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" onClick={() => setOpen("import")}><Upload aria-hidden /> Import from Excel</Button>
              <Button type="button" onClick={() => setOpen("new")}><Plus aria-hidden /> Add</Button>
            </div>
          ) : null
        }
      />
      <input type="search" aria-label="Find in the list" placeholder="Find by title" value={find} onChange={(e) => setFind(e.target.value)} className={`${fieldCls} mb-4 sm:max-w-md`} autoComplete="off" />
      {rows.length ? (
        <ul className="mb-6 flex flex-col divide-y rounded-2xl border bg-card">
          {rows.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 p-4">
              <div className="min-w-0">
                <p className="font-semibold wrap-anywhere">{r.title} {r.isActive ? null : <Tag tone="closed">Not offered now</Tag>}</p>
                <p className="text-sm text-muted-foreground wrap-anywhere">{kindLabel(r.kind)} · {Number(r.fee) > 0 ? `${money(r.fee)} ${r.payMethod === "LUMP" ? "in all" : "a person"}` : "Free"}{r.description ? ` · ${r.description}` : ""}</p>
              </div>
              {data.manage ? <Button type="button" size="sm" variant="outline" onClick={() => setOpen(r)}>Change</Button> : null}
            </li>
          ))}
        </ul>
      ) : <p className="mb-6 rounded-2xl border bg-card p-6 text-muted-foreground">{data.rows.length ? "Nothing matches." : "The list is empty."}</p>}
      {data.history.length ? <Section title="History"><HistoryList rows={data.history} /></Section> : null}
      {open === "import" ? <ImportDialog programmeId={null} onClose={() => setOpen(null)} /> : open ? <ItemDialog row={open === "new" ? null : open} onClose={() => setOpen(null)} /> : null}
    </div>
  );
}

function ItemDialog({ row, onClose }: { row: Row | null; onClose: () => void }) {
  const { pending, run } = useAct();
  const [v, setV] = useState({ title: row?.title ?? "", kind: row?.kind ?? ("TRAINING" as ProgrammeKind), fee: row && Number(row.fee) ? String(Number(row.fee)) : "", payMethod: row?.payMethod ?? ("PERSON" as PayMethod), description: row?.description ?? "", isActive: row?.isActive ?? true });
  const set = (p: Partial<typeof v>) => setV((x) => ({ ...x, ...p }));
  return (
    <FormDialog open onOpenChange={(o) => !o && onClose()} title={row ? "Change the list" : "Add to the list"} pending={pending} onSubmit={() => run(() => saveCatalogueItemAction(row?.id ?? null, v), "Saved", onClose)}>
      <Field label="Title" required>{(p) => <input {...p} value={v.title} onChange={(e) => set({ title: e.target.value })} maxLength={TRN_LIMIT.title} className={fieldCls} autoComplete="off" />}</Field>
      <Field label="Kind" required>{(p) => <select {...p} value={v.kind} onChange={(e) => set({ kind: e.target.value as ProgrammeKind })} className={fieldCls}>{(Object.keys(KIND_LABEL) as ProgrammeKind[]).map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}</select>}</Field>
      <Field label="How the fee is paid" required>{(p) => <select {...p} value={v.payMethod} onChange={(e) => set({ payMethod: e.target.value as PayMethod })} className={fieldCls}>{(Object.keys(PAY_LABEL) as PayMethod[]).map((k) => <option key={k} value={k}>{PAY_LABEL[k]}</option>)}</select>}</Field>
      <Field label="Usual fee (₹)" optional>{(p) => <input {...p} inputMode="decimal" value={v.fee} onChange={(e) => set({ fee: e.target.value })} className={fieldCls} autoComplete="off" />}</Field>
      <Field label="Description" optional>{(p) => <textarea {...p} rows={3} value={v.description} onChange={(e) => set({ description: e.target.value })} maxLength={TRN_LIMIT.text} className="w-full rounded-xl border border-input bg-card px-3 py-2 text-base" />}</Field>
      <label className="flex min-h-11 items-center gap-3 text-base"><input type="checkbox" className="size-5 shrink-0" checked={v.isActive} onChange={(e) => set({ isActive: e.target.checked })} /> Offered now</label>
    </FormDialog>
  );
}
