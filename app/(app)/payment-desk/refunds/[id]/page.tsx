import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { PageHeader } from "@/components/common/page-header";
import { BackLink } from "@/components/payadv/finance/back-link";
import { RefundDocumentLinks, RefundPdfButtons, RefundStatusCell } from "@/components/payadv/refund/parts";
import { RefundSummary } from "@/components/payadv/refund/refund-summary";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { getRefundDetail } from "@/lib/payadv/data/refunds";
import { formatDateOnly, formatIstDate } from "@/lib/payadv/date-time";
import { financeRefundsPath, myRefundsPath, refundEditPath, refundReviewPath } from "@/lib/payadv/links";

/** Reads who is signed in (and answers 404 for a refund the person may not see), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Third Party Refund" };

export default function RefundDetailPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <Suspense fallback={<Skeleton className="h-96 rounded-2xl" />}>
      <Body params={params} />
    </Suspense>
  );
}

const decisionWord = (decision: string) => (decision === "REJECTED" ? "Rejected" : decision === "RECOMMENDED" ? "Recommended" : "Sent back");

async function Body({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const detail = await getRefundDetail(id);
  const { refund, standing, history, levels, isSubmitter, canResubmit, decideAs, pdfHref, pdfDownloadHref } = detail;
  const showReview = !!decideAs || detail.isNamedAuthority;
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-6">
      <BackLink label={isSubmitter ? "Back to My Third Party Refunds" : "Back"} fallbackHref={isSubmitter ? myRefundsPath : financeRefundsPath} />
      <PageHeader
        title={refund.serialNo}
        description={`Third party refund request dated ${formatDateOnly(refund.requestDate)}. Recommending Authority: ${detail.authorityName}.`}
        className="mb-0 md:mb-0"
        actions={
          <>
            {canResubmit ? (
              <Button asChild>
                <Link href={refundEditPath(refund.id)}>Edit and resubmit</Link>
              </Button>
            ) : null}
            {showReview ? (
              <Button asChild variant="outline">
                <Link href={refundReviewPath(refund.id)}>{decideAs ? "Review" : "Open review page"}</Link>
              </Button>
            ) : null}
          </>
        }
      />

      <section className="flex flex-col gap-2" aria-labelledby="refund-status-h">
        <h2 id="refund-status-h" className="font-title text-xl text-primary">
          Where it stands
        </h2>
        <RefundStatusCell standing={standing} editHref={canResubmit ? refundEditPath(refund.id) : null} />
        {levels.length ? (
          <ul className="mt-1 flex flex-col gap-1 text-sm">
            {levels.map((level) => (
              <li key={level.id} className="text-muted-foreground">
                <span className="font-medium text-foreground">{level.name}:</span>{" "}
                {level.decision ? `${level.decision === "APPROVED" ? "Approved" : level.decision === "REJECTED" ? "Rejected" : "Sent back"} by ${level.decidedByName} on ${formatIstDate(level.decidedAt)}${level.remarks ? `. Remarks: ${level.remarks}` : ""}` : "Waiting"}
              </li>
            ))}
          </ul>
        ) : null}
        {refund.revisionCount > 0 ? (
          <p className="text-xs text-muted-foreground">Resubmitted after being sent back (revision {refund.revisionCount}).</p>
        ) : null}
      </section>

      <RefundSummary refund={refund} />

      <section className="flex flex-col gap-2" aria-labelledby="refund-docs-h">
        <h2 id="refund-docs-h" className="font-title text-xl text-primary">
          Documents
        </h2>
        <RefundDocumentLinks documents={refund.documents} />
        <div className="mt-2">
          <RefundPdfButtons pdfHref={pdfHref} pdfDownloadHref={pdfDownloadHref} labels={["View request PDF", "Download request PDF"]} />
        </div>
      </section>

      {history.length ? (
        <section className="flex flex-col gap-2 border-t pt-6" aria-labelledby="refund-history-h">
          <h2 id="refund-history-h" className="font-title text-xl text-primary">
            Earlier decisions
          </h2>
          <ul className="flex flex-col gap-2 text-sm">
            {history.map((entry) => (
              <li key={entry.id} className="rounded-md border bg-card px-4 py-3">
                <p>
                  <strong>
                    {decisionWord(entry.decision)} by {entry.decidedByName}
                  </strong>{" "}
                  on {formatIstDate(entry.decidedAt)}.
                </p>
                {entry.remarks ? <p className="mt-1 text-muted-foreground">Remarks: {entry.remarks}</p> : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
