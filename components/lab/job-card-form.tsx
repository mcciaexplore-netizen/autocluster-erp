"use client";

import { Plus, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { FileDropzone } from "@/components/common/file-dropzone";
import { useAskReason } from "@/components/common/reason-dialog";
import { FormDialog, Tag, useAct } from "@/components/projects/ui";
import { selectCls } from "@/components/quotations/ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { approveJobCardAction, checkJobCardAction, createSheetAction, reworkJobCardAction, saveJobCardAction, sendBackJobCardAction } from "@/lib/actions/lab-jobcard";
import { createReportAction } from "@/lib/actions/lab-report";
import { amendLabel } from "@/lib/lab/jobcard";
import { LIMIT } from "@/lib/lab/limits";
import type { JobCardView } from "@/lib/lab/views";
import { REPORT_STATUS_LABEL, type ReportStatus } from "@/lib/lab/report";
import type { BlobEnv } from "@/lib/files";
import { formatDate } from "@/lib/format";
import { ChangesBlock, ControlFooter, DocBar, DocStatus, Notice, ReadOnlyNote, SheetHead, SignBlock } from "./chrome";

interface RowState {
  hand: boolean | null;
  remark: string;
  manualDate: string;
}

export function JobCardForm({ data, uploadEnv }: { data: JobCardView; uploadEnv: BlobEnv }) {
  const { pending, run } = useAct();
  const router = useRouter();
  const [reasonDialog, askReason] = useAskReason();
  const editable = data.can.edit;
  const [cardDate, setCardDate] = useState(data.cardDate);
  const [testName, setTestName] = useState(data.testName);
  const [rows, setRows] = useState<Record<string, RowState>>(() => Object.fromEntries(data.rows.map((r) => [r.key, { hand: r.ticked === "hand" ? r.yes : null, remark: r.remark, manualDate: r.linked || r.source !== "manual" ? "" : r.date ?? "" }])));
  const [spec, setSpec] = useState(data.materialSpec.length ? data.materialSpec : [{ label: "", value: "" }]);
  const [fileList, setFileList] = useState(data.files);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [sheetTpl, setSheetTpl] = useState(data.templates[0]?.id ?? "");
  const [sheetTest, setSheetTest] = useState(data.testName);
  const [reportSheet, setReportSheet] = useState(data.sheets[0]?.id ?? "");
  const setRow = (k: string, p: Partial<RowState>) => setRows((m) => ({ ...m, [k]: { ...m[k], ...p } }));

  async function save() {
    let reason: string | undefined;
    if (data.status !== "DRAFT") {
      const r = await askReason({
        title: data.status === "APPROVED" ? `Change this approved job card? It becomes Amendment ${amendLabel(data.amendNo + 1)}.` : "Change this checked job card?",
        description: "It goes back to a draft and has to be checked again. Please say why.",
        confirmLabel: "Change and save",
      });
      if (!r) return;
      reason = r;
    }
    const input = {
      cardDate,
      testName,
      rows: data.rows.map((r) => ({ rowKey: r.key, yes: rows[r.key].hand, remark: rows[r.key].remark, manualDate: r.source === "manual" && rows[r.key].manualDate ? rows[r.key].manualDate : null })),
      materialSpec: spec.filter((s) => s.label.trim() || s.value.trim()),
      files: fileList.map((f) => ({ fileId: f.id, label: f.label })),
    };
    run(() => saveJobCardAction(data.id, input, reason), "Saved.");
  }

  async function rework() {
    const remarks = await askReason({ title: "Reopen this job card for rework", description: "Write the remarks of the inspection that was not successful.", confirmLabel: "Next" });
    if (!remarks) return;
    const reason = await askReason({ title: "Why is it reopened?", description: "Only the head of the department does this. The reason is kept in History.", confirmLabel: "Reopen" });
    if (!reason) return;
    run(() => reworkJobCardAction(data.id, remarks, reason), "The job card is open again for rework.");
  }

  const pre = data.rows.filter((r) => r.stage === "PRE");
  const post = data.rows.filter((r) => r.stage === "POST");
  const rowBlock = (list: typeof pre, title: string) => (
    <section className="mt-4">
      <h3 className="mb-2 text-base font-semibold text-primary">{title}</h3>
      <div className="overflow-x-auto rounded-xl border">
        <table className="w-full min-w-[34rem] text-left text-sm">
          <thead className="bg-muted/50 text-xs uppercase text-muted-foreground">
            <tr>
              <th className="px-3 py-2">Row</th>
              <th className="px-3 py-2">Yes</th>
              <th className="px-3 py-2">Remark</th>
              <th className="px-3 py-2">Date</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {list.map((r) => {
              const st = rows[r.key];
              const yes = st.hand ?? r.yes;
              return (
                <tr key={r.key} className="align-top">
                  <td className="px-3 py-2 font-medium wrap-anywhere">{r.label}</td>
                  <td className="px-3 py-2">
                    <input type="checkbox" className="size-5" aria-label={`${r.label}: yes`} checked={yes} disabled={!editable || r.placeholder} onChange={(e) => setRow(r.key, { hand: e.target.checked })} />
                  </td>
                  <td className="px-3 py-2">
                    <Input value={st.remark} maxLength={LIMIT.line} aria-label={`${r.label}: remark`} disabled={!editable} onChange={(e) => setRow(r.key, { remark: e.target.value })} />
                  </td>
                  <td className="px-3 py-2">
                    {r.source === "manual" ? (
                      <Input type="date" value={st.manualDate} aria-label={`${r.label}: date`} disabled={!editable} onChange={(e) => setRow(r.key, { manualDate: e.target.value })} />
                    ) : r.placeholder ? (
                      <span className="text-muted-foreground">{r.note}</span>
                    ) : (
                      <span className="wrap-anywhere">
                        {r.date ? formatDate(r.date) : "–"}
                        <span className="block text-xs text-muted-foreground">{r.note}</span>
                      </span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2 print:hidden">
        <h1 className="text-2xl font-semibold">Job card</h1>
        <DocStatus status={data.status} amendNo={data.amendNo} reworkNo={data.reworkNo} />
        <span className="text-sm text-muted-foreground">
          Project{" "}
          <Link href={`/projects/${data.projectId}`} className="font-medium text-primary underline-offset-2 hover:underline">
            {data.projectRef}
          </Link>
        </span>
      </div>
      <DocBar kind="lab_job_card" id={data.id} name="Job card" status={data.status} can={data.can} acts={{ check: checkJobCardAction, approve: approveJobCardAction, sendBack: sendBackJobCardAction }} pdf={`/lab/job-cards/${data.id}/pdf`}>
        {editable ? (
          <Button type="button" variant="secondary" disabled={pending} onClick={save}>
            {pending ? "Saving…" : "Save"}
          </Button>
        ) : null}
        {data.can.rework ? (
          <Button type="button" variant="outline" disabled={pending} onClick={rework}>
            Reopen for rework
          </Button>
        ) : null}
      </DocBar>
      {data.reworkNo && data.reworkRemarks ? (
        <Notice tone="warn">
          <strong>Rework {data.reworkNo}:</strong> {data.reworkRemarks}
        </Notice>
      ) : null}
      {!editable ? <ReadOnlyNote what="job card" /> : null}
      {editable && data.status === "APPROVED" ? <Notice>Approved. A change now is an amendment and needs a reason. Only the head of the department can reopen it for rework.</Notice> : null}

      <article className="rounded-2xl border bg-card p-4 sm:p-6 print:border-0 print:p-0">
        <SheetHead org={data.org} title="Contract Review / Job Card" />
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <label className="flex min-w-0 flex-col gap-1 text-sm font-medium">
            <span className="text-muted-foreground">Date</span>
            <Input type="date" value={cardDate} disabled={!editable} onChange={(e) => setCardDate(e.target.value)} />
          </label>
          <Fixed label="Quotation number" value={data.quotationNo} empty="Shows here once there is a quotation" />
          <Fixed label="Inward number" value={data.inwardNo} empty="Shows here once the material is received (Projects)" />
          <Fixed label="Customer name" value={data.customerName} />
          <label className="flex min-w-0 flex-col gap-1 text-sm font-medium">
            <span className="text-muted-foreground">Test name</span>
            <Input list="lab-tests" value={testName} maxLength={LIMIT.short} disabled={!editable} onChange={(e) => setTestName(e.target.value)} />
            <datalist id="lab-tests">
              {data.tests.map((t) => (
                <option key={t.name} value={t.name}>
                  {t.standard}
                </option>
              ))}
            </datalist>
          </label>
          <Fixed label="Report number" value={data.reportNo} empty="Given when the first report is started" />
        </div>
        {rowBlock(pre, "Pre-contract review")}
        {rowBlock(post, "Post-contract review")}

        <section className="mt-4">
          <h3 className="mb-2 text-base font-semibold text-primary">Material specification</h3>
          <p className="mb-2 text-sm text-muted-foreground print:hidden">For specialised tests: write what is needed (material, grade, size, finish...) and upload the specification or drawings.</p>
          <div className="flex flex-col gap-2">
            {spec.map((s, i) => (
              <div key={i} className="grid gap-2 sm:grid-cols-[1fr_2fr_auto]">
                <Input aria-label="Specification label" placeholder="What" value={s.label} maxLength={100} disabled={!editable} onChange={(e) => setSpec((l) => l.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} />
                <Input aria-label="Specification value" placeholder="Value" value={s.value} maxLength={LIMIT.line} disabled={!editable} onChange={(e) => setSpec((l) => l.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))} />
                {editable ? (
                  <Button type="button" variant="ghost" size="icon" aria-label="Remove this line" onClick={() => setSpec((l) => (l.length > 1 ? l.filter((_, j) => j !== i) : [{ label: "", value: "" }]))}>
                    <X className="size-4" aria-hidden />
                  </Button>
                ) : null}
              </div>
            ))}
          </div>
          {editable ? (
            <Button type="button" variant="outline" size="sm" className="mt-2 print:hidden" onClick={() => spec.length < 30 && setSpec((l) => [...l, { label: "", value: "" }])}>
              <Plus className="size-4" aria-hidden /> Add a line
            </Button>
          ) : null}
          <ul className="mt-3 flex flex-col gap-1 text-sm">
            {fileList.map((f) => (
              <li key={f.id} className="flex flex-wrap items-center gap-2">
                <a className="font-medium text-primary underline-offset-2 hover:underline wrap-anywhere" href={`/api/files/${f.id}`} target="_blank" rel="noreferrer">
                  {f.label || f.name}
                </a>
                {editable ? (
                  <Button type="button" variant="ghost" size="sm" onClick={() => setFileList((l) => l.filter((x) => x.id !== f.id))}>
                    <X className="size-4" aria-hidden /> Remove
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
          {editable ? <FileDropzone className="mt-2 print:hidden" env={uploadEnv} onUploaded={(list) => setFileList((l) => [...l, ...list.map((u) => ({ id: u.id, label: "", name: u.name }))].slice(0, 20))} hint="Drag the specification or drawings here, or choose them. PDF, pictures, Word, Excel and CAD files (STEP, IGES, STL, DWG, DXF), up to 50 MB." /> : null}
        </section>

        <SignBlock signs={data.signs} preparedBy={data.preparedByName} />
        <ControlFooter control={data.control} />
      </article>

      <section className="rounded-2xl border bg-card p-4 print:hidden">
        <h3 className="mb-2 text-base font-semibold text-primary">Data sheets and test reports of this job</h3>
        {data.numberNotice ? <p className="mb-2 text-sm text-muted-foreground">{data.numberNotice}</p> : null}
        <div className="grid gap-4 md:grid-cols-2">
          <div>
            <h4 className="mb-1 text-sm font-semibold">Raw data sheets</h4>
            {data.sheets.length ? (
              <ul className="flex flex-col gap-1 text-sm">
                {data.sheets.map((s) => (
                  <li key={s.id} className="flex flex-wrap items-center gap-2">
                    <Link className="font-medium text-primary underline-offset-2 hover:underline wrap-anywhere" href={`/lab/sheets/${s.id}`}>
                      {s.testName}
                    </Link>
                    <span className="text-muted-foreground">({s.template})</span>
                    <Tag tone={s.status === "APPROVED" ? "ok" : s.status === "CHECKED" ? "info" : "plain"}>{s.status === "APPROVED" ? "Approved" : s.status === "CHECKED" ? "Checked" : "Draft"}</Tag>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">No data sheet yet.</p>
            )}
            {data.can.makeSheet ? (
              <Button type="button" variant="outline" size="sm" className="mt-2" onClick={() => setSheetOpen(true)} disabled={!data.templates.length}>
                <Plus className="size-4" aria-hidden /> New data sheet
              </Button>
            ) : null}
          </div>
          <div>
            <h4 className="mb-1 text-sm font-semibold">Test reports (one per sample)</h4>
            {data.reports.length ? (
              <ul className="flex flex-col gap-1 text-sm">
                {data.reports.map((r) => (
                  <li key={r.id} className="flex flex-wrap items-center gap-2">
                    <Link className="font-medium text-primary underline-offset-2 hover:underline wrap-anywhere" href={`/lab/reports/${r.id}`}>
                      {r.number}
                    </Link>
                    <Tag tone={r.status === "ISSUED" ? "ok" : r.status === "CANCELLED" ? "cancelled" : "plain"}>{REPORT_STATUS_LABEL[r.status as ReportStatus] ?? r.status}</Tag>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">No report yet.</p>
            )}
            {data.can.makeReport ? (
              <div className="mt-2 flex flex-wrap items-center gap-2">
                {data.sheets.length ? (
                  <select className={`${selectCls} max-w-56`} aria-label="Make the report from this data sheet" value={reportSheet} onChange={(e) => setReportSheet(e.target.value)}>
                    <option value="">Without a data sheet</option>
                    {data.sheets.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.testName}
                      </option>
                    ))}
                  </select>
                ) : null}
                <Button type="button" variant="outline" size="sm" disabled={pending || !!data.numberNotice} onClick={() => run(() => createReportAction(data.id, reportSheet || null), undefined, (r) => router.push(`/lab/reports/${r.id}`))}>
                  <Plus className="size-4" aria-hidden /> Start a report for the next sample
                </Button>
              </div>
            ) : null}
          </div>
        </div>
      </section>
      <ChangesBlock changes={data.changes} />
      <FormDialog open={sheetOpen} onOpenChange={setSheetOpen} title="New raw data sheet" description="One sheet per test. The header starts with what the job already knows." pending={pending} submitLabel="Make the sheet" onSubmit={() => run(() => createSheetAction(data.id, sheetTpl, sheetTest), undefined, (r) => router.push(`/lab/sheets/${r.id}`))}>
        <label className="flex flex-col gap-1.5 text-base font-medium">
          Template
          <select className={selectCls} value={sheetTpl} onChange={(e) => setSheetTpl(e.target.value)}>
            {data.templates.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1.5 text-base font-medium">
          Test name
          <Input list="lab-tests" value={sheetTest} maxLength={LIMIT.short} onChange={(e) => setSheetTest(e.target.value)} />
        </label>
      </FormDialog>
      {reasonDialog}
    </div>
  );
}

function Fixed({ label, value, empty }: { label: string; value: string; empty?: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-1 text-sm font-medium">
      <span className="text-muted-foreground">{label}</span>
      <div className="flex min-h-11 items-center rounded-xl border bg-muted/40 px-3 text-base wrap-anywhere">{value || <span className="text-sm font-normal text-muted-foreground">{empty ?? "–"}</span>}</div>
    </div>
  );
}
