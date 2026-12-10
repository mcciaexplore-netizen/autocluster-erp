import type { Metadata } from "next";
import { Plus } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";
import { PageHeader } from "@/components/common/page-header";
import { MembersList } from "@/components/payadv/admin/members-list";
import { BackLink } from "@/components/payadv/admin/shared";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { memberFiltersFromParams } from "@/lib/payadv/admin/member-filters";
import { getMembersPage } from "@/lib/payadv/data/admin";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "People" };

type Sp = Promise<Record<string, string | string[] | undefined>>;

export default function MembersPage({ searchParams }: { searchParams: Sp }) {
  return (
    <div>
      <BackLink href="/settings/payment-desk">Payment Desk set-up</BackLink>
      <PageHeader
        title="People"
        description="Everyone who can sign in to your organisation's Payment Desk, and what each person can do."
        actions={
          <Button asChild size="lg">
            <Link href="/settings/payment-desk/members/new">
              <Plus aria-hidden /> Add person
            </Link>
          </Button>
        }
      />
      <Suspense fallback={<Skeleton className="h-96 rounded-2xl" />}>
        <Body searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Body({ searchParams }: { searchParams: Sp }) {
  const data = await getMembersPage(memberFiltersFromParams(await searchParams));
  return <MembersList members={data.members} roles={data.roles} selfMemberId={data.selfMemberId} total={data.total} />;
}
