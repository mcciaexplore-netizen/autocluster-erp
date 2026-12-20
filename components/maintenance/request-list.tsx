"use client";

import { Plus } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { fieldCls } from "@/components/projects/ui";
import { Button } from "@/components/ui/button";
import { formatDate } from "@/lib/format";
import { istLocal } from "@/lib/maintenance/ist";
import { REQUEST_KINDS, REQUEST_KIND_LABEL } from "@/lib/maintenance/states";
import type { RequestListView } from "@/lib/maintenance/views";
import { RequestStatusTag, UrgencyTag, kindLabel } from "./ui";

const STATUS_OPTIONS = [
  { value: "ACTIVE", label: "Open and in progress" },
  { value: "OPEN", label: "Open" },
  { value: "IN_PROGRESS", label: "In progress" },
  { value: "DONE", label: "Done" },
  { value: "CANCELLED", label: "Cancelled" },
  { value: "", label: "Every status" },
];

const day = (iso: string) => formatDate(istLocal(new Date(iso)).slice(0, 10));

/** Maintenance requests: what needs doing first, with the ones that are done below. */
export function RequestList({ data }: { data: RequestListView }) {
  const [status, setStatus] = useState("ACTIVE");
  const [dept, setDept] = useState("");
  const [kind, setKind] = useState("");
  const [onlyMachine, setOnlyMachine] = useState(!!data.machine);
  const rows = useMemo(
    () =>
      data.rows
        .filter((r) => (onlyMachine && data.machine ? r.machineId === data.machine.id : true))
        .filter((r) => (status === "ACTIVE" ? r.status === "OPEN" || r.status === "IN_PROGRESS" : status ? r.status === status : true))
        .filter((r) => (dept ? r.deptCode === dept : true))
        .filter((r) => (kind ? r.kind === kind : true)),
    [data.rows, data.machine, onlyMachine, status, dept, kind],
  );
  const cards = [
    { key: "OPEN", label: "Open", n: data.counts.open, cls: "border-red-300 bg-red-50 text-red-900" },
    { key: "IN_PROGRESS", label: "In progress", n: data.counts.inProgress, cls: "border-amber-300 bg-amber-50 text-amber-900" },
    { key: "DONE", label: "Done", n: data.counts.done, cls: "border-emerald-300 bg-emerald-50 text-emerald-900" },
    { key: "CANCELLED", label: "Cancelled", n: data.counts.cancelled, cls: "border-neutral-300 bg-neutral-50 text-neutral-800" },
  ];
  const raiseHref = data.machine ? `/maintenance/requests/new?machine=${data.machine.id}` : "/maintenance/requests/new";
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold">Requests</h1>
          <p className="text-muted-foreground">Breakdowns, maintenance work and preventive tasks. The department head or assistant manager raises a request; Purchase, Store and Maintenance see them all, give them to someone and write down what was done.</p>
        </div>
        {data.can.raise ? (
          <Button asChild>
            <Link href={raiseHref}>
              <Plus aria-hidden /> Raise a request
            </Link>
          </Button>
        ) : null}
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {cards.map((c) => (
          <button key={c.key} type="button" onClick={() => setStatus(status === c.key ? "ACTIVE" : c.key)} aria-pressed={status === c.key} className={`rounded-2xl border p-4 text-left ${c.cls} ${status === c.key ? "ring-2 ring-primary" : ""}`}>
            <span className="block text-3xl font-semibold">{c.n}</span>
            <span className="block text-sm wrap-anywhere">{c.label}</span>
          </button>
        ))}
      </div>

      {data.machine ? (
        <p className="flex flex-wrap items-center gap-2 rounded-xl border bg-card p-3 text-sm">
          <span className="min-w-0 wrap-anywhere">
            {onlyMachine ? "Showing the requests of " : "The requests of "}
            <Link href={`/maintenance/machines/${data.machine.id}`} className="font-medium text-primary underline-offset-2 hover:underline">
              {data.machine.equipmentId}
            </Link>
            , {data.machine.name}.
          </span>
          <button type="button" onClick={() => setOnlyMachine(!onlyMachine)} className="font-medium text-primary underline-offset-2 hover:underline">
            {onlyMachine ? "Show every machine" : "Show only this machine"}
          </button>
        </p>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <div>
          <label htmlFor="req-status" className="sr-only">
            Status
          </label>
          <select id="req-status" value={status} onChange={(e) => setStatus(e.target.value)} className={fieldCls}>
            {STATUS_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="req-dept" className="sr-only">
            Department
          </label>
          <select id="req-dept" value={dept} onChange={(e) => setDept(e.target.value)} className={fieldCls}>
            <option value="">All departments</option>
            {data.depts.map((d) => (
              <option key={d.code} value={d.code}>
                {d.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="req-kind" className="sr-only">
            Kind
          </label>
          <select id="req-kind" value={kind} onChange={(e) => setKind(e.target.value)} className={fieldCls}>
            <option value="">Every kind</option>
            {REQUEST_KINDS.map((k) => (
              <option key={k} value={k}>
                {REQUEST_KIND_LABEL[k]}
              </option>
            ))}
          </select>
        </div>
      </div>

      <p className="text-sm text-muted-foreground" aria-live="polite">
        {rows.length} {rows.length === 1 ? "request" : "requests"}
        {data.leftOut ? ` · ${data.leftOut} older done or cancelled requests are not listed` : ""}
      </p>

      {!rows.length ? (
        <div className="rounded-2xl border border-dashed p-8 text-center text-muted-foreground">{data.rows.length ? "No request matches these filters." : "No request has been raised yet."}</div>
      ) : (
        <>
          <ul className="flex flex-col gap-3 md:hidden">
            {rows.map((r) => (
              <li key={r.id} className="rounded-2xl border bg-card p-4">
                <Link href={`/maintenance/requests/${r.id}`} className="block">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-semibold text-primary wrap-anywhere">{r.requestNo}</span>
                    <RequestStatusTag status={r.status} />
                    <UrgencyTag urgency={r.urgency} />
                  </div>
                  <p className="mt-1 wrap-anywhere">
                    {r.equipmentId}, {r.machineName}
                  </p>
                  <p className="line-clamp-3 text-sm text-muted-foreground wrap-anywhere">{r.problem}</p>
                  <p className="mt-1 text-sm text-muted-foreground">
                    {kindLabel(r.kind)} · {r.deptName} · noticed {day(r.noticedAt)}
                    {r.assignedToName ? ` · ${r.assignedToName}` : ""}
                  </p>
                </Link>
              </li>
            ))}
          </ul>
          <div className="hidden overflow-x-auto rounded-2xl border md:block">
            <table className="w-full text-left text-sm">
              <thead className="bg-muted/50 text-muted-foreground">
                <tr>
                  <th scope="col" className="p-3 font-medium">Request</th>
                  <th scope="col" className="p-3 font-medium">Machine</th>
                  <th scope="col" className="p-3 font-medium">What is wrong</th>
                  <th scope="col" className="p-3 font-medium">Kind</th>
                  <th scope="col" className="p-3 font-medium">Status</th>
                  <th scope="col" className="p-3 font-medium">Given to</th>
                  <th scope="col" className="p-3 font-medium">Noticed</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {rows.map((r) => (
                  <tr key={r.id} className="align-top">
                    <td className="p-3 font-medium">
                      <Link href={`/maintenance/requests/${r.id}`} className="text-primary underline-offset-2 hover:underline">
                        {r.requestNo}
                      </Link>
                    </td>
                    <td className="max-w-56 p-3 wrap-anywhere">
                      <Link href={`/maintenance/machines/${r.machineId}`} className="font-medium text-primary underline-offset-2 hover:underline">
                        {r.equipmentId}
                      </Link>
                      <span className="block text-muted-foreground">{r.machineName}</span>
                      <span className="block text-xs text-muted-foreground">{r.deptName}</span>
                    </td>
                    <td className="max-w-80 p-3 wrap-anywhere">
                      <span className="line-clamp-3">{r.problem}</span>
                    </td>
                    <td className="p-3">{kindLabel(r.kind)}</td>
                    <td className="p-3">
                      <span className="flex flex-wrap items-center gap-1.5">
                        <RequestStatusTag status={r.status} />
                        <UrgencyTag urgency={r.urgency} />
                      </span>
                    </td>
                    <td className="p-3 wrap-anywhere">{r.assignedToName ?? "—"}</td>
                    <td className="p-3 whitespace-nowrap">{day(r.noticedAt)}</td>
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
