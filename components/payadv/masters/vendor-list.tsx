"use client";

import Link from "next/link";
import { ActiveToggle, StatusPill } from "@/components/payadv/masters/active-toggle";
import { ClearListFilters, ListSearch, Pager, StatusChips } from "@/components/payadv/masters/list-filters";
import { setVendorActiveAction } from "@/lib/payadv/actions/vendors";
import type { VendorRow } from "@/lib/payadv/data/vendors";
import { cn } from "@/lib/utils";

/** The vendor master list: search, status filter, 25 per page. Vendors are only ever switched off, never deleted. */
export function VendorList({ rows, total, page, totalPages, q, status }: { rows: VendorRow[]; total: number; page: number; totalPages: number; q: string; status: string }) {
  const toggle = (id: string) => async (isActive: boolean) => setVendorActiveAction(id, isActive);
  return (
    <>
      <div className="mb-5 flex flex-col gap-3">
        <ListSearch label="Search vendors" placeholder="Search by company name or GSTIN" />
        <div className="flex flex-wrap items-center gap-2">
          <StatusChips />
          <ClearListFilters keys={["q", "status"]} />
        </div>
      </div>
      {!rows.length ? (
        <p className="rounded-2xl border bg-card p-6 text-center text-muted-foreground">{q || status ? "No vendors found." : "No vendors yet."}</p>
      ) : (
        <>
          <ul className="flex flex-col gap-3 md:hidden">
            {rows.map((v) => (
              <li key={v.id} className="rounded-2xl border bg-card p-4">
                <div className="flex items-start justify-between gap-2">
                  <Link href={`/payment-desk/vendors/${v.id}`} className="font-semibold text-primary hover:underline">
                    {v.companyName}
                  </Link>
                  <StatusPill isActive={v.isActive} />
                </div>
                <p className="mt-1 text-sm text-muted-foreground">{[v.contactPerson, v.gstin, v.isMsme ? "MSME" : null].filter(Boolean).join(" · ") || "No details yet"}</p>
                <div className="mt-3 flex gap-4 text-sm">
                  <Link href={`/payment-desk/vendors/${v.id}`} className="font-medium text-primary hover:underline">
                    Edit
                  </Link>
                  <ActiveToggle isActive={v.isActive} what="vendor" change={toggle(v.id)} />
                </div>
              </li>
            ))}
          </ul>
          <div className="hidden overflow-x-auto rounded-2xl border bg-card md:block">
            <table className="w-full text-sm">
              <thead className="border-b text-left text-muted-foreground">
                <tr>
                  <th className="px-4 py-3 font-medium">Company</th>
                  <th className="px-3 py-3 font-medium">Contact</th>
                  <th className="px-3 py-3 font-medium">GSTIN</th>
                  <th className="px-3 py-3 font-medium">MSME</th>
                  <th className="px-3 py-3 font-medium">Status</th>
                  <th className="px-3 py-3 font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {rows.map((v) => (
                  <tr key={v.id} className={cn("hover:bg-secondary/40", !v.isActive && "text-muted-foreground")}>
                    <td className="px-4 py-3">
                      <Link href={`/payment-desk/vendors/${v.id}`} className="font-semibold text-primary hover:underline">
                        {v.companyName}
                      </Link>
                    </td>
                    <td className="px-3 py-3">{v.contactPerson ?? "-"}</td>
                    <td className="px-3 py-3 tabular-nums">{v.gstin ?? "-"}</td>
                    <td className="px-3 py-3">{v.isMsme ? "Yes" : "No"}</td>
                    <td className="px-3 py-3">
                      <StatusPill isActive={v.isActive} />
                    </td>
                    <td className="px-3 py-3 whitespace-nowrap">
                      <Link href={`/payment-desk/vendors/${v.id}`} className="mr-4 font-medium text-primary hover:underline">
                        Edit
                      </Link>
                      <ActiveToggle isActive={v.isActive} what="vendor" change={toggle(v.id)} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pager basePath="/payment-desk/vendors" filters={{ q, status }} page={page} totalPages={totalPages} total={total} noun={total === 1 ? "vendor" : "vendors"} />
        </>
      )}
    </>
  );
}
