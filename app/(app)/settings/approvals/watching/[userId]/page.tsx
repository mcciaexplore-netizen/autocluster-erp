import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/approvals/PageHeader";
import { TableSkeleton } from "@/components/approvals/Skeletons";
import { WatchingRules } from "@/components/approvals/WatchingRules";
import { requirePage } from "@/lib/approvals/guard";
import { getDirectoryUsers, listUsers } from "@/lib/approvals/host-adapter";
import { idSchema } from "@/lib/approvals/validation";
import { listRulesOf, watchableCategories } from "@/lib/approvals/watchers";

/** Reads who is signed in and the person's rules, so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Watching" };

type Params = Promise<{ userId: string }>;

export default function Page({ params }: { params: Params }) {
  return (
    <Suspense fallback={<TableSkeleton />}>
      <Body params={params} />
    </Suspense>
  );
}

/**
 * ERP HOST ADDITION (no original page): the "Watching" section of the App Hub's Administrator > Users > <person> page, for the Support Admin
 * (the hub showed it only when the viewer was the Support Admin). Same calls and props as there: listRulesOf, watchableCategories, listUsers
 * (everyone but the person themself is offered in "Add user"). The person's name comes from the directory, as the hub's profile did.
 */
async function Body({ params }: { params: Params }) {
  await requirePage("approvals_admin");
  const { userId } = await params;
  if (!idSchema.safeParse(userId).success) notFound();
  const [person] = await getDirectoryUsers([userId]);
  if (!person) notFound();
  const [rules, categories, people] = await Promise.all([listRulesOf(userId), watchableCategories(), listUsers()]);
  return (
    <>
      <PageHeader title={person.name} intro={person.email} actions={<Link href="/settings/approvals/watching" className="btn btn-ghost btn-sm">All people</Link>} />
      <WatchingRules
        userId={userId}
        personName={person.name}
        rules={rules}
        categories={categories}
        people={people.filter((p) => p.id !== userId).map((p) => ({ id: p.id, name: p.name, email: p.email }))}
      />
    </>
  );
}
