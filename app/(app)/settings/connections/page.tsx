import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { AreaGate } from "@/components/auth/area-gate";
import { PageHeader } from "@/components/common/page-header";
import { ConnectionsList } from "@/components/settings/connections";
import { Skeleton } from "@/components/ui/skeleton";
import { connectionRows } from "@/lib/connections";
import { mealsLinks } from "@/lib/meals";

/** Checks who is signed in and what they may see (forbidden() otherwise), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Connections" };

export default function ConnectionsPage() {
  return (
    <AreaGate perm="settings.edit" area="Connections">
      <PageHeader
        title="Connections"
        description="The outside services this ERP uses, whether each one is set up on this copy, and which modules need it. Keys are added in Vercel's environment variables, never here."
      />
      <Suspense fallback={<Skeleton className="h-96 rounded-2xl" />}>
        <Body />
      </Suspense>
    </AreaGate>
  );
}

async function Body() {
  // Read the environment at request time, never at build time. Only names and set / not set leave the server.
  await connection();
  const rows = connectionRows().map(({ key, name, purpose, modules, needs, extras, status, missing, extrasSet, without }) => ({ key, name, purpose, modules, needs, extras: extras ?? [], status, missing, extrasSet, without }));
  return <ConnectionsList rows={rows} meals={await mealsLinks()} />;
}
