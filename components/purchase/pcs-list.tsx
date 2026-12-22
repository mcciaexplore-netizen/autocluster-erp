"use client";

import { Scale, Search } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { EmptyState } from "@/components/common/empty-state";
import { PageHeader } from "@/components/common/page-header";
import { fieldCls, Tag } from "@/components/projects/ui";
import { isPcsStatus, PCS_STATUS_LABEL } from "@/lib/purchase/pcs";
import { formatINR } from "@/lib/pricing";
import type { PcsListRow, PcsListView } from "@/lib/purchase/views";
import { RequestStateTag } from "./chrome";

const PCS_TONE = { DRAFT: "plain", ASKED: "soon", APPROVED: "ok", REJECTED: "late" } as const;

function PcsTag({ r }: { r: PcsListRow }) {
  if (!r.pcsNo || !r.pcsStatus) return <span className="text-muted-foreground">No PCS yet</span>;
  const tone = isPcsStatus(r.pcsStatus) ? PCS_TONE[r.pcsStatus] : "plain";
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <span className="whitespace-nowrap">{r.pcsNo}</span>
      <Tag tone={tone}>{isPcsStatus(r.pcsStatus) ? PCS_STATUS_LABEL[r.pcsStatus] : r.pcsStatus}</Tag>
    </span>
  );
}

export function PcsList({ data }: { data: PcsListView }) {
  const [q, setQ] = useState("");
  const words = q.trim().toLowerCase();
  const rows = useMemo(() => data.rows.filter((r) => !words || words.split(/\s+/).every((w) => `${r.requestNo} ${r.title} ${r.deptName} ${r.pcsNo ?? ""}`.toLowerCase().includes(w))), [data.rows, words]);
  return (
    <>
      <PageHeader title="Quotations and PCS" description="For each approved request, record what vendors quoted and compare them side by side in a price comparison statement (PCS)." />
      <label className="relative mb-4 block">
        <span className="sr-only">Search requests</span>
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
        <input className={`${fieldCls} pl-9`} placeholder="Search by request number, what is needed, department or PCS number" value={q} onChange={(e) => setQ(e.target.value)} maxLength={100} />
      </label>
      {data.truncated ? <p className="mb-3 text-sm text-muted-foreground">Only the newest requests are listed. Search to narrow them down.</p> : null}
      {!rows.length ? (
        <EmptyState icon={Scale} title={data.rows.length ? "No request matches" : "No approved requests yet"} description={data.rows.length ? "Try another word." : "Once a purchase request is approved, it shows here for quotations."} />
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
                  <th className="px-4 py-3 font-medium">Quotations</th>
                  <th className="px-4 py-3 font-medium">PCS</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.requestId} className="border-b last:border-0 hover:bg-secondary/30">
                    <td className="px-4 py-3 whitespace-nowrap">
                      <Link href={`/purchase/quotations/${r.requestId}`} className="font-medium text-primary underline-offset-2 hover:underline">
                        {r.requestNo}
                      </Link>
                    </td>
                    <td className="max-w-72 px-4 py-3 wrap-anywhere">
                      {r.title} {r.status === "CONVERTED" ? <RequestStateTag status={r.status} /> : null}
                    </td>
                    <td className="px-4 py-3">{r.deptName}</td>
                    <td className="px-4 py-3 whitespace-nowrap">{r.estimatedPaise ? formatINR(r.estimatedPaise) : "-"}</td>
                    <td className="px-4 py-3">{r.quoteCount}</td>
                    <td className="px-4 py-3">
                      <PcsTag r={r} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="flex flex-col gap-3 md:hidden">
            {rows.map((r) => (
              <li key={r.requestId}>
                <Link href={`/purchase/quotations/${r.requestId}`} className="block rounded-2xl border bg-card p-4 active:bg-secondary/40">
                  <p className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-primary">{r.requestNo}</span>
                    {r.status === "CONVERTED" ? <RequestStateTag status={r.status} /> : null}
                  </p>
                  <p className="mt-1 font-medium wrap-anywhere">{r.title}</p>
                  <p className="mt-1 text-sm text-muted-foreground">
                    {r.deptName}
                    {r.estimatedPaise ? ` · ${formatINR(r.estimatedPaise)}` : ""} · {r.quoteCount} quotation{r.quoteCount === 1 ? "" : "s"}
                  </p>
                  <p className="mt-1 text-sm">
                    <PcsTag r={r} />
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
