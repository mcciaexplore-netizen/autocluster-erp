import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { PageHeader } from "@/components/common/page-header";
import { RefundForm } from "@/components/payadv/refund/refund-form";
import { Skeleton } from "@/components/ui/skeleton";
import { getRefundForEdit } from "@/lib/payadv/data/refunds";
import { formatDateOnly, formatIstDate } from "@/lib/payadv/date-time";
import { myRefundsPath } from "@/lib/payadv/links";

/** Reads who is signed in (and answers 404 for a refund that is not theirs), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Edit Third Party Refund Request" };

export default function EditRefundPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <Suspense fallback={<Skeleton className="h-96 rounded-2xl" />}>
      <Body params={params} />
    </Suspense>
  );
}

/**
 * The submitter corrects a third party refund that was sent back and resubmits the same request (same reference
 * number) to the same authority. Only the person who submitted it can open it (404 for anyone else). Once it is
 * not waiting for corrections, the page says so.
 */
async function Body({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const data = await getRefundForEdit(id);
  const { refund, standing } = data;
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-6">
      <PageHeader title="Edit Third Party Refund Request" description={`${refund.serialNo}, dated ${formatDateOnly(refund.requestDate)}`} className="mb-0 md:mb-0" />
      <Link href={myRefundsPath} className="w-fit text-sm font-medium text-muted-foreground hover:text-primary">
        ← Back to My Third Party Refunds
      </Link>
      {data.waiting ? (
        <>
          <div className="rounded-md border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            <p>
              <strong>Sent back by {standing.decidedByName}</strong> on {formatIstDate(standing.decidedAt)}.
            </p>
            <p className="mt-1">Remarks: {standing.remarks}</p>
            <p className="mt-2 text-xs">
              Correct the request below and resubmit it. It keeps the reference number {refund.serialNo} and goes back to {data.authorityName}.
            </p>
          </div>
          <RefundForm
            orgId={data.orgId}
            rules={data.rules}
            maxFileMb={Math.round(data.limits.maxFileBytes / (1024 * 1024))}
            uploadsReady={data.uploadsReady}
            today={data.today}
            edit={{
              refundId: refund.id,
              submitter: { name: refund.submittedByName, email: refund.submittedByEmail, department: refund.submittedByDepartment, branch: refund.branch, recommendingAuthority: refund.recommendingAuthority },
              values: {
                payeeName: refund.payeeName,
                payeeAddress: refund.payeeAddress ?? "",
                payeeContactPerson: refund.payeeContactPerson ?? "",
                payeeContactPhone: refund.payeeContactPhone ?? "",
                payeeEmail: refund.payeeEmail ?? "",
                payeeGstin: refund.payeeGstin ?? "",
                payeeUdyamNumber: refund.payeeUdyamNumber ?? "",
                basicAmount: Number(refund.basicAmount).toString(),
                gstAmount: Number(refund.gstAmount).toString(),
                natureOfExpenditure: refund.natureOfExpenditure,
                fromDate: refund.fromDate,
                bankName: refund.bankName ?? "",
                beneficiaryName: refund.beneficiaryName ?? "",
                bankAccountNo: refund.bankAccountNo ?? "",
                bankIfsc: refund.bankIfsc ?? "",
                enclosures: refund.enclosures ?? "",
                specialRemarks: refund.specialRemarks ?? "",
              },
              documents: refund.documents.map((document) => ({ index: document.index, type: document.type, fileName: document.fileName })),
            }}
          />
        </>
      ) : (
        <p className="rounded-md border bg-muted/40 px-4 py-3 text-sm text-foreground">
          {standing.key === "REJECTED"
            ? "This request was rejected, so it can no longer be edited."
            : standing.key === "RECOMMENDED" || standing.key === "APPROVED"
              ? "This request has been recommended, so it can no longer be edited."
              : "This request is waiting for the recommending authority, so there is nothing to correct."}
        </p>
      )}
    </div>
  );
}
