import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { moduleOn } from "@/lib/module-switches";
import { AuthorityApprovalView } from "@/components/payadv/authority/authority-approval-view";
import { ResubmissionNotice } from "@/components/payadv/authority/resubmission-notice";
import { Skeleton } from "@/components/ui/skeleton";
import { db } from "@/db";
import { INVALID_LINK_MESSAGE, loadAuthorityLink } from "@/db/payadv/authority-writer";
import { loadRequestTypeLabels } from "@/db/payadv/request-state-writer";
import { authorityActionError } from "@/lib/payadv/dashboard/authority-state";
import { hasIdentityCookie } from "@/lib/payadv/dashboard/token-route";
import { formatDateOnly } from "@/lib/payadv/date-time";
import { displayNoFor, documentLabelFor, type PaymentMode } from "@/lib/payadv/document-identity";

/**
 * The page a Recommending Authority opens from an emailed link. No sign-in: the secret token is the key. The organisation is
 * read from the request the token belongs to (never from a cookie or the address); an unknown or expired link says nothing about
 * the request. Recommend / Send Back / Reject (and the e-mail confirmation first) go to /api/pd-token/authority/[token]/...
 */
export const instant = false;

export const metadata: Metadata = { title: "Recommendation request" };

export default function AuthorityLinkPage({ params }: { params: Promise<{ token: string }> }) {
  return (
    <Suspense fallback={<Skeleton className="mx-auto h-96 max-w-3xl rounded-2xl" />}>
      <Body params={params} />
    </Suspense>
  );
}

function Notice({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="mx-auto flex w-full max-w-lg flex-col items-center justify-center gap-4 px-6 py-24 text-center">
      <h1 className="text-2xl font-semibold text-primary">{title}</h1>
      <p className="text-sm text-muted-foreground">{children}</p>
    </div>
  );
}

async function Body({ params }: { params: Promise<{ token: string }> }) {
  await connection();
  if (!(await moduleOn("payment-desk"))) notFound(); // Settings > Modules: Payment Desk switched off
  const { token } = await params;
  const now = new Date();
  const link = await loadAuthorityLink(db, token, now);

  // Unknown, expired and another organisation's token all read the same.
  if (!link || link.state === "EXPIRED") return <Notice title="This link is not valid or has expired">{INVALID_LINK_MESSAGE}</Notice>;

  const { request, org, authority } = link;
  const labels = await loadRequestTypeLabels(db, org.id);
  const mode = request.paymentMode as PaymentMode;
  const documentLabel = documentLabelFor(mode, labels);

  if (link.state === "UNAVAILABLE") {
    const reason = authorityActionError(request, { now, via: "LINK", documentLabel });
    return <Notice title="This link is no longer active">{reason ? `${reason} ` : ""}Please contact the Accounts department.</Notice>;
  }

  const identityConfirmed = await hasIdentityCookie(token);
  const finalRejected = request.status === "REJECTED";
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-8 py-4">
      <header className="border-b pb-6">
        <p className="text-xs font-medium tracking-wide text-muted-foreground">
          {org.name} · {displayNoFor(mode, request.serialNo, request.cashVoucherNo)}
          {mode === "CASH" ? ` (Internal Ref. ${request.serialNo})` : ""} · Submitted by {request.submittedByName} on {formatDateOnly(request.formDate)}
        </p>
        <h1 className="text-3xl font-semibold text-primary">{documentLabel} Recommendation Request</h1>
        <p className="mt-2 text-sm text-muted-foreground">You&apos;ve been selected as the Recommending Authority for this {documentLabel}. Please review the details below and recommend it or send it back with remarks.</p>
      </header>

      <ResubmissionNotice revisionCount={request.revisionCount} previousRemarks={request.adminRemarks} />

      <AuthorityApprovalView
        token={token}
        authorityName={authority?.name ?? "Recommending Authority"}
        identityConfirmed={identityConfirmed}
        alreadyApproved={!!request.authorityApprovedAt}
        alreadyRejected={!!request.authorityRejectedAt}
        approvedAt={request.authorityApprovedAt?.toISOString() ?? null}
        rejectedAt={request.authorityRejectedAt?.toISOString() ?? null}
        rejectedRemarks={request.authorityRemarks}
        finallyRejected={finalRejected}
        finalRejectedAt={request.rejectedAt?.toISOString() ?? null}
        finalRejectionRemarks={request.rejectionRemarks}
        allowFinalReject={!authority?.isExecutive}
        submittedByName={request.submittedByName}
        fields={{
          payeeName: request.payeeName,
          amount: Number(request.amount).toLocaleString("en-IN", { minimumFractionDigits: 2 }),
          natureOfExpenditure: request.natureOfExpenditure,
          billReference: mode === "CASH" ? "See expense rows and attached bills" : `${request.billNo} / ${formatDateOnly(request.billDate)}`,
          paymentMode: request.paymentMode,
          submittedByName: request.submittedByName,
          formDate: formatDateOnly(request.formDate),
        }}
        documents={link.documents.map((d) => ({ id: d.id, fileName: d.fileName, label: d.label }))}
      />
    </div>
  );
}
