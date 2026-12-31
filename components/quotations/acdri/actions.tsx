"use client";

import { Ban, CheckCircle2, Download, FilePlus2, Handshake, Pencil, Printer, RefreshCw, Send, XCircle } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useTransition } from "react";
import { toast } from "sonner";
import { useCan } from "@/components/auth/permissions-provider";
import { useAskReason } from "@/components/common/reason-dialog";
import { Button } from "@/components/ui/button";
import { askNegotiateAgainAction, askQuotationApprovalAction, cancelQuotationAction, setQuotationStatusAction } from "@/lib/actions/quotes-acdri";

/** The buttons on a quotation: print and PDF, edit while a draft, send, the customer's answer, revise, cancel, ask for approval again. */
export function AcdriActions({
  id,
  quoteNo,
  status,
  approvalState,
  cancelled,
  autoPrint,
  canAsk,
  pdfBlock,
  acceptBlock,
  canNegotiate,
}: {
  id: string;
  quoteNo: string;
  status: string;
  approvalState: string;
  cancelled: boolean;
  autoPrint: boolean;
  /** A rate or discount waits for the request for approval, and the signed-in person is one the approval table lets ask. */
  canAsk: boolean;
  /** The sentence for why the PDF and the print are not given yet (the rate or discount is not approved), or null (Issue #101). */
  pdfBlock: string | null;
  /** Why the customer's yes cannot be recorded yet (a revision waits for approval), or null. */
  acceptBlock: string | null;
  /** It has work done by a vendor: Purchase can be asked for a better price. */
  canNegotiate: boolean;
}) {
  const router = useRouter();
  const can = useCan();
  const [pending, start] = useTransition();
  const [reasonDialog, askReason] = useAskReason();

  useEffect(() => {
    if (!autoPrint) return;
    const t = setTimeout(() => window.print(), 600);
    window.history.replaceState(null, "", window.location.pathname);
    return () => clearTimeout(t);
  }, [autoPrint]);

  const finish = (r: { ok: boolean; message?: string }, ok: string) => {
    if (!r.ok) return void toast.error(r.message ?? "That did not work.");
    toast.success(ok);
    router.refresh();
  };
  const send = () => start(async () => finish(await setQuotationStatusAction(id, "SENT"), `Quotation ${quoteNo} marked as sent.`));
  const answer = (to: "ACCEPTED" | "REJECTED") =>
    start(async () => {
      const reason = await askReason({
        title: to === "ACCEPTED" ? "The customer accepted" : "The customer did not accept",
        description: to === "ACCEPTED" ? "Write a short note: who accepted, and the PO number if there is one." : "Write why the customer did not accept.",
        confirmLabel: to === "ACCEPTED" ? "Mark accepted" : "Mark rejected",
      });
      if (!reason) return;
      finish(await setQuotationStatusAction(id, to, reason), to === "ACCEPTED" ? "Marked accepted." : "Marked rejected.");
    });
  const cancel = () =>
    start(async () => {
      const reason = await askReason({ title: `Cancel quotation ${quoteNo}?`, description: "The number is kept and never used again. The quotation stays in the history.", confirmLabel: "Cancel the quotation" });
      if (!reason) return;
      finish(await cancelQuotationAction(id, reason), "Quotation cancelled.");
    });
  const ask = () =>
    start(async () => {
      const again = approvalState === "REJECTED";
      const reason = await askReason({
        title: again ? "Ask for approval again" : "Ask for approval",
        description: again ? "Say what is different this time." : "Say why this rate or discount is right for this customer. The AGM and then the MD are asked.",
        confirmLabel: again ? "Ask again" : "Ask for approval",
      });
      if (!reason) return;
      finish(await askQuotationApprovalAction(id, reason), "Asked. You can follow it in My approvals.");
    });

  const negotiate = () =>
    start(async () => {
      const said = await askReason({ title: "Ask Purchase to negotiate again", description: "Write what the customer asked for. Purchase gets it on the bell and goes back to the vendor. This quotation keeps its price until a new one is approved.", confirmLabel: "Ask Purchase" });
      if (!said) return;
      finish(await askNegotiateAgainAction(id, said), "Purchase has been told.");
    });

  const live = !cancelled;
  return (
    <div className="flex flex-col gap-3 print:hidden">
      {reasonDialog}
      {pdfBlock ? (
        <p role="status" className="text-sm text-amber-900">
          {pdfBlock}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-3">
        {pdfBlock ? (
          <>
            <Button size="lg" disabled title={pdfBlock}>
              <Download aria-hidden /> Download PDF
            </Button>
            <Button variant="outline" size="lg" disabled title={pdfBlock}>
              <Printer aria-hidden /> Print
            </Button>
          </>
        ) : (
          <>
            <Button asChild size="lg">
              <a href={`/quotations/${id}/pdf?download=1`} download>
                <Download aria-hidden /> Download PDF
              </a>
            </Button>
            <Button variant="outline" size="lg" onClick={() => window.print()}>
              <Printer aria-hidden /> Print
            </Button>
          </>
        )}
        {live && status === "DRAFT" && can("quotes.edit") ? (
          <Button asChild variant="outline" size="lg">
            <Link href={`/quotations/${id}/edit`}>
              <Pencil aria-hidden /> Edit
            </Link>
          </Button>
        ) : null}
        {live && status !== "DRAFT" && can("quotes.edit") ? (
          <Button asChild variant="outline" size="lg" className="h-auto min-h-10 max-w-full py-2 whitespace-normal">
            <Link href={`/quotations/${id}/revise`}>
              <FilePlus2 aria-hidden /> Revise or add a supplementary
            </Link>
          </Button>
        ) : null}
      </div>
      {live && status === "SENT" && acceptBlock && can("quotes.status") ? (
        <p role="status" className="text-sm text-amber-900">
          {acceptBlock}
        </p>
      ) : null}
      {live ? (
        <div className="flex flex-wrap gap-3">
          {status === "DRAFT" && can("quotes.edit") ? (
            <Button type="button" onClick={send} disabled={pending || approvalState === "WAITING" || approvalState === "TO_ASK"}>
              <Send aria-hidden /> Mark as sent
            </Button>
          ) : null}
          {canAsk ? (
            <Button type="button" variant="outline" onClick={ask} disabled={pending}>
              <RefreshCw aria-hidden /> {approvalState === "REJECTED" ? "Ask for approval again" : "Ask for approval"}
            </Button>
          ) : null}
          {status === "SENT" && can("quotes.status") ? (
            <>
              <Button type="button" onClick={() => answer("ACCEPTED")} disabled={pending || !!acceptBlock}>
                <CheckCircle2 aria-hidden /> Customer accepted
              </Button>
              <Button type="button" variant="outline" onClick={() => answer("REJECTED")} disabled={pending}>
                <XCircle aria-hidden /> Customer did not accept
              </Button>
            </>
          ) : null}
          {canNegotiate ? (
            <Button type="button" variant="outline" onClick={negotiate} disabled={pending} className="h-auto min-h-10 max-w-full py-2 whitespace-normal">
              <Handshake aria-hidden /> Ask Purchase to negotiate again
            </Button>
          ) : null}
          {can("quotes.edit") ? (
            <Button type="button" variant="ghost" onClick={cancel} disabled={pending}>
              <Ban aria-hidden /> Cancel quotation
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
