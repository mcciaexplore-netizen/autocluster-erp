import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { getRefundSubmitted } from "@/lib/payadv/data/refunds";
import { myRefundsPath } from "@/lib/payadv/links";
import { formatAmount } from "@/lib/payadv/refund/decision";

/** Reads who is signed in (and answers 404 for a refund that is not theirs), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Third party refund request submitted" };

export default function RefundSubmittedPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ resubmitted?: string }> }) {
  return (
    <Suspense fallback={<Skeleton className="mx-auto h-72 max-w-2xl rounded-2xl" />}>
      <Body params={params} searchParams={searchParams} />
    </Suspense>
  );
}

/** The confirmation after a refund was submitted or resubmitted (same reference): the submitter's own refund only. */
async function Body({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ resubmitted?: string }> }) {
  const { id } = await params;
  const refund = await getRefundSubmitted(id);
  // Shown after a sent-back refund is corrected and resubmitted (same reference).
  const resubmitted = (await searchParams)?.resubmitted === "1";
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-8 py-10">
      <section className="space-y-4 text-center">
        <p className="text-sm font-medium text-success">{resubmitted ? "Third party refund request resubmitted" : "Third party refund request submitted"}</p>
        <h1 className="font-title text-4xl text-primary">{refund.serialNo}</h1>
        <p className="text-muted-foreground">Your third party refund request for ₹ {formatAmount(refund.totalAmount)} was saved. Keep this reference for any follow-up.</p>
        <p className="text-sm text-muted-foreground">
          It has gone to <strong>{refund.authorityName}</strong> for recommendation. You will be emailed their decision, and you can follow it under My Third Party Refunds.
        </p>
      </section>
      <div className="flex flex-wrap justify-center gap-3">
        <a href={refund.pdfHref} target="_blank" rel="noreferrer" className="rounded-md bg-primary px-6 py-3 text-base font-medium text-primary-foreground shadow-sm transition hover:bg-primary/90">
          Open printable request
        </a>
        <a href={refund.pdfDownloadHref} download className="rounded-md border border-primary px-6 py-3 text-base font-medium text-primary hover:bg-primary/5">
          Download PDF
        </a>
        <Link href={myRefundsPath} className="rounded-md border border-primary px-6 py-3 text-base font-medium text-primary hover:bg-primary/5">
          View my third party refunds
        </Link>
        <Link href="/payment-desk/new/refund" className="rounded-md border border-primary px-6 py-3 text-base font-medium text-primary hover:bg-primary/5">
          Submit another third party refund
        </Link>
      </div>
    </div>
  );
}
