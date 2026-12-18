import type { Metadata } from "next";
import { Suspense } from "react";
import { AdviceActions } from "@/components/payadv/finance/advice-actions";
import { BackLink } from "@/components/payadv/finance/back-link";
import { SentBackIndicators, StageBadge } from "@/components/payadv/finance/badges";
import { RequestSections } from "@/components/payadv/finance/request-sections";
import { RequestSkeleton } from "@/components/payadv/finance/skeletons";
import { formatIstDateTime } from "@/lib/payadv/date-time";
import { getFinanceRequest } from "@/lib/payadv/data/finance";
import { basicAmountOf } from "@/lib/payadv/finance/display";
import { authorityLinkPath, editLinkPath, financePath, requestPdfPath } from "@/lib/payadv/links";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Finance - Request" };

export default function FinanceRequestPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <div className="flex flex-col gap-8">
      <BackLink label="Back to Submissions" fallbackHref={financePath} />
      <Suspense fallback={<RequestSkeleton />}>
        <Body params={params} />
      </Suspense>
    </div>
  );
}

async function Body({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const d = await getFinanceRequest(id);
  const r = d.request;
  const mode = r.paymentMode === "CASH" ? "CASH" : "NEFT";
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{d.heading}</p>
          <h1 className="font-title text-3xl text-primary">{d.displayNo}</h1>
          {mode === "CASH" ? <p className="mt-1 text-xs text-muted-foreground">Internal Ref.: {r.serialNo}</p> : null}
        </div>
        <StageBadge stage={d.stage} />
      </div>

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-3">
        <RequestSections detail={d} />

        <div className="flex flex-col gap-4">
          {r.status === "SENT_BACK" ? (
            <div className="rounded-xl border border-[#e8a33d]/40 bg-[#e8a33d]/10 p-4 text-sm text-[#8a5a12]">
              <SentBackIndicators status={d.sentBack} />
              {r.adminRemarks ? (
                <>
                  <p className="mt-3 font-medium">Send-back remarks</p>
                  <p className="mt-1 whitespace-pre-wrap">{r.adminRemarks}</p>
                </>
              ) : null}
            </div>
          ) : null}
          {r.status === "REJECTED" ? (
            <div className="rounded-xl border border-red-400 bg-red-50 p-4 text-sm text-red-950">
              <p className="font-medium">Rejected by {r.rejectedBy ?? "-"}</p>
              <p className="mt-1 text-xs">{r.rejectedAt ? formatIstDateTime(r.rejectedAt) : "-"}</p>
              <p className="mt-3 whitespace-pre-wrap">
                <span className="font-medium">Remarks:</span> {r.rejectionRemarks ?? "-"}
              </p>
              <p className="mt-3 text-xs">Permanently closed; reference number retained.</p>
            </div>
          ) : null}
          <AdviceActions
            requestId={r.id}
            status={r.status as "SUBMITTED" | "SENT_BACK" | "REJECTED" | "APPROVED"}
            paymentMode={mode}
            documentLabel={d.documentLabel}
            pdfHref={requestPdfPath(r.id)}
            initialBillPassedFor={r.billPassedFor}
            basicAmount={basicAmountOf(r)}
            gstAmount={r.gstAmount}
            initialArrearsAmount={r.arrearsAmount}
            initialCurrentTdsPercent={r.currentTdsPercent}
            initialPayableAmount={r.payableAmount}
            editPath={r.editToken ? editLinkPath(r.editToken) : null}
            authorityPath={r.authorityToken && !r.authorityApprovedAt ? authorityLinkPath(r.authorityToken) : null}
            authorityName={d.authorityName ?? "Recommending Authority"}
            authorityApprovedAt={r.authorityApprovedAt?.toISOString() ?? null}
            authorityRejectedAt={r.authorityRejectedAt?.toISOString() ?? null}
            financeReceivedAt={r.financeReceivedAt?.toISOString() ?? null}
            verifiedAt={r.verifiedAt?.toISOString() ?? null}
            verifiedBy={r.verifiedBy}
            paymentDoneAt={r.paymentDoneAt?.toISOString() ?? null}
            paymentDoneBy={r.paymentDoneBy}
            totalPaid={r.totalPaid}
            paymentEntries={d.paymentEntries.map((entry) => ({ id: entry.id, amount: entry.amount, remarks: entry.remarks, paidAt: entry.paidAt.toISOString(), paidBy: entry.paidBy }))}
            gstSettled={r.gstSettled}
            gstSettledBy={r.gstSettledBy}
            gstSettledAt={r.gstSettledAt?.toISOString() ?? null}
            tdsRates={d.tdsRates}
            allowed={d.allowed}
            waitingOn={d.waitingOn}
            viewerName={d.viewer.name}
            can={d.viewer.can}
          />
        </div>
      </div>
    </>
  );
}
