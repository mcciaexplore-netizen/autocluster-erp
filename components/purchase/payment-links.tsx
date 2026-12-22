"use client";

import { Link2, Unlink } from "lucide-react";
import { useState } from "react";
import { useAskReason } from "@/components/common/reason-dialog";
import { fieldCls, Tag, useAct } from "@/components/projects/ui";
import { Panel } from "@/components/quotations/ui";
import { Button } from "@/components/ui/button";
import { linkPaymentToGrnAction, linkPaymentToOrderAction, unlinkPaymentAction } from "@/lib/actions/purchase-links";
import { formatDate } from "@/lib/format";
import { formatINR } from "@/lib/pricing";
import type { PaymentLinksView } from "@/lib/purchase/extras-views";
import { PAYMENT_STATE_LABEL, type PaymentState } from "@/lib/purchase/payments";

const TONE: Record<PaymentState, "ok" | "soon" | "late" | "info" | "plain"> = { WAITING: "soon", APPROVED: "info", PAID: "ok", SENT_BACK: "late", REJECTED: "late" };
const TYPE_LABEL: Record<string, string> = { PAYMENT_ADVICE: "Payment advice", CASH_VOUCHER: "Cash voucher" };

/**
 * Where the payment is, on a purchase order or a goods receipt: the Payment Desk advices linked to it. Purchase has no payment flow; the
 * advice is made, approved and paid in Payment Desk. Advices that quote this order's PO number (or the receipt's bill or challan
 * number) are listed so they can be linked with one click.
 */
export function PaymentLinks({ data }: { data: PaymentLinksView }) {
  const { pending, run } = useAct();
  const [reasonDialog, askReason] = useAskReason();
  const [serial, setSerial] = useState("");
  const noun = data.kind === "order" ? "order" : "receipt";
  const link = (serialNo: string) => run(() => (data.kind === "order" ? linkPaymentToOrderAction(data.id, serialNo) : linkPaymentToGrnAction(data.id, serialNo)), "Linked.", () => setSerial(""));
  async function unlink(linkId: string, serialNo: string) {
    const reason = await askReason({ title: `Take ${serialNo} off this ${noun}?`, description: "Only the link is removed. The payment advice itself is not touched. Please say why.", confirmLabel: "Take it off" });
    if (!reason) return;
    run(() => unlinkPaymentAction(linkId, reason), "Link removed.");
  }
  return (
    <Panel title="Payment" icon={Link2}>
      {reasonDialog}
      <p className="mb-3 text-sm text-muted-foreground">
        Payments are made through Payment Desk. Link the payment advice that pays for this {noun}, to see here where the payment is. Purchase does not pay anyone itself.
      </p>
      {data.rows.length ? (
        <ul className="mb-4 flex flex-col gap-3">
          {data.rows.map((r) => (
            <li key={`${r.via}-${r.serialNo}-${r.orgName}`} className="rounded-xl border p-3">
              <div className="flex flex-wrap items-center gap-2">
                <strong className="wrap-anywhere">{r.serialNo}</strong>
                <span className="text-sm text-muted-foreground">{TYPE_LABEL[r.requestType] ?? r.requestType}</span>
                <Tag tone={TONE[r.state]}>{PAYMENT_STATE_LABEL[r.state]}</Tag>
                {r.via === "matched" ? <Tag tone="plain">Not linked yet</Tag> : null}
              </div>
              <p className="mt-1 text-sm">
                {r.payee} · {formatINR(r.amountPaise)}
                {r.paidPaise > 0 ? ` · paid ${formatINR(r.paidPaise)}` : ""}
                {r.billNo ? ` · bill ${r.billNo}` : ""}
              </p>
              <p className="text-sm text-muted-foreground">
                {r.orgName}
                {r.via === "linked" && r.linkedByName ? ` · linked by ${r.linkedByName}${r.linkedAt ? ` on ${formatDate(r.linkedAt)}` : ""}` : ""}
              </p>
              {data.canLink ? (
                <div className="mt-2">
                  {r.via === "matched" ? (
                    <Button type="button" size="sm" variant="outline" disabled={pending || !data.linkOpen} onClick={() => link(r.serialNo)}>
                      <Link2 aria-hidden /> Link it to this {noun}
                    </Button>
                  ) : r.linkId ? (
                    <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => unlink(r.linkId!, r.serialNo)}>
                      <Unlink aria-hidden /> Take it off
                    </Button>
                  ) : null}
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="mb-4 text-sm text-muted-foreground">No payment advice is linked to this {noun} yet.</p>
      )}
      {data.canLink ? (
        data.linkOpen ? (
          <form
            className="flex flex-col gap-2 sm:flex-row"
            onSubmit={(e) => {
              e.preventDefault();
              if (serial.trim()) link(serial.trim());
            }}
          >
            <label className="min-w-0 flex-1">
              <span className="sr-only">Payment advice number</span>
              <input className={fieldCls} value={serial} maxLength={60} placeholder="Payment advice number, as printed on it" onChange={(e) => setSerial(e.target.value)} />
            </label>
            <Button type="submit" disabled={pending || !serial.trim()}>
              Link payment advice
            </Button>
          </form>
        ) : (
          <p className="text-sm text-muted-foreground">{data.kind === "order" ? "A payment can be linked once the order is approved." : "A payment can be linked once the goods are accepted."}</p>
        )
      ) : null}
    </Panel>
  );
}
