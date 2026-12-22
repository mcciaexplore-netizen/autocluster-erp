"use client";

import { Plus, Search, Store } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { EmptyState } from "@/components/common/empty-state";
import { PageHeader } from "@/components/common/page-header";
import { fieldCls } from "@/components/projects/ui";
import { Button } from "@/components/ui/button";
import { VENDOR_STATE_LABEL, type VendorState } from "@/lib/purchase/vendors";
import type { VendorListView, VendorRow } from "@/lib/purchase/views";
import { formatDate } from "@/lib/format";
import { VendorStateTag } from "./chrome";

const FILTERS: { value: string; label: string }[] = [
  { value: "ALL", label: "All vendors" },
  { value: "APPROVED", label: VENDOR_STATE_LABEL.APPROVED },
  { value: "ASKED", label: VENDOR_STATE_LABEL.ASKED },
  { value: "DRAFT", label: VENDOR_STATE_LABEL.DRAFT },
  { value: "REJECTED", label: VENDOR_STATE_LABEL.REJECTED },
  { value: "NONE", label: VENDOR_STATE_LABEL.NONE },
  { value: "INACTIVE", label: "Inactive" },
];

const matches = (r: VendorRow, filter: string, q: string) => {
  if (filter === "INACTIVE" ? r.isActive : filter !== "ALL" && (r.state as VendorState) !== filter) return false;
  if (!q) return true;
  const hay = `${r.name} ${r.services.join(" ")} ${r.email ?? ""} ${r.phone ?? ""}`.toLowerCase();
  return q.split(/\s+/).every((w) => hay.includes(w));
};

function Services({ list }: { list: string[] }) {
  if (!list.length) return <span className="text-muted-foreground">None listed</span>;
  const shown = list.slice(0, 3).join(", ");
  return <span className="wrap-anywhere">{shown}{list.length > 3 ? ` and ${list.length - 3} more` : ""}</span>;
}

export function VendorList({ data }: { data: VendorListView }) {
  const [filter, setFilter] = useState("ALL");
  const [q, setQ] = useState("");
  const words = q.trim().toLowerCase();
  const rows = useMemo(() => data.rows.filter((r) => matches(r, filter, words)), [data.rows, filter, words]);
  return (
    <>
      <PageHeader
        title="Vendors"
        description="One list of vendors. An order can go only to a vendor whose registration is approved."
        actions={
          data.can.edit ? (
            <Button asChild>
              <Link href="/purchase/vendors/new">
                <Plus aria-hidden /> Add a vendor
              </Link>
            </Button>
          ) : null
        }
      />
      <div className="mb-4 flex flex-col gap-3 sm:flex-row">
        <label className="relative min-w-0 flex-1">
          <span className="sr-only">Search vendors</span>
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <input className={`${fieldCls} pl-9`} placeholder="Search by name or service" value={q} onChange={(e) => setQ(e.target.value)} maxLength={100} />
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
      {!rows.length ? (
        <EmptyState icon={Store} title={data.rows.length ? "No vendor matches" : "No vendors yet"} description={data.rows.length ? "Try another word or show all vendors." : "Add the first vendor to start the registration."} />
      ) : (
        <>
          <div className="hidden overflow-hidden rounded-2xl border bg-card md:block">
            <table className="w-full text-left text-sm">
              <thead className="border-b bg-secondary/50 text-muted-foreground">
                <tr>
                  <th className="px-4 py-3 font-medium">Vendor</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 font-medium">Services</th>
                  <th className="px-4 py-3 font-medium">Post-audit score</th>
                  <th className="px-4 py-3 font-medium">Agreement</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className="border-b last:border-0 hover:bg-secondary/30">
                    <td className="max-w-64 px-4 py-3">
                      <Link href={`/purchase/vendors/${r.id}`} className="font-medium text-primary underline-offset-2 wrap-anywhere hover:underline">
                        {r.name}
                      </Link>
                    </td>
                    <td className="px-4 py-3">
                      <VendorStateTag state={r.state} active={r.isActive} />
                    </td>
                    <td className="max-w-72 px-4 py-3">
                      <Services list={r.services} />
                    </td>
                    <td className="px-4 py-3">{r.postAuditScore ?? "-"}</td>
                    <td className="px-4 py-3">{r.agreementSignedOn ? `Signed ${formatDate(r.agreementSignedOn)}` : r.hasAgreement ? "File kept" : "-"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="flex flex-col gap-3 md:hidden">
            {rows.map((r) => (
              <li key={r.id}>
                <Link href={`/purchase/vendors/${r.id}`} className="block rounded-2xl border bg-card p-4 active:bg-secondary/40">
                  <p className="font-semibold text-primary wrap-anywhere">{r.name}</p>
                  <div className="mt-1.5">
                    <VendorStateTag state={r.state} active={r.isActive} />
                  </div>
                  <p className="mt-2 text-sm">
                    <Services list={r.services} />
                  </p>
                  {r.postAuditScore ? <p className="mt-1 text-sm text-muted-foreground">Post-audit score {r.postAuditScore}</p> : null}
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}
