import type { Metadata } from "next";
import { Suspense } from "react";
import { ApprovalFormCards } from "@/components/approvals/ApprovalFormCards";
import { TableSkeleton } from "@/components/approvals/Skeletons";
import { BackLink } from "@/components/approvals/host/BackLink";
import { requirePage } from "@/lib/approvals/guard";

/** Reads who is signed in (a 404 when the module is off), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Approval Forms" };

/** "Approval Forms", the first line of the Approval System sidebar: the forms to raise a request, for everyone. */
export default function Page() {
  return (
    <Suspense fallback={<TableSkeleton />}>
      <Body />
    </Suspense>
  );
}

async function Body() {
  await requirePage();
  return (
    <div className="page-enter">
      <BackLink href="/" label="Home" />
      <h1 className="mt-1 text-2xl text-ink sm:text-3xl">Approval Forms</h1>
      <p className="mt-1 text-sm text-subtle">Raise a request with one of the forms below.</p>
      <div className="mt-8"><ApprovalFormCards /></div>
    </div>
  );
}
