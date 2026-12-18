import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { PageHeader } from "@/components/approvals/PageHeader";
import { TableSkeleton } from "@/components/approvals/Skeletons";
import { requirePage } from "@/lib/approvals/guard";
import { listUsers } from "@/lib/approvals/host-adapter";

/** Reads who is signed in (a 404 for anyone but the Support Admin), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Watching" };

export default function Page() {
  return (
    <Suspense fallback={<TableSkeleton />}>
      <Body />
    </Suspense>
  );
}

/**
 * ERP HOST ADDITION (no original page). In the App Hub the Support Admin sets "Watching" in a section of Administrator > Users > the person
 * (src/app/(hub)/administrator/users/[id]/page.tsx). ERP has no such page and its Users screens are not touched, so the same section is
 * offered here: this page lists the people, and /settings/approvals/watching/[userId] holds the original section for one of them.
 */
async function Body() {
  await requirePage("approvals_admin");
  const people = await listUsers();
  return (
    <>
      <PageHeader
        title="Watching"
        intro="Approvals a person may view without approving them: they see these requests under All Approvals, can open, print and export them, and are told of new ones. Choose a person to set what they watch."
      />
      <div className="table-wrap max-w-3xl">
        <table>
          <thead><tr><th>Name</th><th>Email</th><th className="w-32 text-right">Watching</th></tr></thead>
          <tbody>
            {people.length === 0 && <tr><td colSpan={3} className="py-8 text-center text-sm text-subtle">No people to show.</td></tr>}
            {people.map((p) => (
              <tr key={p.id} data-testid="watching-person">
                <td className="font-semibold text-ink">{p.name}</td>
                <td className="text-muted">{p.email}</td>
                <td className="text-right"><Link href={`/settings/approvals/watching/${p.id}`} className="btn btn-ghost btn-sm">Set up</Link></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
