import { History } from "lucide-react";
import Link from "next/link";
import { Tag } from "@/components/projects/ui";
import { Panel } from "@/components/quotations/ui";
import { formatDate } from "@/lib/format";
import { formatINR } from "@/lib/pricing";
import type { VendorHistoryView } from "@/lib/purchase/extras-views";

/** A vendor's history with ACDRI: what was ordered and received, with plain flags for what went wrong. Facts counted from orders and receipts, not a verdict. */
export function VendorHistory({ data }: { data: VendorHistoryView }) {
  return (
    <Panel title="History with ACDRI" icon={History} className="mt-5">
      <dl className="mb-4 grid gap-3 text-sm sm:grid-cols-4">
        <div>
          <dt className="text-muted-foreground">Orders</dt>
          <dd className="text-base font-medium">{data.orders}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Still open</dt>
          <dd className="text-base font-medium">{data.openOrders}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Receipts accepted</dt>
          <dd className="text-base font-medium">{data.receipts}</dd>
        </div>
        {data.orderedPaise != null ? (
          <div>
            <dt className="text-muted-foreground">Ordered (approved orders)</dt>
            <dd className="text-base font-medium">{formatINR(data.orderedPaise)}</dd>
          </div>
        ) : null}
      </dl>
      {data.flags.length ? (
        <ul className="mb-4 flex flex-col gap-2" aria-label="Flags">
          {data.flags.map((f) => (
            <li key={f.key} className="flex items-start gap-2 text-base">
              <Tag tone={f.tone === "late" ? "late" : f.tone === "soon" ? "soon" : "plain"}>Flag</Tag>
              <span className="wrap-anywhere">{f.text}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mb-4 text-sm text-muted-foreground">{data.orders || data.receipts ? "Nothing to flag: no late deliveries, rejected goods or failed inspections on record." : "No orders or receipts yet, so there is no history."}</p>
      )}
      {data.recent.length ? (
        <ul className="flex flex-col gap-1.5 text-sm">
          {data.recent.map((r) => (
            <li key={`${r.kind}-${r.no}`} className="flex flex-wrap items-center gap-x-2">
              <Link href={r.href} className="font-medium text-primary underline-offset-2 hover:underline">
                {r.kind === "order" ? "Order" : "Receipt"} {r.no}
              </Link>
              <span className="text-muted-foreground">
                {r.status.toLowerCase().replace(/_/g, " ")} · {formatDate(r.on)}
                {r.note ? ` · ${r.note}` : ""}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </Panel>
  );
}
