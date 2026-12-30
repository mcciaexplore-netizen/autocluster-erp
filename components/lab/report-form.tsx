"use client";

import Link from "next/link";
import { useState } from "react";
import { HistoryButton } from "@/components/common/history-button";
import { useAskReason } from "@/components/common/reason-dialog";
import { FormDialog, Tag, fieldCls, useAct } from "@/components/projects/ui";
import { textareaCls } from "@/components/quotations/ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  askReportEditAction,
  cancelReportAction,
  chooseReportLayoutAction,
  decideReportAction,
  issueReportAction,
  queueReportEmailAction,
  recordCalibrationReasonAction,
  recordDisposalAction,
  saveAmendmentAction,
  saveReportAction,
  sendReportForReviewAction,
  withdrawReportRequestAction,
} from "@/lib/actions/lab-report";
import type { ActionResult } from "@/lib/actions/run-action";
import { notCoveredLine } from "@/lib/documents/nabl";
import { calibrationWarnings } from "@/lib/lab/calibration";
import { FORMAT_SHORT, REPORT_FORMATS } from "@/lib/lab/report-format";
import { LIMIT } from "@/lib/lab/limits";
import { NO_REVIEWER } from "@/lib/lab/reviewers";
import { REPORT_STATUS_LABEL, reportPdfHref, type ReportStatus } from "@/lib/lab/report";
import type { ReportContent } from "@/lib/lab/types";
import type { ReportView } from "@/lib/lab/views";
import type { BlobEnv } from "@/lib/files";
import { formatDate } from "@/lib/format";
import { Notice } from "./chrome";
import { ReportPdfButtons } from "./report-pdf-buttons";
import { ReportSheet } from "./report-sheet";

const TONE: Record<string, "plain" | "info" | "ok" | "soon" | "cancelled"> = { DRAFT: "plain", IN_REVIEW: "soon", REVIEWED: "info", AUTHORISED: "info", ISSUED: "ok", AMENDING: "soon", CANCELLED: "cancelled" };
const indiaToday = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

export function ReportForm({ data, uploadEnv }: { data: ReportView; uploadEnv: BlobEnv }) {
  const { pending, run } = useAct();
  const [reasonDialog, askReason] = useAskReason();
  const [c, setC] = useState<ReportContent>(data.content);
  // What the server holds from this form's last save (the server trims the text, so it is not compared with what the server sends back).
  const [saved, setSaved] = useState(() => JSON.stringify(data.content));
  const [mailOpen, setMailOpen] = useState(false);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [reviewer, setReviewer] = useState(data.reviewerDefault ?? "");
  const [mail, setMail] = useState({ toEmail: data.customerEmail, subject: `Test report ${data.number}`, body: `Dear ${data.content.kindAttention || "Sir/Madam"},\n\nPlease find the test report ${data.number} attached.\n\nRegards` });
  const readOnly = data.viewingVersion !== null || !(data.can.edit || data.can.amend);
  const testDate = c.annex1.date ?? c.reportDate ?? indiaToday();
  // The machines of Annexure 1 and of each test of a sample-wise report (each against the day of its own test).
  const warnings = [...new Set([...calibrationWarnings(c.annex1.equipment, testDate, formatDate), ...c.tests.flatMap((t) => calibrationWarnings(t.equipment, t.date ?? testDate, formatDate))])];
  const status = data.shownStatus as ReportStatus;
  const flow = data.flow;
  // An amendment needs a calibration reason of its own: the one recorded for the first authorisation does not count for it.
  const noteHere = !!data.calibrationNote && (status !== "AMENDING" || data.calibrationNoteFor === data.amendNo + 1);
  // Issue #97: an amendment under way (open, in review, or authorised and not yet issued) while the customer holds an earlier version.
  const amendingIssued = data.issuedAmendNo !== null && data.status !== "ISSUED" && data.viewingVersion === null;

  const save = () => (data.can.amend ? run(() => saveAmendmentAction(data.id, c), "The amendment is saved. Send it for review when it is ready.", () => setSaved(JSON.stringify(c))) : run(() => saveReportAction(data.id, c), "Saved.", () => setSaved(JSON.stringify(c))));

  const [issueOpen, setIssueOpen] = useState(false);
  const issue = () => run(() => issueReportAction(data.id), data.issuedAmendNo !== null ? `Amendment ${data.amendNo} is issued. The earlier version is superseded.` : "The report is issued. The PDF can be downloaded now.", () => setIssueOpen(false));

  /** The review is of the saved report, so what is on the screen is saved first. */
  const sendForReview = () =>
    run(async () => {
      const result = data.can.amend ? await saveAmendmentAction(data.id, c) : await saveReportAction(data.id, c);
      if (!result.ok) return result;
      setSaved(JSON.stringify(c));
      const sent = await sendReportForReviewAction(data.id, reviewer || null);
      if (sent.ok) setReviewOpen(false);
      return sent;
    }, "Sent for review.");

  /** The layout of this one report. It saves the report with what is on the screen and makes the parts the other layout needs. */
  const chooseLayout = (choice: string) =>
    run(
      () => chooseReportLayoutAction(data.id, choice, c),
      "The layout is changed and the report is saved.",
      (r) => {
        setC(r.content as ReportContent);
        setSaved(JSON.stringify(r.content));
      },
    );

  async function ask(title: string, description: string, confirmLabel: string, fn: (reason: string) => Promise<ActionResult<unknown>>, ok: string) {
    const reason = await askReason({ title, description, confirmLabel });
    if (reason) run(() => fn(reason), ok);
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2 print:hidden">
        <h1 className="text-2xl font-semibold wrap-anywhere">Test report {data.number}</h1>
        <Tag tone={TONE[status] ?? "plain"}>{REPORT_STATUS_LABEL[status] ?? status}</Tag>
        {data.amendNo > 0 ? <Tag tone="soon">Amendment {data.amendNo}</Tag> : null}
        <span className="text-sm text-muted-foreground">
          <Link href={`/lab/job-cards/${data.cardId}`} className="font-medium text-primary underline-offset-2 hover:underline">
            Job card
          </Link>{" "}
          ·{" "}
          <Link href={`/projects/${data.projectId}`} className="font-medium text-primary underline-offset-2 hover:underline">
            {data.projectRef}
          </Link>
        </span>
        {data.siblings.length ? (
          <span className="text-sm text-muted-foreground">
            Other samples:{" "}
            {data.siblings.map((s, i) => (
              <span key={s.id}>
                {i ? ", " : ""}
                <Link href={`/lab/reports/${s.id}`} className="font-medium text-primary underline-offset-2 hover:underline">
                  {s.number}
                </Link>
              </span>
            ))}
          </span>
        ) : null}
      </div>

      {data.viewingVersion !== null ? (
        <Notice tone="warn">
          You are looking at {data.viewingVersion === 0 ? "the report as it was first authorised" : `Amendment ${data.viewingVersion}`}. It cannot be changed.{" "}
          <Link href={`/lab/reports/${data.id}`} className="font-medium underline">
            Back to the current report
          </Link>
        </Notice>
      ) : null}
      {flow ? (
        <Notice>
          {flow.kind === "REVIEW" ? "Waiting for review and authorisation." : "A request to change this report is waiting."} <strong>{flow.waitingFor}</strong>
        </Notice>
      ) : null}
      {warnings.length && !noteHere && (status === "DRAFT" || status === "IN_REVIEW" || status === "REVIEWED" || status === "AMENDING") ? (
        <Notice tone="warn">
          <strong>Calibration:</strong>
          <ul className="mt-1 list-disc pl-5">
            {warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
          {data.maintenanceBlock ? (
            <p className="mt-1">
              Maintenance&apos;s policy (Settings &gt; Maintenance) does not allow a machine without a valid calibration to be used. {status === "AMENDING" ? "The amendment cannot be saved" : "The report cannot be authorised"} until the machine&apos;s calibration is recorded (Maintenance &gt; Machines).
            </p>
          ) : !data.allowExpiredCalibration ? (
            <p className="mt-1">
              Authorising with an expired calibration is switched off (Settings &gt; Lab work). {status === "AMENDING" ? "The amendment cannot be saved" : "The report cannot be authorised"} until the machine&apos;s calibration date is put right (Settings &gt; Projects, machine list).
            </p>
          ) : status === "AMENDING" ? (
            <p className="mt-1">The amendment can only be saved after the person who approved the change records why it may go ahead (a box on this page).</p>
          ) : (
            <p className="mt-1">The report can go for review, but the authoriser has to record a reason before authorising it.</p>
          )}
        </Notice>
      ) : null}
      {data.nabl && !data.nabl.covered && data.viewingVersion === null && status !== "ISSUED" && status !== "CANCELLED" ? (
        <Notice tone="warn">
          <strong>Not covered by the NABL scope:</strong> {data.nabl.missing.join(", ")}. The report can still be issued. It is printed without the NABL mark and says so.
          {data.content.ulrNo.trim() ? " It has a ULR number: please check that this report should carry one." : ""}
        </Notice>
      ) : null}
      {noteHere ? (
        <Notice>
          <strong>Calibration reason recorded by {data.calibrationNoteBy}:</strong> {data.calibrationNote}
        </Notice>
      ) : null}
      {data.can.calibrationReason ? (
        <Notice tone="warn">
          {status === "AMENDING" ? "You approved the change to this report. If a machine on the amended report has no valid calibration date, record why it may go ahead (needed before the amendment can be saved)." : "You authorise this report, and a machine on it has no valid calibration date."}{" "}
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={pending}
            onClick={() =>
              ask(
                status === "AMENDING" ? "Why may this amendment go ahead?" : "Why may this report go ahead?",
                "A machine has no valid calibration due date. This reason is kept in History and printed as a note on the annexure.",
                "Record the reason",
                (r) => recordCalibrationReasonAction(data.id, r),
                status === "AMENDING" ? "The reason is recorded. The amendment can be saved now." : "The reason is recorded. You can authorise now.",
              )
            }
          >
            Record the reason
          </Button>
        </Notice>
      ) : null}
      {status === "AMENDING" && data.can.amend ? <Notice>The change was approved. Make the change, save it, then send it for review: Amendment {data.amendNo + 1} is reviewed and authorised again, and the HOD issues it.</Notice> : null}
      {amendingIssued ? (
        <Notice>
          {data.issuedAmendNo === 0 ? "The report as first issued" : `Amendment ${data.issuedAmendNo}`} is still the valid one: the PDF and the email to the customer are of that version until the HOD issues
          the amendment. Then it is marked superseded and is not sent any more.
        </Notice>
      ) : null}

      {data.can.chooseLayout ? (
        <label className="flex flex-wrap items-center gap-2 text-sm print:hidden">
          <span className="font-medium">Layout of this report</span>
          <select className="h-10 rounded-xl border border-input bg-card px-3 text-sm" value={data.layoutChoice} disabled={pending} onChange={(e) => chooseLayout(e.target.value)}>
            <option value="">{`Follow the department (${FORMAT_SHORT[data.deptFormat]})`}</option>
            {REPORT_FORMATS.map((f) => (
              <option key={f} value={f}>
                {FORMAT_SHORT[f]}
              </option>
            ))}
          </select>
          <span className="text-muted-foreground">Changing it saves the report. It prints in this layout.</span>
        </label>
      ) : data.layoutChoice ? (
        <p className="text-sm text-muted-foreground print:hidden">This report prints in the {FORMAT_SHORT[data.layoutChoice]} layout (chosen for this report; its department&apos;s is {FORMAT_SHORT[data.deptFormat]}).</p>
      ) : null}

      <div className="flex flex-wrap items-center gap-2 print:hidden">
        {data.can.edit || data.can.amend ? (
          <Button type="button" disabled={pending} onClick={save}>
            {pending ? "Saving…" : data.can.amend ? "Save the amendment" : "Save"}
          </Button>
        ) : null}
        {data.can.send ? (
          <Button type="button" variant="secondary" disabled={pending} onClick={() => setReviewOpen(true)}>
            {data.can.amend ? "Send the amendment for review" : "Send for review"}
          </Button>
        ) : null}
        {flow?.mine ? (
          <>
            <Button type="button" disabled={pending} onClick={() => ask(flow.kind === "EDIT" ? "Approve this change?" : flow.stage === "FIRST" ? "Review this report" : "Authorise this report", flow.kind === "EDIT" ? "Write why you agree to this change." : "Write a short note about your check. It is kept in the history.", "Approve", (r) => decideReportAction(flow.requestId, "APPROVE", r), "Done.")}>
              {flow.kind === "EDIT" ? "Approve the change" : flow.stage === "FIRST" ? "Review (approve)" : "Authorise"}
            </Button>
            <Button type="button" variant="outline" disabled={pending} onClick={() => ask("Reject?", "Write what is wrong, so it can be put right.", "Reject", (r) => decideReportAction(flow.requestId, "REJECT", r), "Rejected.")}>
              Reject
            </Button>
          </>
        ) : null}
        {flow && data.can.withdraw ? (
          <Button type="button" variant="ghost" disabled={pending} onClick={() => ask("Withdraw the request?", "Only the person who asked can withdraw it.", "Withdraw", (r) => withdrawReportRequestAction(flow.requestId, r), "Withdrawn.")}>
            Withdraw the request
          </Button>
        ) : null}
        {data.can.issue ? (
          <Button type="button" disabled={pending} onClick={() => (data.nabl && !data.nabl.covered ? setIssueOpen(true) : issue())}>
            {data.issuedAmendNo !== null ? `Issue amendment ${data.amendNo}` : "Issue the report"}
          </Button>
        ) : null}
        {data.can.askEdit ? (
          <Button type="button" variant="outline" disabled={pending} onClick={() => ask("Ask to change this report", "After authorisation a report is changed only through an approved request (the HOD, then the AGM). Please say what has to change and why.", "Ask for approval", (r) => askReportEditAction(data.id, r), "Your request is sent for approval.")}>
            Ask to change (amendment)
          </Button>
        ) : null}
        {data.can.cancel ? (
          <Button type="button" variant="ghost" disabled={pending} onClick={() => ask("Cancel this report?", "The number is not used again.", "Cancel the report", (r) => cancelReportAction(data.id, r), "Cancelled.")}>
            Cancel this report
          </Button>
        ) : null}
        {data.can.mail ? (
          <Button type="button" variant="outline" onClick={() => setMailOpen(true)}>
            Email to the customer
          </Button>
        ) : null}
        <span className="ml-auto flex flex-wrap items-center gap-1">
          <HistoryButton kind="lab_report" id={data.id} name={data.number} />
          {/* Preview, Print and PDF are the same file, the ACDRI layout: the screen is never what is printed. */}
          <ReportPdfButtons
            pdfHref={reportPdfHref(data.id, data.pdfVersion)}
            previewHref={reportPdfHref(data.id, data.viewingVersion, true)}
            pdfNotIssued={data.pdfNotIssued}
            previewDiffers={data.viewingVersion === null && data.notIssued && !data.pdfNotIssued}
            unsaved={!readOnly && JSON.stringify(c) !== saved}
          />
        </span>
      </div>

      <FormDialog open={issueOpen} onOpenChange={setIssueOpen} title="Issue without the NABL mark?" submitLabel="Issue without the NABL mark" pending={pending} onSubmit={issue}>
        <p className="wrap-anywhere">
          Not covered by the lab&apos;s NABL scope: <strong>{data.nabl?.missing.join(", ")}</strong>.
        </p>
        <p className="text-sm text-muted-foreground wrap-anywhere">The report prints without the NABL mark, with this sentence: “{data.nabl ? notCoveredLine(data.nabl) : ""}” If the test is accredited, add it under Documents &amp; NABL &gt; NABL scope first.</p>
      </FormDialog>

      <ReportSheet data={data} c={c} setC={setC} readOnly={readOnly} uploadEnv={uploadEnv} testDate={testDate} status={data.status} />

      <section className="rounded-2xl border bg-card p-4 print:hidden">
        <h3 className="mb-2 text-base font-semibold text-primary">Versions</h3>
        {data.versions.length ? (
          <ul className="flex flex-col divide-y text-sm">
            {data.versions.map((v) => (
              <li key={v.amendNo} className="flex flex-wrap items-center gap-2 py-2">
                <span className="font-medium">{v.amendNo === 0 ? "As authorised" : `Amendment ${v.amendNo}`}</span>
                {v.supersededAt ? <Tag tone="cancelled">Superseded</Tag> : v.issuedAt ? <Tag tone="ok">Issued</Tag> : <Tag tone="soon">Not issued yet</Tag>}
                <span className="text-muted-foreground">
                  {v.byName} · {formatDate(v.at)}
                </span>
                {v.reason ? <span className="w-full text-muted-foreground wrap-anywhere">{v.reason}</span> : null}
                <Link href={data.viewingVersion === v.amendNo ? `/lab/reports/${data.id}` : `/lab/reports/${data.id}?version=${v.amendNo}`} className="text-primary underline-offset-2 hover:underline">
                  {data.viewingVersion === v.amendNo ? "Show the current report" : "View this version"}
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">The first version is kept when the report is authorised. Each amendment adds another; none is ever deleted.</p>
        )}
      </section>

      <section className="rounded-2xl border bg-card p-4 print:hidden">
        <h3 className="mb-2 text-base font-semibold text-primary">Sample</h3>
        {data.retentionOn ? (
          <p className="text-sm">
            Keep the sample until <strong>{formatDate(data.retentionOn)}</strong>.{" "}
            {data.disposedAt ? (
              <>
                Disposed on {formatDate(data.disposedAt)}
                {data.disposalNote ? `: ${data.disposalNote}` : "."}
              </>
            ) : null}
          </p>
        ) : (
          <p className="text-sm text-muted-foreground">The retention date shows once the report has a date.</p>
        )}
        {data.can.dispose ? (
          <Button type="button" variant="outline" size="sm" className="mt-2" disabled={pending} onClick={() => ask("Record that the sample was disposed of", "Write what was done with it (disposed, returned...).", "Record", (r) => recordDisposalAction(data.id, r), "Recorded.")}>
            Record sample disposal
          </Button>
        ) : null}
      </section>

      {data.issuedAmendNo !== null || data.outbox.length ? (
        <section className="rounded-2xl border bg-card p-4 print:hidden">
          <h3 className="mb-2 text-base font-semibold text-primary">Outbox</h3>
          <p className="mb-2 text-sm text-muted-foreground">Email is not connected yet, so the email waits here. You can read it and download the PDF to send it yourself. The invoice goes with the report once Invoices are built (a later module).</p>
          {data.outbox.length ? (
            <ul className="flex flex-col divide-y">
              {data.outbox.map((o) => (
                <li key={o.id} className="py-2 text-sm">
                  <span className="font-medium wrap-anywhere">{o.subject}</span> to {o.toEmail} · {formatDate(o.createdAt)}{" "}
                  {o.amendNo > 0 ? <span className="text-muted-foreground">(Amendment {o.amendNo}) </span> : null}
                  <Tag tone={o.status === "SENT" ? "ok" : o.status === "FAILED" ? "special" : o.status === "SUPERSEDED" ? "cancelled" : "soon"}>
                    {o.status === "WAITING" ? "Waiting (not connected)" : o.status === "SENT" ? "Sent" : o.status === "SUPERSEDED" ? "Not sent: superseded by a later amendment" : "Failed"}
                  </Tag>
                  <pre className="mt-1 max-h-40 overflow-auto rounded-lg bg-muted/50 p-2 text-xs wrap-anywhere whitespace-pre-wrap">{o.body}</pre>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">Nothing is waiting.</p>
          )}
        </section>
      ) : null}

      <FormDialog open={mailOpen} onOpenChange={setMailOpen} title="Email the report to the customer" description="It waits in the outbox until email is connected. The PDF is attached when it goes out." pending={pending} submitLabel="Put in the outbox" onSubmit={() => run(() => queueReportEmailAction(data.id, mail), "It is in the outbox.", () => setMailOpen(false))}>
        <label className="flex flex-col gap-1.5 text-base font-medium">
          To
          <Input type="email" value={mail.toEmail} maxLength={200} onChange={(e) => setMail({ ...mail, toEmail: e.target.value })} />
        </label>
        <label className="flex flex-col gap-1.5 text-base font-medium">
          Subject
          <Input value={mail.subject} maxLength={200} onChange={(e) => setMail({ ...mail, subject: e.target.value })} />
        </label>
        <label className="flex flex-col gap-1.5 text-base font-medium">
          Message
          <textarea className={textareaCls} rows={6} maxLength={LIMIT.text} value={mail.body} onChange={(e) => setMail({ ...mail, body: e.target.value })} />
        </label>
      </FormDialog>
      <FormDialog
        open={reviewOpen}
        onOpenChange={setReviewOpen}
        title="Send the report for review"
        description="Choose who reviewed the report. Only Assistant Managers and the head of this department are listed, and never the person who tested it."
        pending={pending}
        submitLabel="Send for review"
        onSubmit={sendForReview}
      >
        <label className="flex flex-col gap-1.5 text-base font-medium">
          Reviewed by
          <select className={fieldCls} value={reviewer} onChange={(e) => setReviewer(e.target.value)}>
            <option value="">Choose a reviewer</option>
            {data.reviewerChoices.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({p.kind === "HEAD" ? "Head" : "Assistant Manager"})
              </option>
            ))}
          </select>
        </label>
        {data.reviewerChoices.length === 0 ? <p className="text-sm text-destructive">{NO_REVIEWER}</p> : null}
      </FormDialog>
      {reasonDialog}
    </div>
  );
}
