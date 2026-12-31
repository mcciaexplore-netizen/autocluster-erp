"use client";

import Link from "next/link";
import { useState } from "react";
import { Tag, useAct } from "@/components/projects/ui";
import { useAskReason } from "@/components/common/reason-dialog";
import { Button } from "@/components/ui/button";
import { recordDisposalAction } from "@/lib/actions/lab-report";
import { REPORT_STATUS_LABEL, type ReportStatus } from "@/lib/lab/report";
import type { LabHome } from "@/lib/lab-report-data";
import { formatDate } from "@/lib/format";
import { waitingFirst } from "@/lib/lab/waiting-first";
import { Notice } from "./chrome";

const DOC_TONE = (s: string) => (s === "APPROVED" ? "ok" : s === "CHECKED" ? "info" : "plain");
const DOC_WORD = (s: string) => (s === "APPROVED" ? "Approved" : s === "CHECKED" ? "Checked, waiting for approval" : "Draft");

function Section({ title, hint, children, count, waiting }: { title: string; hint?: string; children: React.ReactNode; count: number; waiting: number }) {
  return (
    <section className="rounded-2xl border bg-card p-4">
      <h2 className="text-lg font-semibold text-primary">
        {title} <span className="text-sm font-normal text-muted-foreground">({waiting ? `${waiting} waiting, ` : ""}{count} in all)</span>
      </h2>
      {hint ? <p className="mb-2 text-sm text-muted-foreground">{hint}</p> : null}
      {children}
    </section>
  );
}

const ReportTag = ({ shown }: { shown: string }) => (
  <Tag tone={shown === "ISSUED" ? "ok" : shown === "CANCELLED" ? "cancelled" : shown === "DRAFT" ? "plain" : "info"}>{REPORT_STATUS_LABEL[shown as ReportStatus] ?? shown}</Tag>
);

/** A list with what waits for someone first, then the finished ones, of which only the first ten show until asked for. */
function useSplit<T>(items: readonly T[], finished: (x: T) => boolean) {
  const [all, setAll] = useState(false);
  const s = waitingFirst(items, finished, all);
  return { ...s, all, toggle: () => setAll((v) => !v) };
}

function ShowAll({ split }: { split: { hidden: number; done: number; all: boolean; toggle: () => void } }) {
  if (!split.hidden && !split.all) return null;
  return (
    <Button type="button" variant="ghost" size="sm" className="mt-2" onClick={split.toggle}>
      {split.all ? "Show fewer" : `Show all (${split.hidden} more finished)`}
    </Button>
  );
}

const approved = (x: { status: string }) => x.status === "APPROVED";

const linkCls = "font-medium text-primary underline-offset-2 hover:underline wrap-anywhere";

export function LabHomeView({ data }: { data: LabHome }) {
  const { pending, run } = useAct();
  const [reasonDialog, askReason] = useAskReason();
  const feasibility = useSplit(data.feasibility, approved);
  const cards = useSplit(data.cards, approved);
  const sheets = useSplit(data.sheets, approved);
  const reports = useSplit(data.reports, (r) => r.shown === "ISSUED" || r.shown === "CANCELLED");
  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-2xl font-semibold">Lab work</h1>
        <p className="text-muted-foreground">Feasibility forms, job cards, raw data sheets and test reports. A job card is opened from the project page; a feasibility form from the enquiry.</p>
      </div>
      {data.numberNotice ? <Notice tone="warn">{data.numberNotice}</Notice> : null}

      {data.due.length ? (
        <section aria-label="Samples due for disposal" className="rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3 text-amber-950">
          <h2 className="font-semibold">Samples due for disposal ({data.due.length})</h2>
          <p className="text-sm">
            Samples are kept {data.retentionMonths} month{data.retentionMonths === 1 ? "" : "s"} after the report date. Dispose of them, then record it.
          </p>
          <ul className="flex flex-col divide-y divide-amber-200">
            {data.due.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center gap-2 py-2 text-sm">
                <Link href={`/lab/reports/${d.id}`} className={linkCls}>
                  {d.number}
                </Link>
                <span className="text-amber-900 wrap-anywhere">{d.customer}</span>
                <Tag tone={d.overdueDays > 0 ? "late" : "soon"}>{d.overdueDays > 0 ? `${d.overdueDays} day${d.overdueDays === 1 ? "" : "s"} overdue` : "Due today"}</Tag>
                <span className="text-amber-900">due {formatDate(d.dueOn)}</span>
                {data.can.dispose ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="ml-auto"
                    disabled={pending}
                    onClick={async () => {
                      const note = await askReason({ title: "Record that the sample was disposed of", description: "Write what was done with it (disposed, returned...).", confirmLabel: "Record" });
                      if (note) run(() => recordDisposalAction(d.id, note), "Recorded.");
                    }}
                  >
                    Record disposal
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <Section title="Feasibility forms" count={data.feasibility.length} waiting={feasibility.waiting.length} hint="Made from an enquiry (CRM stage 4: Feasibility).">
        {data.feasibility.length ? (
          <>
          <ul className="flex flex-col divide-y">
            {feasibility.shown.map((f) => (
              <li key={f.id} className="flex flex-wrap items-center gap-2 py-2 text-sm">
                <Link href={`/lab/feasibility/${f.id}`} className={linkCls}>
                  {f.leadNo}
                </Link>
                <span className="text-muted-foreground wrap-anywhere">
                  {f.customer}
                  {f.deptCode ? ` · ${f.deptCode}` : ""}
                </span>
                <Tag tone={DOC_TONE(f.status)}>{DOC_WORD(f.status)}</Tag>
                {f.decision ? <Tag tone={f.decision === "Feasible" ? "ok" : "plain"}>{f.decision}</Tag> : null}
              </li>
            ))}
          </ul>
          <ShowAll split={feasibility} />
          </>
        ) : (
          <p className="text-sm text-muted-foreground">No feasibility form yet. Open one from an enquiry.</p>
        )}
      </Section>

      <div className="grid gap-4 lg:grid-cols-2">
        <Section title="Job cards" count={data.cards.length} waiting={cards.waiting.length}>
          {data.cards.length ? (
            <>
            <ul className="flex flex-col divide-y">
              {cards.shown.map((c) => (
                <li key={c.id} className="flex flex-wrap items-center gap-2 py-2 text-sm">
                  <Link href={`/lab/job-cards/${c.id}`} className={linkCls}>
                    {c.projectRef}
                  </Link>
                  <span className="text-muted-foreground wrap-anywhere">
                    {c.customer}
                    {c.testName ? ` · ${c.testName}` : ""}
                  </span>
                  <Tag tone={DOC_TONE(c.status)}>{DOC_WORD(c.status)}</Tag>
                  {c.reworkNo ? <Tag tone="special">Rework R{c.reworkNo}</Tag> : null}
                </li>
              ))}
            </ul>
            <ShowAll split={cards} />
            </>
          ) : (
            <p className="text-sm text-muted-foreground">No job card yet. Open one from a project.</p>
          )}
        </Section>
        <Section title="Raw data sheets" count={data.sheets.length} waiting={sheets.waiting.length}>
          {data.sheets.length ? (
            <>
            <ul className="flex flex-col divide-y">
              {sheets.shown.map((s) => (
                <li key={s.id} className="flex flex-wrap items-center gap-2 py-2 text-sm">
                  <Link href={`/lab/sheets/${s.id}`} className={linkCls}>
                    {s.testName}
                  </Link>
                  <span className="text-muted-foreground wrap-anywhere">
                    {s.projectRef} · {s.template}
                  </span>
                  <Tag tone={DOC_TONE(s.status)}>{DOC_WORD(s.status)}</Tag>
                </li>
              ))}
            </ul>
            <ShowAll split={sheets} />
            </>
          ) : (
            <p className="text-sm text-muted-foreground">No data sheet yet. Make one from a job card.</p>
          )}
        </Section>
      </div>

      <Section title="Test reports" count={data.reports.length} waiting={reports.waiting.length}>
        {data.reports.length ? (
          <>
            <ul className="flex flex-col divide-y md:hidden">
              {reports.shown.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center gap-2 py-2 text-sm">
                  <Link href={`/lab/reports/${r.id}`} className={linkCls}>
                    {r.number}
                  </Link>
                  <span className="text-muted-foreground wrap-anywhere">
                    {r.customer}
                    {r.testName ? ` · ${r.testName}` : ""}
                    {r.reportDate ? ` · ${formatDate(r.reportDate)}` : ""}
                  </span>
                  <ReportTag shown={r.shown} />
                </li>
              ))}
            </ul>
            <div className="hidden overflow-x-auto md:block">
            <table className="w-full min-w-[34rem] text-left text-sm">
              <thead className="text-xs text-muted-foreground uppercase">
                <tr>
                  <th className="py-2 pr-3">Report</th>
                  <th className="py-2 pr-3">Customer</th>
                  <th className="py-2 pr-3">Test</th>
                  <th className="py-2 pr-3">Date</th>
                  <th className="py-2">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {reports.shown.map((r) => (
                  <tr key={r.id}>
                    <td className="py-2 pr-3">
                      <Link href={`/lab/reports/${r.id}`} className={linkCls}>
                        {r.number}
                      </Link>
                    </td>
                    <td className="py-2 pr-3 wrap-anywhere">{r.customer}</td>
                    <td className="py-2 pr-3 wrap-anywhere">{r.testName}</td>
                    <td className="py-2 pr-3 whitespace-nowrap">{r.reportDate ? formatDate(r.reportDate) : "–"}</td>
                    <td className="py-2">
                      <ReportTag shown={r.shown} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
            <ShowAll split={reports} />
          </>
        ) : (
          <p className="text-sm text-muted-foreground">No test report yet. Start one from the job card.</p>
        )}
      </Section>
      {reasonDialog}
    </div>
  );
}
