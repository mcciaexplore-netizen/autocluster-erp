"use client";

import Link from "next/link";
import { ChipGroup, ClearFilters, SearchBox, useUrlFilters } from "@/components/common/filter-bar";
import { ActiveChip, whenIst } from "@/components/payadv/admin/shared";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { MemberRow } from "@/db/payadv/members-writer";
import { cn } from "@/lib/utils";

const ALL = "all";

function Filters({ roles }: { roles: { id: string; name: string }[] }) {
  const { params, set } = useUrlFilters();
  return (
    <div className="mb-5 flex flex-col gap-3">
      <SearchBox label="Search people" placeholder="Search by name or email" />
      <div className="flex flex-wrap items-center gap-2">
        <Select value={params.get("role") ?? ALL} onValueChange={(v) => set("role", v === ALL ? null : v)}>
          <SelectTrigger className="h-10 w-56" aria-label="Role">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>All roles</SelectItem>
            {roles.map((r) => (
              <SelectItem key={r.id} value={r.id}>
                {r.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <ClearFilters keys={["q", "role", "status"]} />
      </div>
      <ChipGroup label="Status" name="status" options={[{ value: "active", label: "Active" }, { value: "off", label: "Switched off" }]} />
    </div>
  );
}

const roleText = (r: MemberRow["roles"][number]) => (r.scopeValue ? `${r.name} · ${r.scopeValue}` : r.name);

function RoleChips({ roles }: { roles: MemberRow["roles"] }) {
  if (!roles.length) return <span className="text-muted-foreground">None</span>;
  return (
    <span className="flex flex-wrap gap-1">
      {roles.map((r) => (
        <span key={r.id} className="rounded-full border bg-secondary px-2 py-0.5 text-xs font-medium whitespace-nowrap">
          {roleText(r)}
        </span>
      ))}
    </span>
  );
}

/** The organisation's people with their roles and whether their membership is on. */
export function MembersList({ members, roles, selfMemberId, total }: { members: MemberRow[]; roles: { id: string; name: string }[]; selfMemberId: string; total: number }) {
  const href = (m: MemberRow) => `/settings/payment-desk/members/${m.memberId}`;
  return (
    <>
      <Filters roles={roles} />
      {!members.length ? (
        <p className="rounded-2xl border bg-card p-6 text-center text-muted-foreground">{total ? "Nobody matches these filters." : "No people yet. Add the first one."}</p>
      ) : (
        <>
          <ul className="flex flex-col gap-3 md:hidden">
            {members.map((m) => (
              <li key={m.memberId}>
                <Link href={href(m)} className="block rounded-2xl border bg-card p-4 hover:border-primary/40">
                  <span className="flex items-start justify-between gap-2">
                    <span className="min-w-0">
                      <span className="block font-semibold text-primary">
                        {m.name}
                        {m.memberId === selfMemberId ? <span className="ml-2 text-xs font-normal text-muted-foreground">(you)</span> : null}
                      </span>
                      <span className="block truncate text-sm text-muted-foreground">{m.email ?? "No email"}</span>
                    </span>
                    <ActiveChip active={m.isActive} />
                  </span>
                  <span className="mt-2 block">
                    <RoleChips roles={m.roles} />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
          <div className="hidden overflow-x-auto rounded-2xl border bg-card md:block">
            <table className="w-full text-sm">
              <thead className="border-b text-left text-muted-foreground">
                <tr>
                  <th className="px-4 py-3 font-medium">Name</th>
                  <th className="px-3 py-3 font-medium">Email</th>
                  <th className="px-3 py-3 font-medium">Roles</th>
                  <th className="px-3 py-3 font-medium">Staff roster</th>
                  <th className="px-3 py-3 font-medium">Status</th>
                  <th className="px-3 py-3 font-medium">Last sign-in</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {members.map((m) => (
                  <tr key={m.memberId} className={cn("hover:bg-secondary/40", !m.isActive && "text-muted-foreground")}>
                    <td className="px-4 py-3">
                      <Link href={href(m)} className="font-semibold text-primary hover:underline">
                        {m.name}
                      </Link>
                      {m.memberId === selfMemberId ? <span className="ml-2 text-xs text-muted-foreground">(you)</span> : null}
                    </td>
                    <td className="px-3 py-3">{m.email ?? "-"}</td>
                    <td className="px-3 py-3">
                      <RoleChips roles={m.roles} />
                    </td>
                    <td className="px-3 py-3">{m.employeeName ?? "-"}</td>
                    <td className="px-3 py-3">
                      <ActiveChip active={m.isActive} />
                    </td>
                    <td className="px-3 py-3 text-muted-foreground tabular-nums">{m.lastSignInAt ? whenIst.format(new Date(m.lastSignInAt)) : "Never"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </>
  );
}
