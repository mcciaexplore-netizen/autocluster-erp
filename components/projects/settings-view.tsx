"use client";

import { ArrowLeft, ArrowRight, CheckCircle2, Columns3, Hash, Info, Plus, Trash2, Truck, Wrench } from "lucide-react";
import { useState } from "react";
import { useConfirm } from "@/components/common/confirm";
import { Labelled, Panel, selectCls } from "@/components/quotations/ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  addProjectColumnAction,
  addStandardStepsAction,
  deleteProjectColumnAction,
  moveProjectColumnAction,
  renameProjectColumnAction,
  saveFacilityMachineAction,
  saveProjectNumbersAction,
  saveVendorAction,
  setStageColumnAction,
} from "@/lib/actions/project-settings";
import { COUNTER_RESET_LABEL, COUNTER_RESETS, COUNTER_SCOPE_LABEL, COUNTER_SCOPES } from "@/lib/quotes/number";
import { SERIES_LABEL, type Series } from "@/lib/projects/numbers";
import type { ProjectSettingsData } from "@/lib/projects-data";
import { Tag, useAct } from "./ui";

const NOTE = "flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950";

/** Settings > Projects: board columns, which column each step sits in, number patterns, machine fields and the vendor list. */
export function ProjectSettingsView({ data }: { data: ProjectSettingsData }) {
  return (
    <div className="flex flex-col gap-5">
      <Columns data={data} />
      <Numbers data={data} />
      <Machines data={data} />
      <VendorList data={data} />
    </div>
  );
}

function Columns({ data }: { data: ProjectSettingsData }) {
  const { pending, run } = useAct();
  const [dialog, confirm] = useConfirm();
  const [name, setName] = useState("");
  const [names, setNames] = useState<Record<string, string>>({});
  const remove = async (key: string, columnName: string) => {
    const ok = await confirm({
      title: `Delete the column “${columnName}”?`,
      description: "A column that still holds steps cannot be deleted: you will be told which steps to move first. Nothing else is lost.",
      confirmLabel: "Delete column",
      destructive: true,
    });
    if (ok) run(() => deleteProjectColumnAction(key), "Deleted.");
  };
  return (
    <Panel title="Board columns and steps" icon={Columns3}>
      <p className="mb-3 text-sm text-muted-foreground">
        The columns of the Project board, from left to right. Each project step (from Settings &gt; CRM) sits in one column. A step with &quot;No column&quot; is not a step on the board. Who owns a step is set in Settings &gt; CRM.
      </p>
      {data.missingWorkStep ? (
        <div className={NOTE}>
          <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
          <div className="flex flex-wrap items-center gap-3">
            <span>Outsourced jobs need a &quot;Work at the vendor&quot; step. It is not in the list yet.</span>
            <Button type="button" size="sm" disabled={pending} onClick={() => run(() => addStandardStepsAction(), "The step was added.")}>
              Add the step
            </Button>
          </div>
        </div>
      ) : null}
      <ol className="mt-3 flex flex-col gap-2">
        {data.columns.map((c, i) => (
          <li key={c.key} className="flex flex-wrap items-center gap-2 rounded-xl border p-2">
            <Input aria-label={`Name of column ${i + 1}`} value={names[c.key] ?? c.name} maxLength={40} onChange={(e) => setNames({ ...names, [c.key]: e.target.value })} className="h-10 max-w-64" />
            <Button type="button" variant="outline" size="sm" disabled={pending || (names[c.key] ?? c.name) === c.name} onClick={() => run(() => renameProjectColumnAction(c.key, names[c.key] ?? c.name), "Renamed.")}>
              Rename
            </Button>
            <Button type="button" variant="ghost" size="icon" className="size-10" aria-label={`Move ${c.name} left`} disabled={pending || i === 0} onClick={() => run(() => moveProjectColumnAction(c.key, "left"), "Moved.")}>
              <ArrowLeft className="size-4" aria-hidden />
            </Button>
            <Button type="button" variant="ghost" size="icon" className="size-10" aria-label={`Move ${c.name} right`} disabled={pending || i === data.columns.length - 1} onClick={() => run(() => moveProjectColumnAction(c.key, "right"), "Moved.")}>
              <ArrowRight className="size-4" aria-hidden />
            </Button>
            <span className="text-sm text-muted-foreground">
              {c.steps} {c.steps === 1 ? "step" : "steps"}
            </span>
            <Button type="button" variant="ghost" size="sm" className="ml-auto" disabled={pending} onClick={() => remove(c.key, c.name)}>
              <Trash2 className="size-4" aria-hidden /> Delete
            </Button>
          </li>
        ))}
      </ol>
      <form
        className="mt-3 flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          run(() => addProjectColumnAction(name), "Column added.", () => setName(""));
        }}
      >
        <Labelled label="New column" className="max-w-64">
          <Input value={name} maxLength={40} onChange={(e) => setName(e.target.value)} className="h-11" />
        </Labelled>
        <Button type="submit" disabled={pending || name.trim().length < 2}>
          <Plus aria-hidden /> Add column
        </Button>
      </form>
      <h3 className="mt-6 mb-2 font-semibold text-primary">Which column each step sits in</h3>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[36rem] text-left text-sm">
          <thead>
            <tr className="border-b text-muted-foreground">
              <th className="py-2 pr-3 font-medium">Step</th>
              <th className="py-2 pr-3 font-medium">Owner</th>
              <th className="py-2 font-medium">Column</th>
            </tr>
          </thead>
          <tbody>
            {data.stages.map((s) => (
              <tr key={s.id} className="border-b last:border-0">
                <td className="py-2 pr-3">
                  {s.name} {s.path === "OUTSOURCED" ? <Tag tone="info">Outsourced job</Tag> : null}
                </td>
                <td className="py-2 pr-3 text-muted-foreground">{s.ownerLabel}</td>
                <td className="py-2">
                  <select aria-label={`Column of ${s.name}`} className={selectCls} value={s.column} disabled={pending} onChange={(e) => run(() => setStageColumnAction(s.id, e.target.value), "Saved.")}>
                    <option value="">No column</option>
                    {data.columns.map((c) => (
                      <option key={c.key} value={c.key}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                  {s.isDefault && s.column ? <span className="ml-2 text-xs text-muted-foreground">standard</span> : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {dialog}
    </Panel>
  );
}

function Numbers({ data }: { data: ProjectSettingsData }) {
  const { pending, run } = useAct();
  const [v, setV] = useState(data.numbers);
  const set = (patch: Partial<typeof v>) => setV({ ...v, ...patch });
  const choices = (value: string, onChange: (x: string) => void, kind: "scope" | "reset", label: string) => (
    <Labelled label={label}>
      <select className={selectCls} value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">Not chosen yet</option>
        {kind === "scope"
          ? COUNTER_SCOPES.map((o) => (
              <option key={o} value={o}>
                {COUNTER_SCOPE_LABEL[o]}
              </option>
            ))
          : COUNTER_RESETS.map((o) => (
              <option key={o} value={o}>
                {COUNTER_RESET_LABEL[o]}
              </option>
            ))}
      </select>
    </Labelled>
  );
  const state = (s: Series) =>
    data.notices[s] ? (
      <p className={NOTE}>
        <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
        <span>{data.notices[s]}</span>
      </p>
    ) : (
      <p className="flex items-center gap-2 text-sm text-emerald-800">
        <CheckCircle2 className="size-4" aria-hidden /> The {SERIES_LABEL[s]} is ready.
      </p>
    );
  return (
    <Panel title="Numbers and links" icon={Hash}>
      <p className="mb-3 text-sm text-muted-foreground">
        The patterns use these tokens: {"{prefix}"} {"{dept}"} {"{mm}"} {"{yy}"} {"{fy}"} {"{seq}"} {"{seq3}"}. For example {"{prefix}/{dept}/{mm}{yy}/{seq}"} gives a number like ABC/ENV/1220/36. Until a pattern and how its running number counts are chosen, nothing is numbered and the screens say so. A number is never used twice.
      </p>
      <div className="flex flex-col gap-5">
        <Labelled label="Number prefix" hint={data.numbers.quotePrefix ? `Leave empty to use the quotation prefix (${data.numbers.quotePrefix}).` : "Leave empty to use the prefix of Settings > Quotations."} className="max-w-sm">
          <Input value={v.numberPrefix} maxLength={20} onChange={(e) => set({ numberPrefix: e.target.value })} className="h-11" />
        </Labelled>
        <fieldset className="flex flex-col gap-3 rounded-xl border p-4">
          <legend className="px-1 font-semibold text-primary">Inward register number (step 17)</legend>
          <Labelled label="Pattern">
            <Input value={v.inwardPattern} maxLength={80} onChange={(e) => set({ inwardPattern: e.target.value })} className="h-11" />
          </Labelled>
          <div className="grid gap-3 sm:grid-cols-2">
            {choices(v.inwardScope, (x) => set({ inwardScope: x }), "scope", "How the running number counts")}
            {choices(v.inwardReset, (x) => set({ inwardReset: x }), "reset", "When it starts again")}
          </div>
          {state("INWARD")}
        </fieldset>
        <fieldset className="flex flex-col gap-3 rounded-xl border p-4">
          <legend className="px-1 font-semibold text-primary">Challan and delivery challan numbers</legend>
          <div className="grid gap-3 sm:grid-cols-3">
            <Labelled label="Challan out pattern">
              <Input value={v.challanOutPattern} maxLength={80} onChange={(e) => set({ challanOutPattern: e.target.value })} className="h-11" />
            </Labelled>
            <Labelled label="Challan in pattern">
              <Input value={v.challanInPattern} maxLength={80} onChange={(e) => set({ challanInPattern: e.target.value })} className="h-11" />
            </Labelled>
            <Labelled label="Delivery challan pattern">
              <Input value={v.deliveryPattern} maxLength={80} onChange={(e) => set({ deliveryPattern: e.target.value })} className="h-11" />
            </Labelled>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {choices(v.challanScope, (x) => set({ challanScope: x }), "scope", "How the running numbers count")}
            {choices(v.challanReset, (x) => set({ challanReset: x }), "reset", "When they start again")}
          </div>
          {state("CHALLAN_OUT")}
          {state("CHALLAN_IN")}
          {state("DELIVERY")}
        </fieldset>
        <Labelled label="Customer feedback link" hint="Shown on the delivery step, to send to the customer." className="max-w-xl">
          <Input value={v.feedbackLink} maxLength={300} placeholder="https://" onChange={(e) => set({ feedbackLink: e.target.value })} className="h-11" />
        </Labelled>
        <div>
          <Button type="button" disabled={pending} onClick={() => run(() => saveProjectNumbersAction(v), "Saved.")}>
            Save numbers and link
          </Button>
        </div>
      </div>
    </Panel>
  );
}

function Machines({ data }: { data: ProjectSettingsData }) {
  const { pending, run } = useAct();
  const [vals, setVals] = useState<Record<string, { machineCode: string; calibrationDueOn: string }>>(() => Object.fromEntries(data.facilities.map((f) => [f.id, { machineCode: f.machineCode, calibrationDueOn: f.calibrationDueOn }])));
  return (
    <Panel title="Facilities and machines" icon={Wrench}>
      <p className="mb-3 text-sm text-muted-foreground">The facility list is the one in Settings &gt; Quotations (names and rates). Here you can add each machine&apos;s ID and the date its calibration is due. Both start empty until they are given, and they show on the plans.</p>
      {!data.facilities.length ? (
        <p className="text-sm text-muted-foreground">There are no facilities yet. Add them in Settings &gt; Quotations.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[40rem] text-left text-sm">
            <thead>
              <tr className="border-b text-muted-foreground">
                <th className="py-2 pr-3 font-medium">Department</th>
                <th className="py-2 pr-3 font-medium">Facility</th>
                <th className="py-2 pr-3 font-medium">Machine ID</th>
                <th className="py-2 pr-3 font-medium">Calibration due</th>
                <th className="py-2 font-medium" />
              </tr>
            </thead>
            <tbody>
              {data.facilities.map((f) => {
                const x = vals[f.id];
                const same = x.machineCode === f.machineCode && x.calibrationDueOn === f.calibrationDueOn;
                return (
                  <tr key={f.id} className="border-b last:border-0">
                    <td className="py-2 pr-3">{f.deptCode}</td>
                    <td className="py-2 pr-3">{f.name}</td>
                    <td className="py-2 pr-3">
                      <Input aria-label={`Machine ID of ${f.name}`} value={x.machineCode} maxLength={60} onChange={(e) => setVals({ ...vals, [f.id]: { ...x, machineCode: e.target.value } })} className="h-10 w-40" />
                    </td>
                    <td className="py-2 pr-3">
                      <Input aria-label={`Calibration due date of ${f.name}`} type="date" value={x.calibrationDueOn} onChange={(e) => setVals({ ...vals, [f.id]: { ...x, calibrationDueOn: e.target.value } })} className="h-10 w-44" />
                    </td>
                    <td className="py-2">
                      <Button type="button" size="sm" variant="outline" disabled={pending || same} onClick={() => run(() => saveFacilityMachineAction(f.id, x), "Saved.")}>
                        Save
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}

type VDraft = { id: string | null; name: string; phone: string; email: string; address: string; isActive: boolean };
const emptyVendor: VDraft = { id: null, name: "", phone: "", email: "", address: "", isActive: true };

function VendorList({ data }: { data: ProjectSettingsData }) {
  const { pending, run } = useAct();
  const [d, setD] = useState<VDraft>(emptyVendor);
  return (
    <Panel title="Vendors" icon={Truck}>
      <p className="mb-3 text-sm text-muted-foreground">A short list for challans: name, phone, email and address. The Purchase module will add vendor registration and more to this list later.</p>
      {data.vendors.length ? (
        <ul className="mb-4 flex flex-col gap-2">
          {data.vendors.map((x) => (
            <li key={x.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border p-3 text-sm">
              <span className="min-w-0 wrap-anywhere">
                <strong>{x.name}</strong> {x.isActive ? null : <Tag tone="cancelled">Not in use</Tag>}
                <span className="block text-muted-foreground">{[x.phone, x.email, x.address].filter(Boolean).join(" · ") || "No contact details"}</span>
              </span>
              <Button type="button" variant="outline" size="sm" onClick={() => setD({ id: x.id, name: x.name, phone: x.phone, email: x.email, address: x.address, isActive: x.isActive })}>
                Change
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mb-4 text-sm text-muted-foreground">No vendors yet.</p>
      )}
      <form
        className="grid gap-3 rounded-xl border p-4 sm:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault();
          run(() => saveVendorAction(d.id, { name: d.name, phone: d.phone, email: d.email, address: d.address, isActive: d.isActive }), d.id ? "Vendor saved." : "Vendor added.", () => setD(emptyVendor));
        }}
      >
        <h3 className="font-semibold text-primary sm:col-span-2">{d.id ? "Change vendor" : "Add a vendor"}</h3>
        <Labelled label="Name">
          <Input value={d.name} maxLength={120} onChange={(e) => setD({ ...d, name: e.target.value })} className="h-11" required />
        </Labelled>
        <Labelled label="Phone">
          <Input value={d.phone} maxLength={30} onChange={(e) => setD({ ...d, phone: e.target.value })} className="h-11" />
        </Labelled>
        <Labelled label="Email">
          <Input type="email" value={d.email} maxLength={120} onChange={(e) => setD({ ...d, email: e.target.value })} className="h-11" />
        </Labelled>
        <Labelled label="Address">
          <Input value={d.address} maxLength={300} onChange={(e) => setD({ ...d, address: e.target.value })} className="h-11" />
        </Labelled>
        <label className="flex items-center gap-2 text-sm sm:col-span-2">
          <input type="checkbox" checked={d.isActive} onChange={(e) => setD({ ...d, isActive: e.target.checked })} className="size-4" /> In use (shown when making a challan)
        </label>
        <div className="flex gap-2 sm:col-span-2">
          <Button type="submit" disabled={pending}>
            {d.id ? "Save vendor" : "Add vendor"}
          </Button>
          {d.id ? (
            <Button type="button" variant="ghost" onClick={() => setD(emptyVendor)}>
              Cancel
            </Button>
          ) : null}
        </div>
      </form>
    </Panel>
  );
}
