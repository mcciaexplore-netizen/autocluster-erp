"use client";

import { Plus, Search, Upload } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { fieldCls } from "@/components/projects/ui";
import { formatDate } from "@/lib/format";
import { EQUIPMENT_STATUSES, EQUIPMENT_STATUS_LABEL } from "@/lib/maintenance/states";
import { CAL_ORDER } from "@/lib/maintenance/calibration";
import type { EquipmentListView } from "@/lib/maintenance/views";
import { CalTag, StatusTag } from "./ui";

/** Every machine, with a search and three filters (all done on this page: a register has a few hundred machines at most). */
export function EquipmentList({ data }: { data: EquipmentListView }) {
  const [q, setQ] = useState("");
  const [dept, setDept] = useState("");
  const [status, setStatus] = useState("active");
  const [cal, setCal] = useState("");
  const rows = useMemo(() => {
    const t = q.trim().toLowerCase();
    return data.rows
      .filter((r) => (status === "all" ? true : status === "active" ? r.status !== "RETIRED" : r.status === status))
      .filter((r) => (dept ? r.deptCode === dept : true))
      .filter((r) => (cal ? r.cal.state === cal : true))
      .filter((r) => (t ? [r.equipmentId, r.name, r.makeModel, r.location, r.deptName].some((x) => x.toLowerCase().includes(t)) : true))
      .sort((a, b) => CAL_ORDER[a.cal.state] - CAL_ORDER[b.cal.state] || a.equipmentId.localeCompare(b.equipmentId, "en", { numeric: true }));
  }, [data.rows, q, dept, status, cal]);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold">Machines</h1>
          <p className="text-muted-foreground">Every machine and instrument, with its calibration. Sorted with the ones that need attention first.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {data.can.import ? (
            <Button asChild variant="outline">
              <Link href="/maintenance/machines/import">
                <Upload aria-hidden /> Import from Excel
              </Link>
            </Button>
          ) : null}
          {data.can.add ? (
            <Button asChild>
              <Link href="/maintenance/machines/new">
                <Plus aria-hidden /> Add a machine
              </Link>
            </Button>
          ) : null}
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="relative sm:col-span-2 lg:col-span-1">
          <label htmlFor="mnt-search" className="sr-only">
            Search machines
          </label>
          <Search className="pointer-events-none absolute top-1/2 left-3.5 size-5 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <input id="mnt-search" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by ID, name or place" className={`${fieldCls} pl-11`} />
        </div>
        <div>
          <label htmlFor="mnt-dept" className="sr-only">
            Department
          </label>
          <select id="mnt-dept" value={dept} onChange={(e) => setDept(e.target.value)} className={fieldCls}>
            <option value="">All departments</option>
            {data.depts.map((d) => (
              <option key={d.code} value={d.code}>
                {d.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="mnt-status" className="sr-only">
            Status
          </label>
          <select id="mnt-status" value={status} onChange={(e) => setStatus(e.target.value)} className={fieldCls}>
            <option value="active">All except retired</option>
            <option value="all">All, retired too</option>
            {EQUIPMENT_STATUSES.map((s) => (
              <option key={s} value={s}>
                {EQUIPMENT_STATUS_LABEL[s]}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="mnt-cal" className="sr-only">
            Calibration
          </label>
          <select id="mnt-cal" value={cal} onChange={(e) => setCal(e.target.value)} className={fieldCls}>
            <option value="">Any calibration state</option>
            <option value="OVERDUE">Overdue</option>
            <option value="DUE_SOON">Due soon</option>
            <option value="OK">OK</option>
            <option value="NO_DATE">No due date yet</option>
            <option value="NOT_REQUIRED">No calibration needed</option>
          </select>
        </div>
      </div>

      <p className="text-sm text-muted-foreground" aria-live="polite">
        {rows.length} {rows.length === 1 ? "machine" : "machines"}
        {rows.length !== data.rows.length ? ` of ${data.rows.length}` : ""}
      </p>

      {!rows.length ? (
        <div className="rounded-2xl border border-dashed p-8 text-center text-muted-foreground">
          {data.rows.length ? "No machine matches these filters." : "No machines have been added yet."}
          {!data.rows.length && data.can.add ? (
            <p className="mt-2">
              <Link href="/maintenance/machines/new" className="font-medium text-primary underline underline-offset-2">
                Add the first machine
              </Link>
              {data.can.import ? (
                <>
                  {" "}
                  or{" "}
                  <Link href="/maintenance/machines/import" className="font-medium text-primary underline underline-offset-2">
                    import them from Excel
                  </Link>
                </>
              ) : null}
              .
            </p>
          ) : null}
        </div>
      ) : (
        <>
          <ul className="flex flex-col gap-3 md:hidden">
            {rows.map((r) => (
              <li key={r.id} className="rounded-2xl border bg-card p-4">
                <Link href={`/maintenance/machines/${r.id}`} className="block">
                  <p className="font-semibold text-primary wrap-anywhere">{r.equipmentId}</p>
                  <p className="wrap-anywhere">{r.name}</p>
                  <p className="text-sm text-muted-foreground wrap-anywhere">
                    {r.deptName}
                    {r.location ? `, ${r.location}` : ""}
                  </p>
                  <div className="mt-2 flex flex-wrap items-center gap-1.5">
                    <StatusTag status={r.status} />
                    <CalTag cal={r.cal} />
                    {r.openRequests ? <span className="text-sm text-muted-foreground">{r.openRequests} open {r.openRequests === 1 ? "request" : "requests"}</span> : null}
                  </div>
                  {r.nextDueOn && r.needsCalibration ? <p className="mt-1 text-sm text-muted-foreground">Calibration due {formatDate(r.nextDueOn)}</p> : null}
                </Link>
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
                  <th scope="col" className="p-3 font-medium">Status</th>
                  <th scope="col" className="p-3 font-medium">Calibration</th>
                  <th scope="col" className="p-3 font-medium">Due on</th>
                  <th scope="col" className="p-3 font-medium">Open requests</th>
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
                    <td className="max-w-64 p-3">
                      <span className="wrap-anywhere">{r.name}</span>
                      {r.makeModel || r.location ? <span className="block text-muted-foreground wrap-anywhere">{[r.makeModel, r.location].filter(Boolean).join(", ")}</span> : null}
                    </td>
                    <td className="p-3">{r.deptName}</td>
                    <td className="p-3"><StatusTag status={r.status} /></td>
                    <td className="p-3"><CalTag cal={r.cal} /></td>
                    <td className="p-3 whitespace-nowrap">{r.needsCalibration && r.nextDueOn ? formatDate(r.nextDueOn) : "—"}</td>
                    <td className="p-3">{r.openRequests || "—"}</td>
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
