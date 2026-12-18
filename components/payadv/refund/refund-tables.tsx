import Link from "next/link";
import type { RefundListItem } from "@/lib/payadv/data/refunds";
import { formatDateOnly } from "@/lib/payadv/date-time";
import { refundEditPath, refundPath, refundPdfPath, refundReviewPath } from "@/lib/payadv/links";
import { formatRupees } from "@/lib/payadv/refund/decision";
import { RefundDecisionActions } from "./decision-actions";
import { RefundDocumentLinks, RefundPdfButtons, RefundStatusCell, RefundStatusChip } from "./parts";

const headClass = "bg-muted/60 text-xs uppercase text-muted-foreground";
const Wrap = ({ children }: { children: React.ReactNode }) => <div className="overflow-x-auto rounded-lg border bg-card">{children}</div>;

const pdfHref = (id: string) => refundPdfPath(id);
const PdfButtons = ({ id }: { id: string }) => <RefundPdfButtons pdfHref={pdfHref(id)} pdfDownloadHref={`${pdfHref(id)}?download=1`} />;

const PayeeCell = ({ item }: { item: RefundListItem }) => (
  <td className="max-w-xs p-3">
    <div className="font-medium">{item.payeeName}</div>
    <div className="mt-1 text-xs text-muted-foreground">{item.natureOfExpenditure}</div>
  </td>
);

/** My Third Party Refunds: Reference, Payee / Reason, Amount, Submitted, Status, Request. */
export function MyRefundsTable({ items, email }: { items: RefundListItem[]; email: string }) {
  if (!items.length) {
    return (
      <div className="rounded-lg border p-10 text-center text-sm text-muted-foreground">
        No third party refund requests found for your login email. A third party refund shows here when the &quot;Your Email&quot; on its form is {email}.
      </div>
    );
  }
  return (
    <Wrap>
      <table className="w-full text-left text-sm">
        <thead className={headClass}>
          <tr>
            <th className="p-3">Reference</th>
            <th className="p-3">Payee / Reason</th>
            <th className="p-3">Amount</th>
            <th className="p-3">Submitted</th>
            <th className="p-3">Status</th>
            <th className="p-3">Request</th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {items.map((item) => (
            <tr key={item.id} className="align-top">
              <td className="p-3 font-medium text-primary">
                <Link href={refundPath(item.id)} className="hover:underline">
                  {item.serialNo}
                </Link>
              </td>
              <PayeeCell item={item} />
              <td className="p-3 whitespace-nowrap">{formatRupees(item.totalAmount)}</td>
              <td className="p-3 whitespace-nowrap">{formatDateOnly(item.requestDate)}</td>
              <td className="p-3">
                <RefundStatusCell standing={item.standing} editHref={refundEditPath(item.id)} />
              </td>
              <td className="p-3">
                <PdfButtons id={item.id} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Wrap>
  );
}

/** The authority's Refund Requests: Reference, Submitted By, Payee / Reason, Amount, Date, Status, Request (+ the decision buttons on a waiting row). */
export function AuthorityRefundsTable({ items }: { items: RefundListItem[] }) {
  if (!items.length) {
    return <div className="rounded-lg border p-10 text-center text-sm text-muted-foreground">No third party refund requests name you as the recommending authority.</div>;
  }
  return (
    <Wrap>
      <table className="w-full text-left text-sm">
        <thead className={headClass}>
          <tr>
            <th className="p-3">Reference</th>
            <th className="p-3">Submitted By</th>
            <th className="p-3">Payee / Reason</th>
            <th className="p-3">Amount</th>
            <th className="p-3">Date</th>
            <th className="p-3">Status</th>
            <th className="p-3">Request</th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {items.map((item) => (
            <tr key={item.id} className="align-top">
              <td className="p-3 font-medium text-primary">{item.serialNo}</td>
              <td className="p-3">
                <div className="font-medium">{item.submittedByName}</div>
                <div className="text-xs text-muted-foreground">{item.submittedByEmail}</div>
                <div className="text-xs text-muted-foreground">{[item.submittedByDepartment, item.branch].filter(Boolean).join(", ")}</div>
              </td>
              <PayeeCell item={item} />
              <td className="p-3 whitespace-nowrap">{formatRupees(item.totalAmount)}</td>
              <td className="p-3 whitespace-nowrap">{formatDateOnly(item.requestDate)}</td>
              <td className="p-3">
                <RefundStatusCell standing={item.standing} />
              </td>
              <td className="p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Link
                    href={refundReviewPath(item.id)}
                    className={item.canDecide ? "rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground hover:bg-primary/90" : "rounded-md border px-3 py-1.5 text-xs font-medium text-foreground hover:bg-muted"}
                  >
                    {item.canDecide ? "Review" : "Details"}
                  </Link>
                  <PdfButtons id={item.id} />
                </div>
                {item.canDecide ? (
                  <div className="mt-2">
                    <RefundDecisionActions refundId={item.id} compact level={item.standing.waitingOn?.kind === "APPROVAL" ? item.standing.waitingOn.name : undefined} />
                  </div>
                ) : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Wrap>
  );
}

/** Finance's Refund Requests: Reference, Payee / Nature, Total, Date, Submitted By, Recommendation, Documents, Request. */
export function FinanceRefundsTable({ items }: { items: RefundListItem[] }) {
  return (
    <div className="overflow-x-auto rounded-md border bg-card">
      <table className="w-full min-w-[960px] text-left text-sm">
        <thead className="border-b bg-muted/60 text-xs uppercase tracking-wide text-muted-foreground">
          <tr>
            <th className="px-4 py-3">Reference</th>
            <th className="px-4 py-3">Payee / Nature</th>
            <th className="px-4 py-3 text-right">Total</th>
            <th className="px-4 py-3">Date</th>
            <th className="px-4 py-3">Submitted By</th>
            <th className="px-4 py-3">Recommendation</th>
            <th className="px-4 py-3">Documents</th>
            <th className="px-4 py-3">Request</th>
          </tr>
        </thead>
        <tbody>
          {items.length === 0 ? (
            <tr>
              <td colSpan={8} className="px-4 py-8 text-center text-muted-foreground">
                No Refund requests found.
              </td>
            </tr>
          ) : (
            items.map((item) => (
              <tr key={item.id} className="border-b align-top last:border-0 hover:bg-muted/40">
                <td className="px-4 py-3 whitespace-nowrap">
                  <Link href={refundPath(item.id)} className="font-medium text-primary hover:underline">
                    {item.serialNo}
                  </Link>
                  <div className="text-xs text-muted-foreground">{item.branch}</div>
                </td>
                <td className="px-4 py-3">
                  <div className="font-medium">{item.payeeName}</div>
                  <div className="mt-1 max-w-xs text-xs text-muted-foreground">{item.natureOfExpenditure}</div>
                </td>
                <td className="px-4 py-3 text-right whitespace-nowrap">{formatRupees(item.totalAmount)}</td>
                <td className="px-4 py-3 whitespace-nowrap">{formatDateOnly(item.requestDate)}</td>
                <td className="px-4 py-3">
                  <div>{item.submittedByName}</div>
                  <div className="text-xs text-muted-foreground">{item.submittedByEmail}</div>
                  <div className="text-xs text-muted-foreground">
                    {item.submittedByDepartment}. Recommending: {item.authorityName}
                  </div>
                </td>
                <td className="px-4 py-3 text-xs">
                  <RefundStatusChip standing={item.standing} />
                </td>
                <td className="px-4 py-3">
                  <RefundDocumentLinks documents={item.documents} compact />
                </td>
                <td className="px-4 py-3 whitespace-nowrap">
                  <PdfButtons id={item.id} />
                </td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}
