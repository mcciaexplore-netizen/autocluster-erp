import { Landmark } from "lucide-react";
import Link from "next/link";
import { ActiveChip } from "@/components/payadv/admin/shared";
import { EmptyState } from "@/components/common/empty-state";
import type { OrganizationRow } from "@/db/payadv/platform-writer";

/** Every organisation: name, short code, how many people can use it, and whether it is switched on. Counts only. */
export function OrgList({ orgs }: { orgs: OrganizationRow[] }) {
  if (!orgs.length) return <EmptyState icon={Landmark} title="No organisations yet" description="Add the first organisation and its administrator. They can then set everything else up themselves." />;
  return (
    <>
      <ul className="flex flex-col gap-3 md:hidden">
        {orgs.map((o) => (
          <li key={o.id}>
            <Link href={`/payment-desk/platform/${o.id}`} className="block rounded-2xl border bg-card p-4 hover:border-primary/40">
              <span className="flex items-start justify-between gap-2">
                <span className="min-w-0">
                  <span className="block font-semibold text-primary">{o.name}</span>
                  <span className="block text-sm text-muted-foreground">
                    {o.code} · {o.people} {o.people === 1 ? "person" : "people"}
                  </span>
                </span>
                <ActiveChip active={o.isActive} on="On" off="Switched off" />
              </span>
            </Link>
          </li>
        ))}
      </ul>
      <div className="hidden overflow-x-auto rounded-2xl border bg-card md:block">
        <table className="w-full text-sm">
          <thead className="border-b text-left text-muted-foreground">
            <tr>
              <th className="px-4 py-3 font-medium">Organisation</th>
              <th className="px-3 py-3 font-medium">Short code</th>
              <th className="px-3 py-3 font-medium">People</th>
              <th className="px-3 py-3 font-medium">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {orgs.map((o) => (
              <tr key={o.id} className={o.isActive ? "hover:bg-secondary/40" : "text-muted-foreground hover:bg-secondary/40"}>
                <td className="px-4 py-3">
                  <Link href={`/payment-desk/platform/${o.id}`} className="font-semibold text-primary hover:underline">
                    {o.name}
                  </Link>
                </td>
                <td className="px-3 py-3 font-mono">{o.code}</td>
                <td className="px-3 py-3 tabular-nums">{o.people}</td>
                <td className="px-3 py-3">
                  <ActiveChip active={o.isActive} on="On" off="Switched off" />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
