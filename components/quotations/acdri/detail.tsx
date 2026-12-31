import { ArrowRight, Flag } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";
import { HistoryButton } from "@/components/common/history-button";
import { OrderEntry } from "@/components/invoicing/order-entry";
import { acceptBlock } from "@/lib/quotes/revision-open";
import { AcdriActions } from "@/components/quotations/acdri/actions";
import { CustomerHistoryButton } from "@/components/quotations/acdri/customer-history";
import { ApprovalPanel, NegotiationPanel, RevisionList } from "@/components/quotations/acdri/panels";
import { AcdriSheet } from "@/components/quotations/acdri-sheet";
import { quotationPdfBlock } from "@/lib/quotes/pdf-gate";
import { Chip } from "@/components/quotations/ui";
import { may } from "@/lib/auth/guard";
import { formatDate } from "@/lib/format";
import { formatINR, toPaise } from "@/lib/pricing";
import type { AcdriDetail } from "@/lib/quotes-data";
import { todayInIndia } from "@/lib/tickets";

/** One ACDRI-layout quotation: the sheet, what can be done with it, and everything beside it (versions, negotiation, approvals, history). */
export async function AcdriDetailView({ d, autoPrint }: { d: AcdriDetail; autoPrint: boolean }) {
  const { q } = d;
  const [canEdit, canTrf] = await Promise.all([may("quotes.edit"), may("quotes.trf")]);
  const showNegotiation = q.status !== "DRAFT" || d.lead?.stageKey === "negotiation";
  const total = q.grandTotal != null ? toPaise(q.grandTotal) : 0;
  const stateLabel = q.cancelledAt ? "CANCELLED" : q.status;
  // The PDF, the print and the sheet say "not approved" until the rate or discount is approved (Issue #101).
  const pdfBlock = quotationPdfBlock({ approvalState: q.approvalState });
  return (
    <>
      <div className="mb-6 flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between print:hidden">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="font-title text-3xl text-primary tabular-nums md:text-4xl">{q.quoteNo}</h1>
            {q.revLabel && q.revLabel !== "Original" ? <Chip status="ACTIVE" label={q.revLabel} /> : null}
            <Chip status={stateLabel} />
            {q.approvalState === "WAITING" ? <Chip status="WAITING" label="Waiting for approval" /> : q.approvalState === "TO_ASK" ? <Chip status="WAITING" label="Approval not asked yet" /> : q.approvalState === "REJECTED" ? <Chip status="REJECTED" label="Approval not given" /> : null}
          </div>
          <p className="mt-2 text-lg font-medium">{d.sheet.to.name}</p>
          <p className="mt-1 text-muted-foreground">
            {formatDate(q.quoteDate)} · valid until {formatDate(q.validUntil)} · <strong className="text-foreground">{formatINR(total)}</strong>
          </p>
          {d.lead ? (
            <p className="mt-1 flex items-center gap-1.5 text-sm text-muted-foreground">
              From enquiry{" "}
              <Link href={`/crm/enquiries/${d.lead.id}`} className="font-medium text-primary tabular-nums hover:underline">
                {d.lead.leadNo}
              </Link>
              <ArrowRight className="size-4" aria-hidden />
            </p>
          ) : null}
          <div className="mt-3 flex flex-wrap gap-2">
            {d.company ? <CustomerHistoryButton companyId={d.company.id} companyName={d.company.name} canNote={!!canEdit} /> : null}
            <HistoryButton kind="quotation" id={q.id} name={q.quoteNo} />
          </div>
        </div>
        <AcdriActions canNegotiate={d.mayAskNegotiate} id={q.id} quoteNo={q.quoteNo} status={q.status} approvalState={q.approvalState} cancelled={!!q.cancelledAt} autoPrint={autoPrint && !pdfBlock} canAsk={d.ask.needed && d.ask.mayAsk} pdfBlock={pdfBlock} acceptBlock={acceptBlock(d.revisions)} />
      </div>

      {d.company?.redFlag ? (
        <div role="alert" className="mb-4 flex gap-2 rounded-xl border border-red-300 bg-red-50 p-4 text-red-900 print:hidden">
          <Flag className="mt-0.5 size-5 shrink-0" aria-hidden />
          <p>
            <strong>Red flag:</strong> {d.company.name} was marked as a suspicious customer{d.company.redFlagReason ? `: ${d.company.redFlagReason}` : "."}
          </p>
        </div>
      ) : null}
      {q.cancelledAt ? (
        <div role="status" className="mb-4 rounded-xl border bg-muted p-4 print:hidden">
          <strong>Cancelled.</strong> {q.cancelReason} The number {q.quoteNo} is kept and will not be used again.
        </div>
      ) : null}
      {q.status === "ACCEPTED" && !q.cancelledAt ? (
        <Suspense fallback={null}>
          <OrderEntry quotationId={q.id} />
        </Suspense>
      ) : null}
      {d.vendorPriceChanged.length ? (
        <div role="status" className="mb-4 rounded-xl border border-amber-300 bg-amber-50 p-4 text-amber-900 print:hidden">
          The vendor&apos;s approved price for the outsourced work changed since this quotation was saved (PCS {d.vendorPriceChanged.join(", ")}).{" "}
          {q.status === "DRAFT" ? "Edit the quotation" : d.hasTickets ? "Make a supplementary quotation" : "Make a revision"} to use the new price. The earlier version stays in the history.
        </div>
      ) : null}
      {q.approvalState === "WAITING" ? (
        <div role="status" className="mb-4 rounded-xl border border-amber-300 bg-amber-50 p-4 text-amber-900 print:hidden">
          A rate or discount on this quotation is waiting for approval. It can be sent once it is approved.
        </div>
      ) : null}
      {d.ask.needed && q.approvalState !== "REJECTED" ? (
        <div role="status" className="mb-4 rounded-xl border border-amber-300 bg-amber-50 p-4 text-amber-900 print:hidden">
          {d.revisions.some((r) => r.status === "TO_ASK")
            ? "A special discount on a revision needs approval. The head of the department asks for it from this page; the revision is used once it is approved."
            : "A rate or discount on this quotation needs approval. The head of the department asks for it from this page. It can be sent once it is approved."}
          {d.ask.mayAsk ? " You can ask for it with the button above." : ""}
        </div>
      ) : null}
      {q.approvalState === "REJECTED" ? (
        <div role="alert" className="mb-4 rounded-xl border border-red-300 bg-red-50 p-4 text-red-900 print:hidden">
          The approval was not given. Edit the rates, or the head of the department can ask for approval again.{d.ask.mayAsk ? " You can ask again with the button above." : ""}
        </div>
      ) : null}

      <div className="mb-8">
        <AcdriSheet sheet={d.sheet} notApproved={pdfBlock ? "DRAFT, NOT APPROVED: not to be sent to the customer until the approval is given." : null} />
      </div>

      <div className="flex flex-col gap-6 print:hidden">
        <ApprovalPanel flows={d.flows} />
        {showNegotiation ? <NegotiationPanel quotationId={q.id} rounds={d.negotiations} emails={d.lead?.emails ?? []} canAdd={!!canEdit && !q.cancelledAt} today={todayInIndia()} /> : null}
        <RevisionList items={d.revisions} />
        {d.lead && canTrf ? (
          <p className="text-sm text-muted-foreground">
            The Test Request Form for this enquiry is on the{" "}
            <Link href={`/crm/enquiries/${d.lead.id}`} className="text-primary underline">
              enquiry page
            </Link>
            .
          </p>
        ) : null}
        <p className="text-sm text-muted-foreground">Customer details, rates and the terms were saved with this quotation, so later changes to the company or the settings do not change it.</p>
      </div>
    </>
  );
}
