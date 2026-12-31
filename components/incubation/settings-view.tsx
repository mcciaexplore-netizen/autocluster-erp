"use client";

import { useState } from "react";
import { HistoryList } from "@/components/documents/ui";
import { Section } from "@/components/maintenance/ui";
import { fieldCls, FormDialog, Tag, useAct } from "@/components/projects/ui";
import { Button } from "@/components/ui/button";
import { saveIncubationSettingsAction, saveServiceCategoryAction } from "@/lib/actions/incubation";
import { saveDiscountAction } from "@/lib/actions/incubation-more";
import type { IncubationSettingsView } from "@/lib/incubation-data";
import { Box, Pick } from "./ui";

type Category = IncubationSettingsView["categories"][number];

/** Settings > Incubation. */
export function IncubationSettings({ data }: { data: IncubationSettingsView }) {
  const { pending, run } = useAct();
  const { categories, depts, history, discounts, ...start } = data;
  const [v, setV] = useState(start);
  const set = (p: Partial<typeof v>) => setV((x) => ({ ...x, ...p }));
  const [line, setLine] = useState<Category | "new" | null>(null);
  const options = depts.map((d) => ({ value: d.code, label: d.name }));
  return (
    <div className="flex flex-col gap-4">
      <form noValidate className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); run(() => saveIncubationSettingsAction(v), "Settings saved"); }}>
        <Section title="Rent bills" hint="The state, the GST rates, the HSN/SAC codes and the days to pay are the ones in Settings > Admin > Rent bills.">
          <div className="grid gap-4 sm:grid-cols-2">
            <Box v={v} set={set} k="entityName" label="Who bills the incubatees" max={120} optional={v.billedHere} helper="Empty: the institute itself." />
            <Pick v={v} set={set} k="billDeptCode" label="Department the bills are made under" empty="Choose" options={options} helper="Its number series numbers the bills." />
          </div>
          <label className="mt-4 flex items-start gap-3 text-base">
            <input type="checkbox" className="mt-1 size-5 shrink-0" checked={v.billedHere} onChange={(e) => set({ billedHere: e.target.checked })} />
            <span>Make their rent bills in this ERP. Untick it when another body bills them, as an invoice carries the institute&apos;s GST number and bank account.</span>
          </label>
        </Section>
        <Section title="Seats, stay and registration fee" hint="Accounts confirm the GST rate and the code. Until then no invoice is made for the fee.">
          <div className="grid gap-4 sm:grid-cols-2">
            <Box v={v} set={set} k="seatsTotal" label="Seats of the centre" max={5} optional helper="Empty: seats are not counted." />
            <Box v={v} set={set} k="stayMonths" label="Usual stay, in months" max={3} />
            <Box v={v} set={set} k="fee" label="Registration fee, in rupees" max={20} optional helper="Before GST." />
            <Box v={v} set={set} k="feeGstPct" label="GST on the fee (%)" max={6} optional />
            <Box v={v} set={set} k="feeHsnSac" label="HSN/SAC code of the fee" max={8} optional />
          </div>
        </Section>
        <Section title="The jury marks each of these from 1 to 5"><Box v={v} set={set} k="juryCriteria" label="One on each line" max={1500} rows={5} /></Section>
        <Section title="Questions for the incubatees' feedback"><Box v={v} set={set} k="feedbackQuestions" label="One on each line" max={1500} rows={5} /></Section>
        <Section title="Stages of a start-up"><Box v={v} set={set} k="stages" label="One on each line" max={1500} rows={5} /></Section>
        <div className="flex justify-end"><Button type="submit" disabled={pending}>{pending ? "Saving…" : "Save the settings"}</Button></div>
      </form>
      <Section title="Service list" hint="What an incubatee may ask for. A request goes to the head of the department named here." actions={<Button type="button" onClick={() => setLine("new")}>Add a service</Button>}>
        <ul className="flex flex-col divide-y rounded-xl border">
          {categories.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 p-3">
              <p className="min-w-0 wrap-anywhere"><span className="font-semibold">{c.name}</span>: {depts.find((d) => d.code === c.deptCode)?.name ?? c.deptCode} {c.isActive ? null : <Tag tone="cancelled">Off</Tag>}</p>
              <Button type="button" size="sm" variant="ghost" onClick={() => setLine(c)}>Change</Button>
            </li>
          ))}
        </ul>
      </Section>
      <Section title="Discounts for incubatees" hint="In per cent of the usual rate, for each facility. Empty: no discount.">
        <ul className="flex flex-col divide-y rounded-xl border">{discounts.map((d) => <Discount key={`${d.id}:${d.pct}`} d={d} />)}</ul>
      </Section>
      <Section title="What was changed here"><HistoryList rows={history} /></Section>
      {line ? <CategoryDialog c={line === "new" ? null : line} options={options} onClose={() => setLine(null)} /> : null}
    </div>
  );
}

function CategoryDialog({ c, options, onClose }: { c: Category | null; options: { value: string; label: string }[]; onClose: () => void }) {
  const { pending, run } = useAct();
  const [v, setV] = useState({ name: c?.name ?? "", deptCode: c?.deptCode ?? "", isActive: c?.isActive ?? true });
  const set = (p: Partial<typeof v>) => setV((x) => ({ ...x, ...p }));
  return (
    <FormDialog open onOpenChange={(o) => !o && onClose()} title={c ? "Change the service" : "Add a service"} pending={pending} onSubmit={() => run(() => saveServiceCategoryAction(c?.id ?? null, v), "Saved", onClose)}>
      <Box v={v} set={set} k="name" label="Name" max={80} />
      <Pick v={v} set={set} k="deptCode" label="Goes to" empty="Choose the department" options={options} />
      <label className="flex items-center gap-3 text-base"><input type="checkbox" className="size-5" checked={v.isActive} onChange={(e) => set({ isActive: e.target.checked })} /> Offered on new requests</label>
    </FormDialog>
  );
}

function Discount({ d }: { d: IncubationSettingsView["discounts"][number] }) {
  const { pending, run } = useAct();
  const [pct, setPct] = useState(d.pct);
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 p-3">
      <span className="min-w-0 flex-1 basis-48 wrap-anywhere">{d.name} <span className="text-sm text-muted-foreground">({d.dept})</span></span>
      <span className="flex items-center gap-2">
        <input aria-label={`Discount on ${d.name}, in per cent`} inputMode="decimal" value={pct} onChange={(e) => setPct(e.target.value)} maxLength={6} className={`${fieldCls} w-24`} autoComplete="off" /> %
        <Button type="button" size="sm" variant="outline" disabled={pending || pct.trim() === d.pct} onClick={() => run(() => saveDiscountAction(d.id, pct), "Saved")}>Save</Button>
      </span>
    </li>
  );
}
