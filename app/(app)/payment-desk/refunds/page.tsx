import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { PageHeader } from "@/components/common/page-header";
import { MyRefundsTable } from "@/components/payadv/refund/refund-tables";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { getMyRefunds } from "@/lib/payadv/data/refunds";
import { formatRupees } from "@/lib/payadv/refund/decision";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "My Third Party Refunds" };

export default function MyRefundsPage() {
  return (
    <Suspense fallback={<Skeleton className="h-96 rounded-2xl" />}>
      <Body />
    </Suspense>
  );
}

async function Body() {
  const { email, items, count, total, canSubmit } = await getMyRefunds();
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="My Third Party Refunds"
        description={`${count} third party refund request${count === 1 ? "" : "s"} made using ${email}${count ? `, total ${formatRupees(total)}` : ""}`}
        className="mb-0 md:mb-0"
        actions={
          canSubmit ? (
            <Button asChild>
              <Link href="/payment-desk/new/refund">New Third Party Refund</Link>
            </Button>
          ) : null
        }
      />
      <MyRefundsTable items={items} email={email} />
    </div>
  );
}
