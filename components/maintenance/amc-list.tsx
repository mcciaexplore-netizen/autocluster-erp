"use client";

import { Plus } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { fieldCls } from "@/components/projects/ui";
import { Button } from "@/components/ui/button";
import { formatDate, money } from "@/lib/format";
import { keepAmc, NO_AMC_FILTER, type AmcFilter } from "@/lib/maintenance/amc-filter";
import { AMC_FREQUENCIES, AMC_FREQUENCY_LABEL, type AmcFrequency } from "@/lib/maintenance/states";
import type { AmcListView } from "@/lib/maintenance/views";
import { AmcTag } from "./ui";

const STATE_OPTIONS = [
  { value: "CURRENT", label: "Active and ending soon" },
  { value: "ENDING_SOON", label: "Ending soon" },
  { value: "ENDED", label: "Ended" },
  { value: "CANCELLED", label: "Cancelled" },
  { value: "", label: "Every contract" },
];

const freq = (f: string) => AMC_FREQUENCY_LABEL[f as AmcFrequency] ?? f;

/** AMC contracts: the ones ending soon first. */
export function AmcList({ data, initialState = "CURRENT" }: { data: AmcListView; initialState?: string }) {
  const [state, setState] = useState(STATE_OPTIONS.some((o) => o.value === initialState) ? initialState : "CURRENT");
  const [f, setF] = useState<AmcFilter>(NO_AMC_FILTER);
  const set = (patch: Partial<AmcFilter>) => setF((x) => ({ ...x, ...patch }));
  const filtered = (Object.keys(f) as (keyof AmcFilter)[]).some((k) => f[k]);
  const rows = useMemo(
    () =>
      data.rows
        .filter((r) => (state === "CURRENT" ? r.st.state === "ACTIVE" || r.st.state === "ENDING_SOON" || r.st.state === "NOT_STARTED" : state ? r.st.state === state : true))
        .filter((r) => keepAmc(r, f)),
    [data.rows, state, f],
  );
  const cards = [
    { key: "ENDING_SOON", label: `Ending in ${data.leadDays} days or less`, n: data.counts.endingSoon, cls: "border-amber-300 bg-amber-50 text-amber-900" },
    { key: "CURRENT", label: "Active", n: data.counts.active, cls: "border-emerald-300 bg-emerald-50 text-emerald-900" },
    { key: "ENDED", label: "Ended", n: data.counts.ended, cls: "border-red-300 bg-red-50 text-red-900" },
    { key: "CANCELLED", label: "Cancelled", n: data.counts.cancelled, cls: "border-neutral-300 bg-neutral-50 text-neutral-800" },
  ];
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold">AMCs</h1>
          <p className="text-muted-foreground">Annual maintenance contracts: the vendor, the period, and the machines each one covers.</p>
        </div>
        {data.can.manage ? (
          <Button asChild>
            <Link href="/maintenance/amcs/new">
              <Plus aria-hidden /> Add a contract
            </Link>
          </Button>
        ) : null}
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {cards.map((c) => (
          <button key={c.key} type="button" onClick={() => setState(state === c.key ? "CURRENT" : c.key)} aria-pressed={state === c.key} className={`rounded-2xl border p-4 text-left ${c.cls} ${state === c.key ? "ring-2 ring-primary" : ""}`}>
            <span className="block text-3xl font-semibold">{c.n}</span>
            <span className="block text-sm wrap-anywhere">{c.label}</span>
          </button>
        ))}
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <div>
          <label htmlFor="amc-find" className="sr-only">
            Find a contract
          </label>
          <input id="amc-find" type="search" value={f.find} onChange={(e) => set({ find: e.target.value })} placeholder="Find by vendor, contract number or location" className={fieldCls} autoComplete="off" />
        </div>
        <div>
          <label htmlFor="amc-state" className="sr-only">
            State
          </label>
          <select id="amc-state" value={state} onChange={(e) => setState(e.target.value)} className={fieldCls}>
            {STATE_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="amc-dept" className="sr-only">
            Department
          </label>
          <select id="amc-dept" value={f.dept} onChange={(e) => set({ dept: e.target.value })} className={fieldCls}>
            <option value="">All departments</option>
            {data.depts.map((d) => (
              <option key={d.code} value={d.code}>
                {d.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="amc-vendor" className="sr-only">
            Vendor
          </label>
          <select id="amc-vendor" value={f.vendor} onChange={(e) => set({ vendor: e.target.value })} className={fieldCls}>
            <option value="">All vendors</option>
            {data.vendors.map((v) => (
              <option key={v.id} value={v.id}>
                {v.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="amc-place" className="sr-only">
            Place
          </label>
          <select id="amc-place" value={f.place} onChange={(e) => set({ place: e.target.value })} className={fieldCls}>
            <option value="">All places</option>
            {data.places.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="amc-machine" className="sr-only">
            Machine
          </label>
          <select id="amc-machine" value={f.machine} onChange={(e) => set({ machine: e.target.value })} className={fieldCls}>
            <option value="">All machines</option>
            {data.machines.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="amc-frequency" className="sr-only">
            How often the vendor visits
          </label>
          <select id="amc-frequency" value={f.frequency} onChange={(e) => set({ frequency: e.target.value })} className={fieldCls}>
            <option value="">Any visit frequency</option>
            {AMC_FREQUENCIES.map((x) => (
              <option key={x} value={x}>
                {freq(x)}
              </option>
            ))}
          </select>
        </div>
      </div>

      <p className="text-sm text-muted-foreground" aria-live="polite">
        {rows.length} {rows.length === 1 ? "contract" : "contracts"}
        {filtered ? (
          <>
            {" "}
            <button type="button" onClick={() => setF(NO_AMC_FILTER)} className="font-medium text-primary underline-offset-2 hover:underline">
              Clear the filters
            </button>
          </>
        ) : null}
      </p>

      {!rows.length ? (
        <div className="rounded-2xl border border-dashed p-8 text-center text-muted-foreground">{data.rows.length ? "No contract matches these filters." : "No AMC contract has been added yet."}</div>
      ) : (
        <>
          <ul className="flex flex-col gap-3 md:hidden">
            {rows.map((r) => (
              <li key={r.id} className="rounded-2xl border bg-card p-4">
                <Link href={`/maintenance/amcs/${r.id}`} className="block">
                  <p className="font-semibold text-primary wrap-anywhere">{r.vendorName}</p>
                  {r.contractNo ? <p className="text-sm text-muted-foreground wrap-anywhere">Contract {r.contractNo}</p> : null}
                  <div className="mt-2 flex flex-wrap items-center gap-1.5">
                    <AmcTag st={r.st} />
                  </div>
                  <p className="mt-1 text-sm text-muted-foreground">
                    {formatDate(r.startsOn)} to {formatDate(r.endsOn)} · {freq(r.frequency)}
                  </p>
                  <p className="text-sm text-muted-foreground wrap-anywhere">
                    {r.machines} {r.machines === 1 ? "machine" : "machines"}
                    {r.deptNames.length ? ` · ${r.deptNames.join(", ")}` : ""}
                  </p>
                  {r.amount ? <p className="text-sm font-medium">{money(r.amount)}</p> : null}
                </Link>
              </li>
            ))}
          </ul>
          <div className="hidden overflow-x-auto rounded-2xl border md:block">
            <table className="w-full text-left text-sm">
              <thead className="bg-muted/50 text-muted-foreground">
                <tr>
                  <th scope="col" className="p-3 font-medium">Vendor</th>
                  <th scope="col" className="p-3 font-medium">Contract</th>
                  <th scope="col" className="p-3 font-medium">Period</th>
                  <th scope="col" className="p-3 font-medium">Visits</th>
                  <th scope="col" className="p-3 font-medium">Machines</th>
                  <th scope="col" className="p-3 font-medium">State</th>
                  {data.can.manage ? <th scope="col" className="p-3 text-right font-medium">Amount</th> : null}
                </tr>
              </thead>
              <tbody className="divide-y">
                {rows.map((r) => (
                  <tr key={r.id} className="align-top">
                    <td className="max-w-56 p-3 font-medium wrap-anywhere">
                      <Link href={`/maintenance/amcs/${r.id}`} className="text-primary underline-offset-2 hover:underline">
                        {r.vendorName}
                      </Link>
                    </td>
                    <td className="max-w-40 p-3 wrap-anywhere">
                      {r.contractNo || "—"}
                      {r.location ? <span className="block text-xs text-muted-foreground">{r.location}</span> : null}
                    </td>
                    <td className="p-3 whitespace-nowrap">
                      {formatDate(r.startsOn)} to {formatDate(r.endsOn)}
                    </td>
                    <td className="p-3">
                      {freq(r.frequency)}
                      <span className="block text-xs text-muted-foreground">{r.lastVisitOn ? `Last ${formatDate(r.lastVisitOn)}` : "None yet"}</span>
                    </td>
                    <td className="max-w-48 p-3 wrap-anywhere">
                      {r.machines}
                      {r.deptNames.length ? <span className="block text-xs text-muted-foreground">{r.deptNames.join(", ")}</span> : null}
                    </td>
                    <td className="p-3">
                      <AmcTag st={r.st} />
                    </td>
                    {data.can.manage ? <td className="p-3 text-right whitespace-nowrap">{r.amount ? money(r.amount) : "—"}</td> : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
