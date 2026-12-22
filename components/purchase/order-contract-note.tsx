import { formatDate } from "@/lib/format";
import { formatINR } from "@/lib/pricing";
import type { OrderContractView } from "@/lib/purchase/extras-views";

/** Shown on an order placed under a fixed-rate contract: it needs no new vendor quotation or PCS. */
export function OrderContractNote({ contract }: { contract: OrderContractView }) {
  return (
    <p className="mb-4 rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-base text-emerald-950" role="status">
      Placed under the fixed-rate contract <strong>{contract.title}</strong> with {contract.vendorName}, valid until {formatDate(contract.validTo)}. No new vendor quotation or PCS is needed.
      {contract.rate != null ? ` Contract rate: ${formatINR(Math.round(Number(contract.rate) * 100))} per ${contract.unit || "unit"}.` : ""}
      {contract.scope ? ` Covers: ${contract.scope}` : ""}
    </p>
  );
}
