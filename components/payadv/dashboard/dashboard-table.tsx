import Link from "next/link";
import { SubmissionDownloadButtons, type SubmissionAttachment } from "@/components/payadv/dashboard/download-buttons";
import { SentBackIndicators, StageAgingIndicator } from "@/components/payadv/dashboard/indicators";
import { StageBadge } from "@/components/payadv/dashboard/stage-badge";
import { stageFilterLabel } from "@/lib/payadv/dashboard/stages";
import type { DashboardRow } from "@/lib/payadv/dashboard/rows";
import { formatIstDate } from "@/lib/payadv/date-time";
import { approvalPath, requestEditPath, requestPath, requestPdfPath } from "@/lib/payadv/links";

/** Which dashboard tab the table belongs to: it decides the columns (the original's, tab by tab). */
export type DashboardTableVariant = "pending" | "history" | "requests" | "team";

const money = (value: string) => `₹ ${Number(value).toLocaleString("en-IN", { minimumFractionDigits: 2 })}`;

/** "CASH/ORG/2026-27/0049" with a line-break opportunity after each "/" so the Reference column wraps at the slashes. Text and copy-paste are unchanged. */
const withSlashBreaks = (reference: string) =>
  reference.split("/").map((part, index, parts) => (
    <span key={index}>
      {part}
      {index < parts.length - 1 ? (
        <>
          /<wbr />
        </>
      ) : null}
    </span>
  ));

const viewButton = "inline-flex rounded-md bg-primary px-3 py-2 text-xs font-medium text-primary-foreground hover:bg-primary/90";

/**
 * The submissions table of the Authority / Team dashboards (one component for Pending, History, My requests and Team, so the columns
 * cannot drift). Pending/History rows open the approver's page (`approvals/[id]`); My requests / Team rows open the request page.
 * A server component: nothing here can be tampered with in the browser. `attachments` (file names only) feeds the Download column.
 */
export function DashboardTable({ rows, variant, attachments = {} }: { rows: DashboardRow[]; variant: DashboardTableVariant; attachments?: Record<string, SubmissionAttachment[]> }) {
  const pending = variant === "pending";
  const history = variant === "history";
  const mine = variant === "requests";
  const showDownloads = mine || variant === "team";
  const openHref = (row: DashboardRow) => (pending || history ? approvalPath(row.id) : requestPath(row.id));
  return (
    <div className="overflow-x-auto rounded-lg border">
      <table className="w-full text-left text-sm">
        <thead className="bg-muted/60 text-xs text-muted-foreground uppercase">
          <tr>
            <th className="p-3">Reference</th>
            <th className="p-3">Payee / Particulars</th>
            <th className="p-3">Amount</th>
            <th className="p-3">Submitted</th>
            <th className="p-3">{history ? "Decision" : pending ? "Action" : "Current Stage"}</th>
            {showDownloads ? <th className="p-3">Download</th> : null}
            {history ? (
              <>
                <th className="p-3">Current Stage</th>
                <th className="p-3">Action</th>
              </>
            ) : null}
          </tr>
        </thead>
        <tbody className="divide-y">
          {rows.map((row) => (
            <tr key={row.id} className="align-top">
              <td className="p-3 font-medium text-primary">
                {showDownloads ? (
                  <Link href={openHref(row)} className="hover:underline">
                    {withSlashBreaks(row.reference)}
                  </Link>
                ) : (
                  row.reference
                )}
              </td>
              <td className={`p-3 ${showDownloads ? "max-w-[10rem] xl:max-w-[14rem]" : ""}`}>
                <div className={`font-medium ${showDownloads ? "truncate" : ""}`} title={row.payeeName}>
                  {row.payeeName}
                </div>
                <div className={`mt-1 max-w-xs text-xs text-muted-foreground ${showDownloads ? "line-clamp-2" : ""}`} title={row.particulars}>
                  {row.particulars}
                </div>
                {pending && row.revisionCount >= 1 ? (
                  <div className="mt-2 max-w-sm rounded border border-amber-200 bg-amber-50 px-2 py-1.5 text-xs text-amber-900">
                    <strong>Resubmission - revision {row.revisionCount}</strong>
                    {row.adminRemarks ? <div className="mt-1">Previous remarks: {row.adminRemarks}</div> : null}
                  </div>
                ) : null}
              </td>
              <td className="p-3 whitespace-nowrap">{money(row.amount)}</td>
              <td className="p-3 whitespace-nowrap">
                {!mine ? (
                  <div className={showDownloads ? "max-w-[5.5rem] truncate" : ""} title={row.submittedBy}>
                    {row.submittedBy}
                  </div>
                ) : null}
                <div className="text-xs text-muted-foreground">{formatIstDate(row.submittedAt)}</div>
              </td>
              <td className="p-3">
                {pending ? (
                  <div className="flex flex-col items-start gap-2">
                    <StageBadge stage={row.stageLabel} />
                    <StageAgingIndicator aging={row.aging} />
                    <Link href={openHref(row)} className={viewButton}>
                      View
                    </Link>
                  </div>
                ) : history ? (
                  row.decision ? (
                    <div className="text-xs">
                      <StageBadge stage={row.decision.badgeStage} label={row.decision.badgeLabel} />
                      {row.decision.levelName ? <div className="mt-1 text-muted-foreground">{row.decision.levelName}</div> : null}
                      <div className="mt-1 text-muted-foreground">{formatIstDate(row.decision.at)}</div>
                      {row.decision.remarks ? <div className="mt-1 max-w-xs text-muted-foreground">{row.decision.remarks}</div> : null}
                    </div>
                  ) : (
                    <span className="text-xs text-muted-foreground">-</span>
                  )
                ) : (
                  <div className="text-xs">
                    <StageBadge stage={row.stageLabel} />
                    <div>
                      <StageAgingIndicator aging={row.aging} />
                    </div>
                    {row.status === "SENT_BACK" ? (
                      <div className="mt-2">
                        <SentBackIndicators status={row.sentBack} />
                      </div>
                    ) : null}
                    {row.adminRemarks ? <div className="mt-2 max-w-xs rounded bg-amber-50 px-2 py-1 text-amber-800">Sent-back remarks: {row.adminRemarks}</div> : null}
                    {mine && row.status === "SENT_BACK" ? (
                      <div className="mt-2">
                        <Link href={requestEditPath(row.id)} className={viewButton}>
                          Edit &amp; Resubmit
                        </Link>
                      </div>
                    ) : null}
                  </div>
                )}
              </td>
              {showDownloads ? (
                <td className="p-3">
                  <SubmissionDownloadButtons attachments={attachments[row.id] ?? []} pdfHref={requestPdfPath(row.id)} pdfLabel={`Download ${row.typeLabel}`} />
                </td>
              ) : null}
              {history ? (
                <>
                  {/* Where the request is now, named and coloured exactly like the stage filter above. */}
                  <td className="p-3">
                    <StageBadge stage={row.stageLabel} label={stageFilterLabel(row.stageLabel)} />
                  </td>
                  <td className="p-3">
                    <Link href={openHref(row)} className={viewButton}>
                      View
                    </Link>
                  </td>
                </>
              ) : null}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
