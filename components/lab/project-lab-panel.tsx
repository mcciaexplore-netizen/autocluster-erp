"use client";

import { FlaskConical } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Tag, useAct } from "@/components/projects/ui";
import { Panel } from "@/components/quotations/ui";
import { Button } from "@/components/ui/button";
import { openJobCardAction } from "@/lib/actions/lab-jobcard";
import { REPORT_STATUS_LABEL, type ReportStatus } from "@/lib/lab/report";
import type { LabPanel } from "@/lib/lab-report-data";
import { Notice } from "./chrome";

const DOC_TONE = (s: string) => (s === "APPROVED" ? "ok" : s === "CHECKED" ? "info" : "plain");
const DOC_WORD = (s: string) => (s === "APPROVED" ? "Approved" : s === "CHECKED" ? "Checked" : "Draft");
const linkCls = "font-medium text-primary underline-offset-2 hover:underline wrap-anywhere";

/**
 * Lab work on the project page: the job card, the raw data sheets and the test reports, and a hint when a project step could be ticked.
 * Nothing is ticked here: the Execution team marks the steps themselves.
 */
export function ProjectLabPanel({ lab, projectId }: { lab: LabPanel; projectId: string }) {
  const { pending, run } = useAct();
  const router = useRouter();
  return (
    <Panel title="Lab work" icon={FlaskConical} action={<Link href="/lab" className="text-sm font-medium text-primary underline-offset-2 hover:underline">All lab work</Link>}>
      {lab.numberNotice ? <Notice tone="warn">{lab.numberNotice}</Notice> : null}
      <div className="flex flex-col gap-3 text-sm">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium">Job card:</span>
          {lab.card ? (
            <>
              <Link href={`/lab/job-cards/${lab.card.id}`} className={linkCls}>
                Open the job card
              </Link>
              <Tag tone={DOC_TONE(lab.card.status)}>{DOC_WORD(lab.card.status)}</Tag>
              {lab.card.amendNo ? <Tag tone="soon">Amendment A{lab.card.amendNo}</Tag> : null}
              {lab.card.reworkNo ? <Tag tone="special">Rework R{lab.card.reworkNo}</Tag> : null}
            </>
          ) : lab.can.open ? (
            <Button type="button" size="sm" disabled={pending} onClick={() => run(() => openJobCardAction(projectId), undefined, (r) => router.push(`/lab/job-cards/${r.id}`))}>
              {pending ? "Opening…" : "Open the job card"}
            </Button>
          ) : (
            <span className="text-muted-foreground">Not opened yet.</span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium">Raw data sheets:</span>
          {lab.sheets.length ? (
            lab.sheets.map((s) => (
              <span key={s.id} className="inline-flex items-center gap-1.5">
                <Link href={`/lab/sheets/${s.id}`} className={linkCls}>
                  {s.testName}
                </Link>
                <Tag tone={DOC_TONE(s.status)}>{DOC_WORD(s.status)}</Tag>
              </span>
            ))
          ) : (
            <span className="text-muted-foreground">None yet. Make one from the job card.</span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium">Test reports:</span>
          {lab.reports.length ? (
            lab.reports.map((r) => (
              <span key={r.id} className="inline-flex items-center gap-1.5">
                <Link href={`/lab/reports/${r.id}`} className={linkCls}>
                  {r.number}
                </Link>
                <Tag tone={r.shown === "ISSUED" ? "ok" : r.shown === "DRAFT" ? "plain" : "info"}>{REPORT_STATUS_LABEL[r.shown as ReportStatus] ?? r.shown}</Tag>
              </span>
            ))
          ) : (
            <span className="text-muted-foreground">None yet. Start one from the job card.</span>
          )}
        </div>
        {lab.hints.rawDataSheet ? <Notice>The raw data sheet is approved. You can now mark the step &quot;Raw Data Sheet&quot; (step 20) as done in the steps above.</Notice> : null}
        {lab.hints.reportToCustomer ? <Notice>The test report is issued. You can now mark the step &quot;Report, invoice, customer feedback link etc. to customer&quot; (step 25) as done once it has been sent.</Notice> : null}
      </div>
    </Panel>
  );
}
