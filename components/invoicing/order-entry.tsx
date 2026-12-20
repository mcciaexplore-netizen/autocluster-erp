import Link from "next/link";
import { getQuotationOrderEntry } from "@/lib/invoicing-docs-data";
import { MakeOrderButton } from "./make-order-button";

/** On an accepted quotation: the sales order made from it, or the button that makes one. Nothing when Invoicing is off or not for this person. */
export async function OrderEntry({ quotationId }: { quotationId: string }) {
  const e = await getQuotationOrderEntry(quotationId);
  if (!e) return null;
  if (e.order) {
    if (!e.canSee) return null;
    return (
      <div role="status" className="mb-4 rounded-xl border border-emerald-300 bg-emerald-50 p-4 text-emerald-950 print:hidden">
        This quotation has a sales order:{" "}
        <Link href={`/invoicing/sales-orders/${e.order.id}`} className="font-medium underline underline-offset-2">
          {e.order.number ?? "a draft that is not confirmed yet"}
        </Link>
        .
      </div>
    );
  }
  if (!e.canMake) return null;
  return (
    <div className="mb-4 flex flex-wrap items-center gap-3 rounded-xl border bg-card p-4 print:hidden">
      <p className="min-w-0 flex-1 text-sm">The customer accepted this quotation. The next step is a sales order.</p>
      <MakeOrderButton quotationId={quotationId} />
    </div>
  );
}
