"use client";

import { PackageCheck, Plus, Search, Siren } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { EmptyState } from "@/components/common/empty-state";
import { PageHeader } from "@/components/common/page-header";
import { fieldCls } from "@/components/projects/ui";
import { Panel } from "@/components/quotations/ui";
import { Button } from "@/components/ui/button";
import { formatDate } from "@/lib/format";
import { formatINR } from "@/lib/pricing";
import { GRN_STATUS_LABEL, GRN_STATUSES } from "@/lib/purchase/grn";
import type { GrnListRow, GrnListView } from "@/lib/purchase/views";
import { GrnStateTag } from "./chrome";

const FILTERS = [{ value: "ALL", label: "All receipts" }, ...GRN_STATUSES.map((s) => ({ value: s, label: GRN_STATUS_LABEL[s] }))];

const matches = (r: GrnListRow, filter: string, q: string) => {
  if (filter !== "ALL" && r.status !== filter) return false;
  if (!q) return true;
  const hay = `${r.grnNo} ${r.vendorName} ${r.deptName} ${r.poNo ?? ""}`.toLowerCase();
  return q.split(/\s+/).every((w) => hay.includes(w));
};

export function GrnList({ data }: { data: GrnListView }) {
  const [filter, setFilter] = useState("ALL");
  const [q, setQ] = useState("");
  const words = q.trim().toLowerCase();
  const rows = useMemo(() => data.rows.filter((r) => matches(r, filter, words)), [data.rows, filter, words]);
  return (
    <>
      <PageHeader
        title="Goods receipt"
        description="Store records what arrived against an approved purchase order. Accepting a receipt puts the accepted goods into stock. A receipt is never deleted: an accepted one is reversed with approval."
        actions={
          data.can.emergency ? (
            <Button asChild variant="outline">
              <Link href="/purchase/grn/new?emergency=1">
                <Siren aria-hidden /> Emergency receipt
              </Link>
            </Button>
          ) : null
        }
      />
      {data.can.receive && data.open.length ? (
        <Panel title={`Orders with goods still to come (${data.open.length})`} className="mb-5">
          <ul className="flex flex-col divide-y">
            {data.open.map((o) => (
              <li key={o.orderId} className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="font-medium wrap-anywhere">
                    {o.poNo}: {o.vendorName}
                  </p>
                  <p className="text-sm text-muted-foreground">
                    {o.deptName} · {o.linesOpen} of {o.linesTotal} line{o.linesTotal === 1 ? "" : "s"} still to come{o.deliveryDate ? ` · delivery by ${formatDate(o.deliveryDate)}` : ""}
                  </p>
                </div>
                <Button asChild variant="outline" className="shrink-0">
                  <Link href={`/purchase/grn/new?order=${o.orderId}`}>
                    <Plus aria-hidden /> Receive goods
                  </Link>
                </Button>
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}
      <div className="mb-4 flex flex-col gap-3 sm:flex-row">
        <label className="relative min-w-0 flex-1">
          <span className="sr-only">Search receipts</span>
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <input className={`${fieldCls} pl-9`} placeholder="Search by number, vendor, order or department" value={q} onChange={(e) => setQ(e.target.value)} maxLength={100} />
        </label>
        <label className="sm:w-60">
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
      {data.truncated ? <p className="mb-3 text-sm text-muted-foreground">Only the newest receipts are listed. Search or use the filter to narrow them down.</p> : null}
      {!rows.length ? (
        <EmptyState icon={PackageCheck} title={data.rows.length ? "No receipt matches" : "No goods receipts yet"} description={data.rows.length ? "Try another word or show all receipts." : data.can.receive ? "Start one from an order above when the goods arrive." : "Receipts will show here once Store records them."} />
      ) : (
        <>
          <div className="hidden overflow-hidden rounded-2xl border bg-card md:block">
            <table className="w-full text-left text-sm">
              <thead className="border-b bg-secondary/50 text-muted-foreground">
                <tr>
                  <th className="px-4 py-3 font-medium">Receipt</th>
                  <th className="px-4 py-3 font-medium">Order</th>
                  <th className="px-4 py-3 font-medium">Vendor</th>
                  <th className="px-4 py-3 font-medium">Received on</th>
                  <th className="px-4 py-3 font-medium">Accepted value</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className="border-b last:border-0 hover:bg-secondary/30">
                    <td className="px-4 py-3 whitespace-nowrap">
                      <Link href={`/purchase/grn/${r.id}`} className="font-medium text-primary underline-offset-2 hover:underline">
                        {r.grnNo}
                      </Link>
                      {r.emergency ? <span className="ml-2 text-muted-foreground">emergency</span> : null}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">{r.poNo ?? "-"}</td>
                    <td className="max-w-64 px-4 py-3 wrap-anywhere">{r.vendorName}</td>
                    <td className="px-4 py-3 whitespace-nowrap">{formatDate(r.receivedOn)}</td>
                    <td className="px-4 py-3 whitespace-nowrap">{formatINR(r.totalPaise)}</td>
                    <td className="px-4 py-3">
                      <GrnStateTag status={r.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="flex flex-col gap-3 md:hidden">
            {rows.map((r) => (
              <li key={r.id}>
                <Link href={`/purchase/grn/${r.id}`} className="block rounded-2xl border bg-card p-4 active:bg-secondary/40">
                  <p className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-primary">{r.grnNo}</span>
                    <GrnStateTag status={r.status} />
                    {r.emergency ? <span className="text-sm text-muted-foreground">emergency</span> : null}
                  </p>
                  <p className="mt-1 font-medium wrap-anywhere">{r.vendorName}</p>
                  <p className="mt-1 text-sm text-muted-foreground">
                    {r.poNo ? `${r.poNo} · ` : ""}
                    {formatDate(r.receivedOn)} · {formatINR(r.totalPaise)}
                  </p>
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}
