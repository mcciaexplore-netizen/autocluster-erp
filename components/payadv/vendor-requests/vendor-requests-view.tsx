import Link from "next/link";
import { formatDateOnly, formatIstDateTime } from "@/lib/payadv/date-time";
import type { ReviewRow, VendorRequestRow, VendorRequestsTab } from "@/lib/payadv/data/vendor-requests";
import { financeRequestPath } from "@/lib/payadv/links";
import { formatRupees, msmeStatusLabel, type VendorRequestState } from "@/lib/payadv/vendor-review/vendor-requests";
import { cn } from "@/lib/utils";
import { VendorRequestAction } from "./vendor-request-action";
import { VendorReviewAction } from "./vendor-review-action";

export const VENDOR_REQUESTS_PATH = "/payment-desk/vendor-requests";

/** Vendor Addition Requests: the "New Requests" tab (default) and the "Historical Review" tab (`?tab=review`). */
export function VendorRequestsView({
  tab,
  rows,
  reviewRows,
  pendingCount,
  msmeFollowUpCount,
}: {
  tab: VendorRequestsTab;
  rows: VendorRequestRow[];
  reviewRows: ReviewRow[];
  pendingCount: number;
  msmeFollowUpCount: number;
}) {
  return (
    <div className="flex flex-col gap-6">
      <div className="flex gap-1 border-b" role="tablist" aria-label="Vendor Addition Requests tabs">
        <TabLink href={VENDOR_REQUESTS_PATH} active={tab === "requests"}>
          New Requests{pendingCount > 0 ? ` (${pendingCount})` : ""}
        </TabLink>
        <TabLink href={`${VENDOR_REQUESTS_PATH}?tab=review`} active={tab === "review"}>
          Historical Review{reviewRows.length > 0 ? ` (${reviewRows.length})` : ""}
        </TabLink>
      </div>
      {tab === "requests" ? <NewRequestsTab rows={rows} pendingCount={pendingCount} msmeFollowUpCount={msmeFollowUpCount} /> : <HistoricalReviewTab rows={reviewRows} />}
    </div>
  );
}

function TabLink({ href, active, children }: { href: string; active: boolean; children: React.ReactNode }) {
  return (
    <Link
      href={href}
      role="tab"
      aria-selected={active}
      className={cn("-mb-px border-b-2 px-4 py-2.5 text-sm font-medium", active ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-primary")}
    >
      {children}
    </Link>
  );
}

function NewRequestsTab({ rows, pendingCount, msmeFollowUpCount }: { rows: VendorRequestRow[]; pendingCount: number; msmeFollowUpCount: number }) {
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap gap-3">
        <div className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950">
          <span className="font-medium">{pendingCount} pending</span> vendor addition request{pendingCount === 1 ? "" : "s"}.
        </div>
        {msmeFollowUpCount > 0 ? (
          <div className="rounded-xl border border-orange-300 bg-orange-50 px-4 py-3 text-sm text-orange-950">
            <span className="font-medium">{msmeFollowUpCount}</span> pending request{msmeFollowUpCount === 1 ? "" : "s"} still need MSME follow-up - no document on file yet.
          </div>
        ) : null}
      </div>

      {rows.length ? (
        <div className="flex flex-col gap-5">
          {rows.map((row) => (
            <article key={row.id} className="rounded-2xl border bg-card p-5">
              <div className="flex flex-col justify-between gap-4 md:flex-row md:items-start">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-title text-xl text-primary">{row.requestedName}</p>
                    <StateBadge state={row.state} />
                    {row.msmeFollowUp ? <span className="rounded-full bg-orange-100 px-2 py-0.5 text-xs font-medium text-orange-800">MSME follow-up needed</span> : null}
                    {row.detached ? <span className="rounded-full bg-gray-200 px-2 py-0.5 text-xs font-medium text-gray-700">No longer linked to its PA</span> : null}
                  </div>
                  <p className="mt-1 text-sm whitespace-pre-wrap text-muted-foreground">{row.requestedAddress}</p>
                  <p className="mt-1 text-xs text-muted-foreground">Vendor email: {row.requestedVendorEmail}</p>
                  {row.requestedGstin ? <p className="mt-1 text-xs text-muted-foreground">GSTIN: {row.requestedGstin}</p> : null}
                </div>
                <dl className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm md:text-right">
                  <div>
                    <dt className="text-xs tracking-wide text-muted-foreground uppercase">MSME Status</dt>
                    <dd className="font-medium text-primary">{msmeStatusLabel(row.msmeStatus)}</dd>
                  </div>
                  <div>
                    <dt className="text-xs tracking-wide text-muted-foreground uppercase">Payment Advice</dt>
                    <dd>
                      {row.adviceNo ? (
                        <Link href={financeRequestPath(row.requestId)} className="font-medium text-primary hover:underline">
                          {row.adviceNo}
                        </Link>
                      ) : (
                        "-"
                      )}
                    </dd>
                  </div>
                  <div className="col-span-2">
                    <dt className="text-xs tracking-wide text-muted-foreground uppercase">Requested by</dt>
                    <dd>
                      {row.requestedByName} ({row.requestedByEmail})
                    </dd>
                  </div>
                  <div className="col-span-2">
                    <dt className="text-xs tracking-wide text-muted-foreground uppercase">Requested</dt>
                    <dd>{formatIstDateTime(row.createdAt)}</dd>
                  </div>
                </dl>
              </div>

              {row.hasMsmeDocument ? (
                <a
                  href={`/api/payment-desk/vendor-requests/${row.id}/msme-document`}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-3 inline-block text-sm font-medium text-primary underline hover:no-underline"
                >
                  View MSME document
                </a>
              ) : null}

              {row.msmeEmailSentAt ? <p className="mt-2 text-sm text-muted-foreground">MSME request emailed to vendor on {formatIstDateTime(row.msmeEmailSentAt)}.</p> : null}

              {row.state === "Sent Back" && row.sentBackRemarks ? (
                <p className="mt-3 rounded-xl bg-secondary p-3 text-sm">
                  <span className="font-medium">Sent back:</span> {row.sentBackRemarks}
                </p>
              ) : null}

              {row.state === "Pending" && !row.detached ? (
                <VendorRequestAction
                  requestId={row.id}
                  currentName={row.requestedName}
                  currentAddress={row.requestedAddress}
                  currentGstin={row.requestedGstin}
                  hasMsmeDocument={row.hasMsmeDocument}
                  duplicates={row.duplicates}
                />
              ) : null}
            </article>
          ))}
        </div>
      ) : (
        <div className="rounded-2xl border border-dashed bg-card p-10 text-center">
          <p className="font-medium text-primary">No vendor addition requests yet.</p>
        </div>
      )}
    </div>
  );
}

function HistoricalReviewTab({ rows }: { rows: ReviewRow[] }) {
  return (
    <div className="flex flex-col gap-6">
      <div className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950">
        <span className="font-medium">
          {rows.length} submission{rows.length === 1 ? "" : "s"}
        </span>{" "}
        currently need vendor review. Every resolution is attributed to your login and written to the submission&apos;s audit trail.
      </div>

      {rows.length ? (
        <div className="flex flex-col gap-5">
          {rows.map((row) => (
            <article key={row.id} className="rounded-2xl border bg-card p-5">
              <div className="flex flex-col justify-between gap-4 md:flex-row md:items-start">
                <div>
                  <Link href={financeRequestPath(row.id)} className="font-title text-xl text-primary hover:underline">
                    {row.serialNo}
                  </Link>
                  <p className="mt-2 font-medium text-primary">{row.payeeName}</p>
                  <p className="mt-1 text-sm whitespace-pre-wrap text-muted-foreground">{row.payeeAddress}</p>
                </div>
                <dl className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm md:text-right">
                  <div>
                    <dt className="text-xs tracking-wide text-muted-foreground uppercase">Amount</dt>
                    <dd className="font-medium text-primary">{formatRupees(row.amount)}</dd>
                  </div>
                  <div>
                    <dt className="text-xs tracking-wide text-muted-foreground uppercase">Form date</dt>
                    <dd className="font-medium text-primary">{formatDateOnly(row.formDate)}</dd>
                  </div>
                  <div className="col-span-2">
                    <dt className="text-xs tracking-wide text-muted-foreground uppercase">Submitted</dt>
                    <dd>{formatIstDateTime(row.submittedAt)}</dd>
                  </div>
                </dl>
              </div>
              <VendorReviewAction adviceId={row.id} currentPayeeName={row.payeeName} currentPayeeAddress={row.payeeAddress} />
            </article>
          ))}
        </div>
      ) : (
        <div className="rounded-2xl border border-dashed bg-card p-10 text-center">
          <p className="font-medium text-primary">No submissions need vendor review.</p>
          <p className="mt-1 text-sm text-muted-foreground">Every regular Payment Advice is linked.</p>
        </div>
      )}
    </div>
  );
}

function StateBadge({ state }: { state: VendorRequestState }) {
  const styles = state === "Approved" ? "bg-success/10 text-success" : state === "Sent Back" ? "bg-destructive/10 text-destructive" : "bg-amber-100 text-amber-900";
  return <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium", styles)}>{state}</span>;
}
