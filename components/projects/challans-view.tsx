"use client";

import { Printer, Truck } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { EmptyState } from "@/components/common/empty-state";
import { Button } from "@/components/ui/button";
import { challanStatusLabel } from "@/lib/projects/challan";
import { formatDate } from "@/lib/format";
import type { ChallanListRow } from "@/lib/projects-data";
import { Tag } from "./ui";

const selectCls = "h-11 w-full max-w-full rounded-xl border border-input bg-card px-3 text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

/** Every challan of every outsourced job. Challans are made on the project's page, where its items and vendor are. */
export function ChallansView({ rows }: { rows: ChallanListRow[] }) {
  const [show, setShow] = useState<"all" | "out" | "late">("all");
  const shown = useMemo(() => rows.filter((r) => (show === "out" ? r.direction === "OUT" && (r.status === "OPEN" || r.status === "PARTLY_RETURNED") : show === "late" ? r.late > 0 : true)), [rows, show]);
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end gap-3 rounded-2xl border bg-card p-4">
        <label className="flex max-w-full flex-col gap-1 text-sm font-medium">
          Show
          <select className={selectCls} value={show} onChange={(e) => setShow(e.target.value as "all" | "out" | "late")}>
            <option value="all">All challans</option>
            <option value="out">Still with a vendor</option>
            <option value="late">Late coming back</option>
          </select>
        </label>
        <p className="pb-2 text-sm text-muted-foreground">To make a challan, open the outsourced project and use Challans on its page.</p>
      </div>
      {!shown.length ? (
        <EmptyState icon={Truck} title="No challans" description={rows.length ? "No challan matches this." : "Challans appear here once an outsourced job sends items to a vendor."} />
      ) : (
        <div className="overflow-x-auto rounded-2xl border bg-card">
          <table className="w-full min-w-[48rem] text-left text-sm">
            <thead>
              <tr className="border-b bg-secondary/40 text-muted-foreground">
                <th className="p-3 font-medium">Challan</th>
                <th className="p-3 font-medium">Date</th>
                <th className="p-3 font-medium">Project</th>
                <th className="p-3 font-medium">Vendor</th>
                <th className="p-3 font-medium">Back by</th>
                <th className="p-3 font-medium">Status</th>
                <th className="p-3 font-medium" />
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.id} className="border-b last:border-0">
                  <td className="p-3 font-medium text-primary">
                    {r.direction === "OUT" ? "Out" : "In"} {r.number}
                  </td>
                  <td className="p-3 whitespace-nowrap">{formatDate(r.challanDate)}</td>
                  <td className="p-3">
                    <Link href={`/projects/${r.projectId}`} className="font-medium text-primary underline-offset-4 hover:underline">
                      {r.ref}
                    </Link>{" "}
                    <span className="text-muted-foreground">{r.company}</span>
                  </td>
                  <td className="p-3">{r.vendorName}</td>
                  <td className="p-3 whitespace-nowrap">{r.expectedReturnOn ? formatDate(r.expectedReturnOn) : "-"}</td>
                  <td className="p-3">
                    <Tag tone={r.status === "CANCELLED" ? "cancelled" : r.status === "RETURNED" || r.status === "RECEIVED" ? "ok" : "hold"}>{challanStatusLabel(r.direction, r.status)}</Tag>{" "}
                    {r.late ? <Tag tone="late">{r.late} {r.late === 1 ? "day" : "days"} late</Tag> : null}
                  </td>
                  <td className="p-3 text-right">
                    <Button asChild variant="ghost" size="sm">
                      <Link href={`/projects/challans/${r.id}`}>
                        <Printer className="size-4" aria-hidden /> Print
                      </Link>
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
