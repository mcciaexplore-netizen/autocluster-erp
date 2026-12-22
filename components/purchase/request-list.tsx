"use client";

import { ClipboardList, Plus, Search } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { EmptyState } from "@/components/common/empty-state";
import { PageHeader } from "@/components/common/page-header";
import { fieldCls } from "@/components/projects/ui";
import { Button } from "@/components/ui/button";
import { formatDate } from "@/lib/format";
import { formatINR } from "@/lib/pricing";
import { REQUEST_STATUS_LABEL, REQUEST_STATUSES } from "@/lib/purchase/requests";
import type { RequestListView, RequestRow } from "@/lib/purchase/views";
import { RequestStateTag, UrgencyTag } from "./chrome";

const FILTERS = [{ value: "ALL", label: "All requests" }, ...REQUEST_STATUSES.map((s) => ({ value: s, label: REQUEST_STATUS_LABEL[s] }))];

const matches = (r: RequestRow, filter: string, q: string) => {
  if (filter !== "ALL" && r.status !== filter) return false;
  if (!q) return true;
  const hay = `${r.requestNo} ${r.title} ${r.firstLine} ${r.deptName} ${r.deptCode} ${r.requestedByName}`.toLowerCase();
  return q.split(/\s+/).every((w) => hay.includes(w));
};

const What = ({ r }: { r: RequestRow }) => (
  <>
    <span className="font-medium wrap-anywhere">{r.title}</span>
    {r.firstLine ? (
      <span className="block text-sm text-muted-foreground wrap-anywhere">
        {r.firstLine}
        {r.lineCount > 1 ? ` and ${r.lineCount - 1} more` : ""}
      </span>
    ) : null}
  </>
);

export function RequestList({ data }: { data: RequestListView }) {
  const [filter, setFilter] = useState("ALL");
  const [q, setQ] = useState("");
  const words = q.trim().toLowerCase();
  const rows = useMemo(() => data.rows.filter((r) => matches(r, filter, words)), [data.rows, filter, words]);
  return (
    <>
      <PageHeader
        title="Purchase requests"
        description="A head of department asks for something to be bought. Purchase gets quotations once the request is approved."
        actions={
          data.can.create ? (
            <Button asChild>
              <Link href="/purchase/requests/new">
                <Plus aria-hidden /> New request
              </Link>
            </Button>
          ) : null
        }
      />
      <div className="mb-4 flex flex-col gap-3 sm:flex-row">
        <label className="relative min-w-0 flex-1">
          <span className="sr-only">Search requests</span>
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <input className={`${fieldCls} pl-9`} placeholder="Search by number, what is needed or department" value={q} onChange={(e) => setQ(e.target.value)} maxLength={100} />
        </label>
        <label className="sm:w-56">
          <span className="sr-only">Show</span>
          <select className={fieldCls} value={filter} onChange={(e) => setFilter(e.target.value)}>
            {FILTERS.map((f) => (
              <option key={f.value} value={f.value}>
                {f.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      {data.truncated ? <p className="mb-3 text-sm text-muted-foreground">Only the newest requests are listed. Search or use the filter to narrow them down.</p> : null}
      {!rows.length ? (
        <EmptyState icon={ClipboardList} title={data.rows.length ? "No request matches" : "No purchase requests yet"} description={data.rows.length ? "Try another word or show all requests." : data.can.create ? "Write the first request with New request." : "Requests will show here once a department asks."} />
      ) : (
        <>
          <div className="hidden overflow-hidden rounded-2xl border bg-card md:block">
            <table className="w-full text-left text-sm">
              <thead className="border-b bg-secondary/50 text-muted-foreground">
                <tr>
                  <th className="px-4 py-3 font-medium">Request</th>
                  <th className="px-4 py-3 font-medium">What is needed</th>
                  <th className="px-4 py-3 font-medium">Department</th>
                  <th className="px-4 py-3 font-medium">Estimate</th>
                  <th className="px-4 py-3 font-medium">Needed by</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className="border-b last:border-0 hover:bg-secondary/30">
                    <td className="px-4 py-3 whitespace-nowrap">
                      <Link href={`/purchase/requests/${r.id}`} className="font-medium text-primary underline-offset-2 hover:underline">
                        {r.requestNo}
                      </Link>
                    </td>
                    <td className="max-w-80 px-4 py-3">
                      <What r={r} />
                    </td>
                    <td className="px-4 py-3">{r.deptName}</td>
                    <td className="px-4 py-3 whitespace-nowrap">{r.estimatedPaise ? formatINR(r.estimatedPaise) : "-"}</td>
                    <td className="px-4 py-3 whitespace-nowrap">{r.requiredBy ? formatDate(r.requiredBy) : "-"}</td>
                    <td className="px-4 py-3">
                      <span className="inline-flex flex-wrap gap-1.5">
                        <RequestStateTag status={r.status} />
                        <UrgencyTag urgency={r.urgency} />
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="flex flex-col gap-3 md:hidden">
            {rows.map((r) => (
              <li key={r.id}>
                <Link href={`/purchase/requests/${r.id}`} className="block rounded-2xl border bg-card p-4 active:bg-secondary/40">
                  <p className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-primary">{r.requestNo}</span>
                    <RequestStateTag status={r.status} />
                    <UrgencyTag urgency={r.urgency} />
                  </p>
                  <p className="mt-1.5">
                    <What r={r} />
                  </p>
                  <p className="mt-2 text-sm text-muted-foreground">
                    {r.deptName}
                    {r.estimatedPaise ? ` · ${formatINR(r.estimatedPaise)}` : ""}
                    {r.requiredBy ? ` · needed by ${formatDate(r.requiredBy)}` : ""}
                  </p>
                  <p className="text-sm text-muted-foreground">Asked by {r.requestedByName || "-"}</p>
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}
