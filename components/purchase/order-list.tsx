"use client";

import { Plus, Search, ShoppingCart } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { EmptyState } from "@/components/common/empty-state";
import { PageHeader } from "@/components/common/page-header";
import { fieldCls } from "@/components/projects/ui";
import { Panel } from "@/components/quotations/ui";
import { Button } from "@/components/ui/button";
import { formatDate } from "@/lib/format";
import { formatINR } from "@/lib/pricing";
import { ORDER_STATUS_LABEL, ORDER_STATUSES } from "@/lib/purchase/orders";
import { PCS_STATUS_LABEL, isPcsStatus } from "@/lib/purchase/pcs";
import type { OrderListRow, OrderListView } from "@/lib/purchase/views";
import { OrderStateTag } from "./chrome";

const FILTERS = [{ value: "ALL", label: "All orders" }, ...ORDER_STATUSES.map((s) => ({ value: s, label: ORDER_STATUS_LABEL[s] }))];

const matches = (r: OrderListRow, filter: string, q: string) => {
  if (filter !== "ALL" && r.status !== filter) return false;
  if (!q) return true;
  const hay = `${r.poNo} ${r.vendorName} ${r.deptName} ${r.requestNo ?? ""}`.toLowerCase();
  return q.split(/\s+/).every((w) => hay.includes(w));
};

export function OrderList({ data }: { data: OrderListView }) {
  const [filter, setFilter] = useState("ALL");
  const [q, setQ] = useState("");
  const words = q.trim().toLowerCase();
  const rows = useMemo(() => data.rows.filter((r) => matches(r, filter, words)), [data.rows, filter, words]);
  return (
    <>
      <PageHeader title="Purchase orders" description="An order goes to an approved vendor, made from an approved request (and its PCS). It needs approval before it is sent." />
      {data.can.create && data.ready.length ? (
        <Panel title={`Ready for an order (${data.ready.length})`} className="mb-5">
          <ul className="flex flex-col divide-y">
            {data.ready.map((r) => (
              <li key={r.requestId} className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="font-medium wrap-anywhere">
                    {r.requestNo}: {r.title}
                  </p>
                  <p className="text-sm text-muted-foreground">
                    {r.deptName}
                    {r.estimatedPaise ? ` · ${formatINR(r.estimatedPaise)}` : ""}
                    {r.pcsNo ? ` · PCS ${r.pcsNo}${r.pcsStatus && isPcsStatus(r.pcsStatus) ? ` (${PCS_STATUS_LABEL[r.pcsStatus].toLowerCase()})` : ""}` : " · no PCS"}
                  </p>
                </div>
                <Button asChild variant="outline" className="shrink-0">
                  <Link href={`/purchase/orders/new?request=${r.requestId}`}>
                    <Plus aria-hidden /> Make an order
                  </Link>
                </Button>
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}
      <div className="mb-4 flex flex-col gap-3 sm:flex-row">
        <label className="relative min-w-0 flex-1">
          <span className="sr-only">Search orders</span>
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <input className={`${fieldCls} pl-9`} placeholder="Search by number, vendor or department" value={q} onChange={(e) => setQ(e.target.value)} maxLength={100} />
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
      {data.truncated ? <p className="mb-3 text-sm text-muted-foreground">Only the newest orders are listed. Search or use the filter to narrow them down.</p> : null}
      {!rows.length ? (
        <EmptyState icon={ShoppingCart} title={data.rows.length ? "No order matches" : "No purchase orders yet"} description={data.rows.length ? "Try another word or show all orders." : data.can.create ? "Make the first order from an approved request." : "Orders will show here once Purchase makes them."} />
      ) : (
        <>
          <div className="hidden overflow-hidden rounded-2xl border bg-card md:block">
            <table className="w-full text-left text-sm">
              <thead className="border-b bg-secondary/50 text-muted-foreground">
                <tr>
                  <th className="px-4 py-3 font-medium">Order</th>
                  <th className="px-4 py-3 font-medium">Vendor</th>
                  <th className="px-4 py-3 font-medium">Department</th>
                  <th className="px-4 py-3 font-medium">Total</th>
                  <th className="px-4 py-3 font-medium">Delivery by</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className="border-b last:border-0 hover:bg-secondary/30">
                    <td className="px-4 py-3 whitespace-nowrap">
                      <Link href={`/purchase/orders/${r.id}`} className="font-medium text-primary underline-offset-2 hover:underline">
                        {r.poNo}
                      </Link>
                      {r.version > 1 ? <span className="ml-1 text-muted-foreground">v{r.version}</span> : null}
                    </td>
                    <td className="max-w-64 px-4 py-3 wrap-anywhere">{r.vendorName}</td>
                    <td className="px-4 py-3">{r.deptName}</td>
                    <td className="px-4 py-3 whitespace-nowrap">{formatINR(r.totalPaise)}</td>
                    <td className="px-4 py-3 whitespace-nowrap">{r.deliveryDate ? formatDate(r.deliveryDate) : "-"}</td>
                    <td className="px-4 py-3">
                      <OrderStateTag status={r.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="flex flex-col gap-3 md:hidden">
            {rows.map((r) => (
              <li key={r.id}>
                <Link href={`/purchase/orders/${r.id}`} className="block rounded-2xl border bg-card p-4 active:bg-secondary/40">
                  <p className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-primary">{r.poNo}</span>
                    <OrderStateTag status={r.status} />
                  </p>
                  <p className="mt-1 font-medium wrap-anywhere">{r.vendorName}</p>
                  <p className="mt-1 text-sm text-muted-foreground">
                    {r.deptName} · {formatINR(r.totalPaise)}
                    {r.deliveryDate ? ` · delivery by ${formatDate(r.deliveryDate)}` : ""}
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
