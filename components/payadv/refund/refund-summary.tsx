import { formatDateOnly } from "@/lib/payadv/date-time";
import { formatRupees } from "@/lib/payadv/refund/decision";
import type { RefundView } from "@/lib/payadv/refund/view";

/** Everything on the request, exactly the rows of the original's review page (app/authority/refund/[id]/page.tsx:48-63); a row with nothing in it is left out. */
export function RefundSummary({ refund }: { refund: RefundView }) {
  const rows: [string, string | null][] = [
    ["Submitted by", `${refund.submittedByName} (${refund.submittedByEmail})`],
    ["Department / Branch", `${refund.submittedByDepartment}, ${refund.branch}`],
    ["Payee", refund.payeeName],
    ["Payee address", refund.payeeAddress],
    ["Contact", [refund.payeeContactPerson, refund.payeeContactPhone, refund.payeeEmail].filter(Boolean).join(", ") || null],
    ["GSTIN / Udyam", [refund.payeeGstin, refund.payeeUdyamNumber].filter(Boolean).join(" / ") || null],
    ["Reason", refund.natureOfExpenditure],
    ["From date", formatDateOnly(refund.fromDate)],
    ["Basic amount", formatRupees(refund.basicAmount)],
    ["GST amount", formatRupees(refund.gstAmount)],
    ["Total refund", formatRupees(refund.totalAmount)],
    ["Bank", [refund.bankName, refund.beneficiaryName, refund.bankAccountNo, refund.bankIfsc].filter(Boolean).join(", ") || null],
    ["Enclosures", refund.enclosures],
    ["Special remarks", refund.specialRemarks],
  ];
  return (
    <dl className="grid grid-cols-1 gap-x-6 gap-y-3 rounded-md border bg-card p-6 text-sm sm:grid-cols-2">
      {rows
        .filter(([, value]) => value)
        .map(([label, value]) => (
          <div key={label} className="flex flex-col gap-0.5">
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="font-medium whitespace-pre-wrap text-primary">{value}</dd>
          </div>
        ))}
    </dl>
  );
}
