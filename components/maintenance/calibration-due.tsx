"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { fieldCls } from "@/components/projects/ui";
import { Button } from "@/components/ui/button";
import { formatDate } from "@/lib/format";
import type { DueView } from "@/lib/maintenance/views";
import { CalTag, StatusTag } from "./ui";

const STATE_OPTIONS = [
  { value: "", label: "Every state" },
  { value: "OVERDUE", label: "Overdue" },
  { value: "DUE_SOON", label: "Due soon" },
  { value: "NO_DATE", label: "No due date yet" },
  { value: "OK", label: "OK" },
];

/** Calibration due: the machines that need calibration, the ones that need attention first. */
export function CalibrationDue({ data, initialState = "" }: { data: DueView; initialState?: string }) {
  const [dept, setDept] = useState("");
  const [state, setState] = useState(STATE_OPTIONS.some((o) => o.value === initialState) ? initialState : "");
  const rows = useMemo(() => data.rows.filter((r) => (dept ? r.deptCode === dept : true)).filter((r) => (state ? r.cal.state === state : true)), [data.rows, dept, state]);
  const cards = [
    { key: "OVERDUE", label: "Overdue", n: data.counts.overdue, cls: "border-red-300 bg-red-50 text-red-900" },
    { key: "DUE_SOON", label: `Due in ${data.leadDays} days or less`, n: data.counts.dueSoon, cls: "border-amber-300 bg-amber-50 text-amber-900" },
    { key: "NO_DATE", label: "No due date yet", n: data.counts.noDate, cls: "border-neutral-300 bg-neutral-50 text-neutral-800" },
    { key: "OK", label: "OK", n: data.counts.ok, cls: "border-emerald-300 bg-emerald-50 text-emerald-900" },
  ];
  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-2xl font-semibold">Calibration due</h1>
        <p className="text-muted-foreground">Every machine that needs calibration, with the ones that are overdue or due soon first. A machine that is overdue is marked Out of calibration.</p>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {cards.map((c) => (
          <button
            key={c.key}
            type="button"
            onClick={() => setState(state === c.key ? "" : c.key)}
            aria-pressed={state === c.key}
            className={`rounded-2xl border p-4 text-left ${c.cls} ${state === c.key ? "ring-2 ring-primary" : ""}`}
          >
            <span className="block text-3xl font-semibold">{c.n}</span>
            <span className="block text-sm wrap-anywhere">{c.label}</span>
          </button>
        ))}
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <div>
          <label htmlFor="due-dept" className="sr-only">
            Department
          </label>
          <select id="due-dept" value={dept} onChange={(e) => setDept(e.target.value)} className={fieldCls}>
            <option value="">All departments</option>
            {data.depts.map((d) => (
              <option key={d.code} value={d.code}>
                {d.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="due-state" className="sr-only">
            State
          </label>
          <select id="due-state" value={state} onChange={(e) => setState(e.target.value)} className={fieldCls}>
            {STATE_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      <p className="text-sm text-muted-foreground" aria-live="polite">
        {rows.length} {rows.length === 1 ? "machine" : "machines"}
      </p>

      {!rows.length ? (
        <div className="rounded-2xl border border-dashed p-8 text-center text-muted-foreground">{data.rows.length ? "No machine matches these filters." : "No machine needs calibration yet."}</div>
      ) : (
        <>
          <ul className="flex flex-col gap-3 md:hidden">
            {rows.map((r) => (
              <li key={r.id} className="rounded-2xl border bg-card p-4">
                <Link href={`/maintenance/machines/${r.id}`} className="block">
                  <p className="font-semibold text-primary wrap-anywhere">{r.equipmentId}</p>
                  <p className="wrap-anywhere">{r.name}</p>
                  <p className="text-sm text-muted-foreground">{r.deptName}</p>
                  <div className="mt-2 flex flex-wrap items-center gap-1.5">
                    <CalTag cal={r.cal} />
                    <StatusTag status={r.status} />
                  </div>
                  <p className="mt-1 text-sm text-muted-foreground">
                    {r.nextDueOn ? `Due ${formatDate(r.nextDueOn)}${r.dueManual ? " (set by hand)" : ""}` : "No due date"}
                    {r.lastCalibratedOn ? `. Last calibrated ${formatDate(r.lastCalibratedOn)}.` : ""}
                  </p>
                </Link>
                {r.canCalibrate ? (
                  <Button asChild size="sm" className="mt-2">
                    <Link href={`/maintenance/machines/${r.id}?calibrate=1`}>Record a calibration</Link>
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
          <div className="hidden overflow-x-auto rounded-2xl border md:block">
            <table className="w-full text-left text-sm">
              <thead className="bg-muted/50 text-muted-foreground">
                <tr>
                  <th scope="col" className="p-3 font-medium">Equipment ID</th>
                  <th scope="col" className="p-3 font-medium">Machine</th>
                  <th scope="col" className="p-3 font-medium">Department</th>
                  <th scope="col" className="p-3 font-medium">Last calibrated</th>
                  <th scope="col" className="p-3 font-medium">Due on</th>
                  <th scope="col" className="p-3 font-medium">State</th>
                  <th scope="col" className="p-3 font-medium"><span className="sr-only">Record</span></th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {rows.map((r) => (
                  <tr key={r.id} className="align-top">
                    <td className="p-3 font-medium">
                      <Link href={`/maintenance/machines/${r.id}`} className="text-primary underline-offset-2 hover:underline">
                        {r.equipmentId}
                      </Link>
                    </td>
                    <td className="max-w-64 p-3 wrap-anywhere">{r.name}</td>
                    <td className="p-3">{r.deptName}</td>
                    <td className="p-3 whitespace-nowrap">{r.lastCalibratedOn ? formatDate(r.lastCalibratedOn) : "—"}</td>
                    <td className="p-3 whitespace-nowrap">
                      {r.nextDueOn ? formatDate(r.nextDueOn) : "—"}
                      {r.dueManual && r.nextDueOn ? <span className="block text-xs text-muted-foreground">set by hand</span> : null}
                    </td>
                    <td className="p-3">
                      <span className="flex flex-wrap items-center gap-1.5">
                        <CalTag cal={r.cal} />
                        {r.status !== "IN_SERVICE" && r.status !== "OUT_OF_CALIBRATION" ? <StatusTag status={r.status} /> : null}
                      </span>
                    </td>
                    <td className="p-3 text-right">
                      {r.canCalibrate ? (
                        <Button asChild size="sm" variant="outline">
                          <Link href={`/maintenance/machines/${r.id}?calibrate=1`}>Record</Link>
                        </Button>
                      ) : null}
                    </td>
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
