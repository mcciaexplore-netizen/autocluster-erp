import type { Metadata } from "next";
import { Suspense } from "react";
import { ReimbursementsView } from "@/components/payadv/reimbursements/reimbursements-view";
import { Skeleton } from "@/components/ui/skeleton";
import { getReimbursementsPage } from "@/lib/payadv/data/reimbursements";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Staff Reimbursements" };

type Sp = Promise<Record<string, string | string[] | undefined>>;

/**
 * Every Reimbursement for Finance, in the same stage tabs as the Finance dashboard. A reimbursement is an
 * ordinary request (Cash behaves like a Cash Voucher, Online like a Payment Advice), so every action stays
 * on its own Finance page, which each row opens. Like the dashboard, the default Mode follows the person's
 * role: Cash admins start on Cash, Payment Advice admins on Online; anyone can switch.
 */
export default function ReimbursementsPage({ searchParams }: { searchParams: Sp }) {
  return (
    <Suspense fallback={<Skeleton className="h-96 rounded-2xl" />}>
      <Body searchParams={searchParams} />
    </Suspense>
  );
}

async function Body({ searchParams }: { searchParams: Sp }) {
  const sp = await searchParams;
  const data = await getReimbursementsPage(sp);
  return <ReimbursementsView sp={sp} data={data} />;
}
