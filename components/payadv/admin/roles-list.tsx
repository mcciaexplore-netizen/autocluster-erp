import { Lock, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { EmptyState } from "@/components/common/empty-state";
import type { OrgRoleRow } from "@/db/payadv/roles-writer";

const limit = (scope: string | null) => (scope === "branch" ? "One branch" : scope === "department" ? "One department" : "Whole organisation");

/** The organisation's roles: what each is for, how many people have it and how much it allows. */
export function RolesList({ roles }: { roles: OrgRoleRow[] }) {
  if (!roles.length) return <EmptyState icon={ShieldCheck} title="No roles yet" description="Make the first role, then give it to people." />;
  return (
    <>
      <ul className="flex flex-col gap-3 md:hidden">
        {roles.map((r) => (
          <li key={r.id}>
            <Link href={`/settings/payment-desk/roles/${r.id}`} className="block rounded-2xl border bg-card p-4 hover:border-primary/40">
              <span className="flex items-center gap-2 font-semibold text-primary">
                {r.name}
                {r.isSystem ? <Lock className="size-4 text-muted-foreground" aria-label="Ready-made role that can't be removed" /> : null}
              </span>
              <span className="mt-1 block text-sm text-muted-foreground">{r.description || "No description"}</span>
              <span className="mt-2 block text-xs text-muted-foreground">
                {r.peopleActive} {r.peopleActive === 1 ? "person" : "people"} · {r.permissions.length} permissions · {limit(r.dashboardScope)}
              </span>
            </Link>
          </li>
        ))}
      </ul>
      <div className="hidden overflow-x-auto rounded-2xl border bg-card md:block">
        <table className="w-full text-sm">
          <thead className="border-b text-left text-muted-foreground">
            <tr>
              <th className="px-4 py-3 font-medium">Role</th>
              <th className="px-3 py-3 font-medium">What it is for</th>
              <th className="px-3 py-3 font-medium">People</th>
              <th className="px-3 py-3 font-medium">Permissions</th>
              <th className="px-3 py-3 font-medium">Looks at</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {roles.map((r) => (
              <tr key={r.id} className="align-top hover:bg-secondary/40">
                <td className="px-4 py-3">
                  <Link href={`/settings/payment-desk/roles/${r.id}`} className="font-semibold text-primary hover:underline">
                    {r.name}
                  </Link>
                  {r.isSystem ? (
                    <span className="ml-2 inline-flex items-center gap-1 text-xs text-muted-foreground">
                      <Lock className="size-3" aria-hidden /> Always kept
                    </span>
                  ) : null}
                </td>
                <td className="max-w-md px-3 py-3 text-muted-foreground">{r.description || "-"}</td>
                <td className="px-3 py-3 tabular-nums">{r.peopleActive}</td>
                <td className="px-3 py-3 tabular-nums">{r.permissions.length}</td>
                <td className="px-3 py-3">{limit(r.dashboardScope)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
