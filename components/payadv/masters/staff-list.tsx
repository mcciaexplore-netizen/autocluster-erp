"use client";

import Link from "next/link";
import { ActiveToggle, StatusPill } from "@/components/payadv/masters/active-toggle";
import { ClearListFilters, ListSearch, ListSelect, Pager, StatusChips } from "@/components/payadv/masters/list-filters";
import { setStaffActiveAction } from "@/lib/payadv/actions/staff";
import type { NamedOption, StaffRow } from "@/lib/payadv/data/staff";
import { cn } from "@/lib/utils";

export function StaffList({
  rows,
  total,
  page,
  totalPages,
  filters,
  departments,
  branches,
}: {
  rows: StaffRow[];
  total: number;
  page: number;
  totalPages: number;
  filters: { q: string; department: string; branch: string; status: string };
  departments: NamedOption[];
  branches: NamedOption[];
}) {
  const toggle = (id: string) => (isActive: boolean, force: boolean) => setStaffActiveAction(id, isActive, force);
  return (
    <>
      <div className="mb-5 flex flex-col gap-3">
        <ListSearch label="Search staff" placeholder="Search by name or email" />
        <div className="flex flex-wrap items-center gap-2">
          <ListSelect label="Department" name="department" allLabel="All departments" options={departments} />
          <ListSelect label="Branch" name="branch" allLabel="All branches" options={branches} />
          <ClearListFilters keys={["q", "department", "branch", "status"]} />
        </div>
        <StatusChips />
      </div>

      {!rows.length ? (
        <p className="rounded-2xl border bg-card p-6 text-center text-muted-foreground">{filters.q || filters.department || filters.branch || filters.status ? "Nobody matches these filters." : "No staff members yet."}</p>
      ) : (
        <>
          {/* Phones: cards */}
          <ul className="flex flex-col gap-3 md:hidden">
            {rows.map((s) => (
              <li key={s.id} className="rounded-2xl border bg-card p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <Link href={`/payment-desk/staff/${s.id}`} className="block font-semibold text-primary hover:underline">
                      {s.fullName}
                    </Link>
                    <span className="block truncate text-sm text-muted-foreground">{s.email ?? "No email"}</span>
                  </div>
                  <StatusPill isActive={s.isActive} />
                </div>
                <p className="mt-2 text-sm text-muted-foreground">{[s.designation, s.department, s.branch].filter(Boolean).join(" · ") || "No department or branch yet"}</p>
                <p className="mt-1 text-sm">{s.authorities.join(", ") || <span className="text-muted-foreground">No recommending authority</span>}</p>
                <div className="mt-3 flex gap-4 text-sm">
                  <Link href={`/payment-desk/staff/${s.id}`} className="font-medium text-primary hover:underline">
                    Edit
                  </Link>
                  {s.erpUser ? <span className="text-xs text-muted-foreground">ERP user</span> : <ActiveToggle isActive={s.isActive} what="staff member" change={toggle(s.id)} />}
                </div>
              </li>
            ))}
          </ul>
          {/* Desktop: table */}
          <div className="hidden overflow-x-auto rounded-2xl border bg-card md:block">
            <table className="w-full text-sm">
              <thead className="border-b text-left text-muted-foreground">
                <tr>
                  <th className="px-4 py-3 font-medium">Name</th>
                  <th className="px-3 py-3 font-medium">Department</th>
                  <th className="px-3 py-3 font-medium">Branch</th>
                  <th className="px-3 py-3 font-medium">Reporting manager</th>
                  <th className="px-3 py-3 font-medium">Recommending Authorities</th>
                  <th className="px-3 py-3 font-medium">Status</th>
                  <th className="px-3 py-3 font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {rows.map((s) => (
                  <tr key={s.id} className={cn("hover:bg-secondary/40", !s.isActive && "text-muted-foreground")}>
                    <td className="px-4 py-3">
                      <Link href={`/payment-desk/staff/${s.id}`} className="font-semibold text-primary hover:underline">
                        {s.fullName}
                      </Link>
                      <span className="block text-xs text-muted-foreground">{[s.designation, s.email].filter(Boolean).join(" · ")}</span>
                    </td>
                    <td className="px-3 py-3">{s.department ?? "-"}</td>
                    <td className="px-3 py-3">{s.branch ?? "-"}</td>
                    <td className="px-3 py-3">{s.reportingManager ?? "-"}</td>
                    <td className="px-3 py-3">{s.authorities.join(", ") || <span className="text-muted-foreground">None assigned</span>}</td>
                    <td className="px-3 py-3">
                      <StatusPill isActive={s.isActive} />
                    </td>
                    <td className="px-3 py-3 whitespace-nowrap">
                      <Link href={`/payment-desk/staff/${s.id}`} className="mr-4 font-medium text-primary hover:underline">
                        Edit
                      </Link>
                      {s.erpUser ? <span className="text-xs text-muted-foreground">ERP user</span> : <ActiveToggle isActive={s.isActive} what="staff member" change={toggle(s.id)} />}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pager basePath="/payment-desk/staff" filters={{ q: filters.q, department: filters.department, branch: filters.branch, status: filters.status }} page={page} totalPages={totalPages} total={total} noun={total === 1 ? "person" : "people"} />
        </>
      )}
    </>
  );
}
