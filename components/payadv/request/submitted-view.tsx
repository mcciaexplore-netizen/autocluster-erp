"use client";

import Link from "next/link";
import { useState, useSyncExternalStore } from "react";
import { AttachmentPreview } from "@/components/payadv/dashboard/attachment-preview";
import { StageBadge } from "@/components/payadv/dashboard/stage-badge";
import { Button } from "@/components/ui/button";
import { getServerSnapshot, readSubmissionSummary, subscribeToNothing } from "@/lib/payadv/submission-summary";
import type { RequestView } from "@/lib/payadv/data/requests";

function SummaryRow({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 text-foreground">{value}</dd>
    </div>
  );
}

/**
 * A request's page, as its submitter first sees it right after submitting (port of the original's confirmation page,
 * app/submitted/[serial]/page.tsx) and as anyone allowed to see the request sees it later. The details come from the
 * server (the request is read with the viewer's permissions checked); the "just submitted" extras (the line to share with
 * the recommending authority and the "What happens next" guidance) appear only in the browser that submitted it, from the
 * hand-off the form left in sessionStorage, exactly like the original.
 */
export function SubmittedView({ view }: { view: RequestView }) {
  const summary = useSyncExternalStore(subscribeToNothing, () => readSubmissionSummary(view.orgId, view.serialNo), getServerSnapshot);
  const justSubmitted = !!summary && summary.id === view.id;
  const [copied, setCopied] = useState(false);
  const isCash = view.paymentMode === "CASH";

  function copyAuthorityLink() {
    if (!summary) return;
    const url = `${window.location.origin}${view.authorityPathTemplate.replace("{token}", summary.authorityToken)}`;
    void navigator.clipboard.writeText(url);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-8 py-8">
      <div className="flex flex-col items-center gap-2 text-center">
        <p className="text-sm font-medium text-success">{justSubmitted ? `${view.typeLabel} submitted` : view.heading}</p>
        <p className="font-title text-4xl text-primary">{view.displayNo}</p>
        {view.internalRef ? <p className="text-xs text-muted-foreground">Internal Ref.: {view.internalRef}</p> : null}
        <div className="mt-1 flex flex-wrap items-center justify-center gap-2">
          <StageBadge stage={view.stageLabel} />
          {view.revisionCount > 0 ? <span className="text-xs text-muted-foreground">Revision {view.revisionCount}</span> : null}
        </div>
      </div>

      {view.status === "SENT_BACK" && view.adminRemarks ? (
        <div className="rounded-md border border-highlight/40 bg-highlight/10 p-4 text-sm text-highlight-foreground">
          <p className="font-medium">Remarks from Finance &amp; Accounts</p>
          <p className="mt-1 whitespace-pre-wrap">{view.adminRemarks}</p>
          {view.canCorrect ? (
            <Button asChild className="mt-3">
              <Link href={view.editPath}>Correct and resubmit</Link>
            </Button>
          ) : null}
        </div>
      ) : null}

      {view.status === "REJECTED" && view.rejectionRemarks ? (
        <div className="rounded-md border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">
          <p className="font-medium">Rejected</p>
          <p className="mt-1 whitespace-pre-wrap">{view.rejectionRemarks}</p>
        </div>
      ) : null}

      <dl className="grid grid-cols-1 gap-x-6 gap-y-3 rounded-md border p-6 text-sm sm:grid-cols-2">
        <SummaryRow label="Payee" value={view.payeeName} />
        <SummaryRow label="Amount" value={`₹ ${Number(view.amount).toLocaleString("en-IN", { minimumFractionDigits: 2 })}`} />
        <SummaryRow label="Bill No." value={view.billNo} />
        <SummaryRow label="Payment Mode" value={view.paymentMode} />
        <SummaryRow label="Submitted By" value={view.submittedByName} />
        <SummaryRow label="Department" value={view.submittedByDepartment} />
        <SummaryRow label="Branch" value={view.branch} />
        <div className="sm:col-span-2">
          <SummaryRow label="Nature of Expenditure" value={view.natureOfExpenditure} />
        </div>
      </dl>

      {view.items.length > 0 ? (
        <div className="rounded-md border p-6 text-sm">
          <p className="mb-3 text-xs font-medium uppercase tracking-wide text-muted-foreground">Expenses</p>
          <ul className="flex flex-col gap-2">
            {view.items.map((item, index) => (
              <li key={index} className="flex flex-wrap justify-between gap-x-4">
                <span>
                  {item.description}
                  {item.billNo ? <span className="text-muted-foreground"> · Bill {item.billNo}</span> : null}
                </span>
                <span>₹ {Number(item.amount).toLocaleString("en-IN", { minimumFractionDigits: 2 })}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {view.attachments.length > 0 ? (
        <div className="rounded-md border p-6 text-sm">
          <p className="mb-3 text-xs font-medium uppercase tracking-wide text-muted-foreground">Attached Documents</p>
          <ul className="flex flex-col gap-1">
            {view.attachments.map((attachment) => (
              <li key={attachment.id}>
                {attachment.label}: {attachment.fileName} · <AttachmentPreview fileName={attachment.fileName} href={attachment.href} />
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <div className="flex flex-wrap justify-center gap-3">
        <a href={view.pdfPath} className="inline-flex h-11 items-center rounded-xl bg-primary px-6 text-base font-medium text-primary-foreground shadow-sm transition hover:bg-primary/90">
          {isCash ? "Download Cash Payment Voucher" : "Download Payment Advice (for signatures)"}
        </a>
      </div>

      {justSubmitted && summary ? (
        <div className="flex justify-center">
          <div className="flex flex-col items-center gap-2 rounded-md border border-highlight/40 bg-highlight/10 px-4 py-3 text-center text-sm text-highlight-foreground">
            <p>
              Share this link with <span className="font-medium">{summary.authorityName}</span> so they can review and recommend this {view.documentLabel}.
            </p>
            <button type="button" onClick={copyAuthorityLink} className="rounded-md border border-highlight-foreground/30 px-4 py-1.5 font-medium hover:bg-highlight/10">
              {copied ? "Copied!" : `Copy link to share with ${summary.authorityName}`}
            </button>
          </div>
        </div>
      ) : null}

      {justSubmitted ? (
        <div className="rounded-md bg-primary/5 px-4 py-3 text-sm text-primary">
          <p className="font-medium">What happens next</p>
          {isCash ? (
            <p className="mt-1">
              Download and print the Cash Payment Voucher above, then take it around for the &quot;Submitted by&quot; and &quot;Recommended by&quot; signatures - the boxes are already labelled with who should sign each one. Once signed, hand it to Finance &amp; Accounts, who will review
              it online and either approve it or send it back to you with remarks and a link to fix and resubmit.
            </p>
          ) : (
            <p className="mt-1">
              Download and print the Payment Advice above, then take it around for the &quot;Recommended by&quot;, &quot;Verified by&quot; and &quot;Sanctioned by&quot; signatures - the boxes are already labelled with who should sign each one. Once signed, hand it to Finance &amp;
              Accounts, who will review it online and either approve it or send it back to you with remarks and a link to fix and resubmit.
            </p>
          )}
          <p className="mt-2">Please note down the number above - quote it if you contact Accounts about this payment.</p>
        </div>
      ) : null}

      <div className="flex justify-center">
        <Link href={view.newRequestPath} className="rounded-md border border-primary px-5 py-2.5 text-sm font-medium text-primary hover:bg-primary/5">
          Submit another {view.newRequestLabel}
        </Link>
      </div>
    </div>
  );
}
