import type { Metadata } from "next";
import { Suspense } from "react";
import { TimelineScreen } from "@/components/approvals/TimelineScreen";
import { TableSkeleton } from "@/components/approvals/Skeletons";
import { notFound } from "next/navigation";
import { FULL_ACCESS_ROLES, isDgOnly } from "@/lib/approvals/approvals.manifest";
import { requirePage } from "@/lib/approvals/guard";

/** Reads who is signed in and the address's query, so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Approval Timeline" };

type Sp = Promise<Record<string, string | string[] | undefined>>;

export default function Page({ searchParams }: { searchParams: Sp }) {
  return (
    <Suspense fallback={<TableSkeleton />}>
      <Body searchParams={searchParams} />
    </Suspense>
  );
}

async function Body({ searchParams }: { searchParams: Sp }) {
  const user = await requirePage(...FULL_ACCESS_ROLES);
  if (isDgOnly(user.roles)) notFound(); // the Director General works from the Recommended Queue
  return <TimelineScreen title="Approval Timeline" intro="Follow any request, HR or expenditure, from submission to decision." search={await searchParams} user={user} path="/approvals/timeline" />;
}
