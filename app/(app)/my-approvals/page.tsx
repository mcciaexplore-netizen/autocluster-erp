import type { Metadata } from "next";
import { Suspense } from "react";
import { ListSkeleton } from "@/components/common/form-skeleton";
import { PageHeader } from "@/components/common/page-header";
import { ApprovalsView } from "@/components/flow/approvals-view";
import { getMyApprovals } from "@/lib/flow-data";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "My approvals" };

export default function MyApprovalsPage({ searchParams }: PageProps<"/my-approvals">) {
  return (
    <>
      <PageHeader title="My approvals" description="Requests waiting for you, requests you asked for, and what was decided. Every answer has a reason." />
      <Suspense fallback={<ListSkeleton />}>
        <Body searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function Body({ searchParams }: { searchParams: PageProps<"/my-approvals">["searchParams"] }) {
  const sp = await searchParams;
  const focus = Array.isArray(sp.request) ? sp.request[0] : sp.request;
  return <ApprovalsView data={await getMyApprovals(focus ?? null)} />;
}
