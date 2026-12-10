import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { PageHeader } from "@/components/common/page-header";
import { RefundForm } from "@/components/payadv/refund/refund-form";
import { Skeleton } from "@/components/ui/skeleton";
import { getRefundFormData } from "@/lib/payadv/data/refunds";

/** Reads who is signed in and what the organisation has switched on (404 / forbidden() otherwise), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Third Party Refund Request" };

/** The original's /refund page: "Third Party Refund Request", under the organisation's own Payment Desk. */
export default function NewRefundPage() {
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-6">
      <Link href="/payment-desk" className="w-fit text-sm font-medium text-muted-foreground hover:text-primary">
        ← Back to Payment Desk
      </Link>
      <PageHeader title="Third Party Refund Request" description="Payment Desk - Finance & Accounts Department" className="mb-0 md:mb-0" />
      <Suspense fallback={<Skeleton className="h-96 rounded-2xl" />}>
        <Body />
      </Suspense>
    </div>
  );
}

async function Body() {
  const data = await getRefundFormData();
  return (
    <RefundForm
      orgId={data.orgId}
      rules={data.rules}
      maxFileMb={Math.round(data.limits.maxFileBytes / (1024 * 1024))}
      uploadsReady={data.uploadsReady}
      today={data.today}
      create={{ submitter: data.submitter, branches: data.branches, departments: data.departments, authorities: data.authorities }}
    />
  );
}
