import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { PageHeader } from "@/components/common/page-header";
import { RefundDecisionActions } from "@/components/payadv/refund/decision-actions";
import { RefundDocumentLinks, RefundPdfButtons } from "@/components/payadv/refund/parts";
import { RefundSummary } from "@/components/payadv/refund/refund-summary";
import { Skeleton } from "@/components/ui/skeleton";
import { getAuthorityRefundReview } from "@/lib/payadv/data/refunds";
import { formatDateOnly, formatIstDate } from "@/lib/payadv/date-time";

/** Reads who is signed in (and answers 404 for a refund that does not name the person), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Review Third Party Refund" };

export default function ReviewRefundPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <Suspense fallback={<Skeleton className="h-96 rounded-2xl" />}>
      <Body params={params} />
    </Suspense>
  );
}

/**
 * The page a recommending authority opens to review one refund that names them: everything on the request, its
 * documents, and (while it is still waiting for them) the Recommend / Send back / Reject buttons. Only the authority
 * named on the refund (or an assigned approver of one of its levels) can open it; anyone else gets a 404.
 */
async function Body({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const detail = await getAuthorityRefundReview(id);
  const { refund, standing, decideAs, levels } = detail;
  const waiting = standing.key === "WAITING" || standing.key === "WAITING_LEVEL";
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-6">
      <Link href="/payment-desk/approvals/refund" className="w-fit text-sm font-medium text-muted-foreground hover:text-primary">
        ← Back to Refund Requests
      </Link>
      <PageHeader
        title={refund.serialNo}
        description={`Third party refund request dated ${formatDateOnly(refund.requestDate)}. ${detail.isNamedAuthority ? "You are named as the Recommending Authority." : `You are an approver of ${standing.waitingOn?.name ?? "this request"}.`}`}
        className="mb-0 md:mb-0"
      />

      <RefundSummary refund={refund} />

      <section className="flex flex-col gap-2" aria-labelledby="refund-docs-h">
        <h2 id="refund-docs-h" className="font-title text-xl text-primary">
          Documents
        </h2>
        <RefundDocumentLinks documents={refund.documents} />
        <div className="mt-2">
          <RefundPdfButtons pdfHref={detail.pdfHref} pdfDownloadHref={detail.pdfDownloadHref} labels={["View request PDF", "Download request PDF"]} />
        </div>
      </section>

      <section className="flex flex-col gap-3 border-t pt-6" aria-labelledby="refund-decision-h">
        <h2 id="refund-decision-h" className="font-title text-xl text-primary">
          Your decision
        </h2>
        {waiting && detail.lastResubmission ? (
          <div className="max-w-xl rounded border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
            <strong>Resubmitted after being sent back (revision {detail.resubmissions})</strong> on {formatIstDate(detail.lastResubmission.at)}.
            {detail.lastResubmission.previousRemarks ? <div className="mt-1">Previous remarks: {detail.lastResubmission.previousRemarks}</div> : null}
          </div>
        ) : null}
        {waiting ? (
          decideAs ? (
            <RefundDecisionActions refundId={refund.id} level={decideAs.as === "LEVEL" ? decideAs.stageName : undefined} />
          ) : (
            <p className="rounded-md bg-muted px-4 py-3 text-sm text-muted-foreground">{standing.label}.</p>
          )
        ) : standing.key === "RECOMMENDED" ? (
          <p className="rounded-md bg-green-50 px-4 py-3 text-sm text-green-800">
            Recommended by {standing.decidedByName} on {formatIstDate(standing.decidedAt)}. The request has gone to Finance.
          </p>
        ) : standing.key === "APPROVED" ? (
          <p className="rounded-md bg-green-50 px-4 py-3 text-sm text-green-800">
            {standing.label}. The request has gone to Finance.
          </p>
        ) : standing.key === "REJECTED" ? (
          <div className="rounded-md bg-red-50 px-4 py-3 text-sm text-red-900">
            <p>
              Rejected by {standing.decidedByName}
              {standing.byLevel ? ` (${standing.byLevel})` : ""} on {formatIstDate(standing.decidedAt)}. This is final.
            </p>
            <p className="mt-1">Reason: {standing.remarks}</p>
          </div>
        ) : (
          <div className="rounded-md bg-amber-50 px-4 py-3 text-sm text-amber-900">
            <p>
              Sent back by {standing.decidedByName}
              {standing.byLevel ? ` (${standing.byLevel})` : ""} on {formatIstDate(standing.decidedAt)}. Waiting for the submitter to correct and resubmit it.
            </p>
            <p className="mt-1">Remarks: {standing.remarks}</p>
          </div>
        )}
        {standing.key === "WAITING_LEVEL" && standing.decidedByName ? (
          <p className="text-xs text-muted-foreground">
            Recommended by {standing.decidedByName} on {formatIstDate(standing.decidedAt)}.
          </p>
        ) : null}
        {levels.length ? (
          <ul className="flex flex-col gap-1 text-sm text-muted-foreground">
            {levels.map((level) => (
              <li key={level.id}>
                <span className="font-medium text-foreground">{level.name}:</span>{" "}
                {level.decision ? `${level.decision === "APPROVED" ? "Approved" : level.decision === "REJECTED" ? "Rejected" : "Sent back"} by ${level.decidedByName} on ${formatIstDate(level.decidedAt)}` : "Waiting"}
              </li>
            ))}
          </ul>
        ) : null}
      </section>
    </div>
  );
}
