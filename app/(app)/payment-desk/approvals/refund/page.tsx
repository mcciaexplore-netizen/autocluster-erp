import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { PageHeader } from "@/components/common/page-header";
import { AuthorityRefundsTable } from "@/components/payadv/refund/refund-tables";
import { Skeleton } from "@/components/ui/skeleton";
import { getAuthorityRefunds } from "@/lib/payadv/data/refunds";
import { approvalsPath } from "@/lib/payadv/links";
import { formatRupees } from "@/lib/payadv/refund/decision";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Refund Requests" };

export default function AuthorityRefundsPage() {
  return (
    <Suspense fallback={<Skeleton className="h-96 rounded-2xl" />}>
      <Body />
    </Suspense>
  );
}

/** The original's "Refund Requests" tab of the recommending authority: refunds naming them, waiting ones first. */
async function Body() {
  const { items, count, total, waitingForMe } = await getAuthorityRefunds();
  return (
    <div className="flex flex-col gap-6">
      <Link href={approvalsPath} className="w-fit text-sm font-medium text-muted-foreground hover:text-primary">
        ← Back to Approvals
      </Link>
      <PageHeader
        title="Refund Requests"
        description={`${count} third party refund request${count === 1 ? "" : "s"} naming you as the recommending authority${count ? `, total ${formatRupees(total)}` : ""}${count ? `. ${waitingForMe} waiting for your recommendation.` : ""}`}
        className="mb-0 md:mb-0"
      />
      <AuthorityRefundsTable items={items} />
    </div>
  );
}
