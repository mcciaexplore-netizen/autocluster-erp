"use client";

import { Plus, Trash2, X } from "lucide-react";
import { Fragment, useState } from "react";
import { FileDropzone } from "@/components/common/file-dropzone";
import { selectCls, textareaCls } from "@/components/quotations/ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { readReportSheetAction } from "@/lib/actions/lab-report";
import { calibrationState } from "@/lib/lab/calibration";
import { notCoveredLine } from "@/lib/documents/nabl";
import { LIMIT } from "@/lib/lab/limits";
import { annexureList, replacesText, reportPageCount, supersededText } from "@/lib/lab/report";
import { coverLabel, formFields, signBlocks } from "@/lib/lab/report-format";
import type { OtherAnnex, PhotoItem, ReportContent, ReportEquipment } from "@/lib/lab/types";
import type { ReportView } from "@/lib/lab/views";
import type { BlobEnv } from "@/lib/files";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useAct } from "@/components/projects/ui";
import { ControlFooter, SheetHead, SignBlock } from "./chrome";
import { ObservationEditor, TestsEditor } from "./report-parts";

function Field({ label, hint, children, wide }: { label: string; hint?: React.ReactNode; children: React.ReactNode; wide?: boolean }) {
  return (
    <label className={cn("flex min-w-0 flex-col gap-1 text-sm font-medium", wide && "sm:col-span-2")}>
      <span className="text-muted-foreground">{label}</span>
      {children}
      {hint ? <span className="text-xs font-normal text-muted-foreground">{hint}</span> : null}
    </label>
  );
}

const Fixed = ({ value, empty }: { value: string; empty?: string }) => (
  <div className="flex min-h-11 items-center rounded-xl border bg-muted/40 px-3 text-base wrap-anywhere">{value || <span className="text-sm text-muted-foreground">{empty ?? "–"}</span>}</div>
);

/** The report as the sheet ACDRI prints it: the first page, Annexure 1 and the other annexures. Editable while the report is a draft or being amended. */
export function ReportSheet({ data, c, setC, readOnly, uploadEnv, testDate, status }: { data: ReportView; c: ReportContent; setC: React.Dispatch<React.SetStateAction<ReportContent>>; readOnly: boolean; uploadEnv: BlobEnv; testDate: string; status: string }) {
  const [facilityPick, setFacilityPick] = useState("");
  const [sheetPick, setSheetPick] = useState("");
  const { pending, run } = useAct();
  const format = data.layout.format;
  const sampleWise = format === "SAMPLE_WISE";
  const set = <K extends keyof ReportContent>(k: K, v: ReportContent[K]) => setC((x) => ({ ...x, [k]: v }));
  const setA1 = (p: Partial<ReportContent["annex1"]>) => setC((x) => ({ ...x, annex1: { ...x.annex1, ...p } }));
  const setAnnex = (i: number, p: Partial<OtherAnnex>) => setC((x) => ({ ...x, annexures: x.annexures.map((a, j) => (j === i ? { ...a, ...p } : a)) }));
  const list = annexureList(c);
  const pages = reportPageCount(c, format);
  // The two signature blocks as printed: the labels of this layout over the people who did the work.
  const printedSigns = signBlocks(format, data.signs, data.layout.signLabels)
    .map((b) => b.line && { ...b.line, label: b.label })
    .filter((x): x is NonNullable<typeof x> => !!x);

  const photoGrid = (photos: PhotoItem[], onChange: (p: PhotoItem[]) => void, label: string) => (
    <div className="mt-2">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {photos.map((p, i) => (
          <figure key={p.fileId} className="min-w-0 rounded-xl border p-2">
            {/* eslint-disable-next-line @next/next/no-img-element -- a private upload shown through the permission-checked file route */}
            <img src={`/api/files/${p.fileId}`} alt={p.caption || label} className="h-32 w-full rounded-lg object-contain" />
            <Input aria-label={`Caption of photo ${i + 1}`} className="mt-2" placeholder="Caption" maxLength={200} value={p.caption} disabled={readOnly} onChange={(e) => onChange(photos.map((x, j) => (j === i ? { ...x, caption: e.target.value } : x)))} />
            {!readOnly ? (
              <Button type="button" variant="ghost" size="sm" className="mt-1" onClick={() => onChange(photos.filter((_, j) => j !== i))}>
                <X className="size-4" aria-hidden /> Remove
              </Button>
            ) : null}
          </figure>
        ))}
      </div>
      {!readOnly ? <FileDropzone className="mt-2 print:hidden" env={uploadEnv} onUploaded={(files) => onChange([...photos, ...files.map((f) => ({ fileId: f.id, caption: "" }))].slice(0, 40))} hint="Drag photos here, or choose them (JPG or PNG)." /> : null}
    </div>
  );

  return (
    <article className="relative rounded-2xl border bg-card p-4 sm:p-6 print:border-0 print:p-0">
      {status !== "ISSUED" ? <p className="pointer-events-none absolute top-24 right-4 hidden -rotate-12 text-6xl font-bold text-red-600/15 uppercase select-none print:block">Not issued</p> : null}
      <SheetHead org={data.org} title="Test Report">
        {data.amendNo > 0 ? <p className="text-sm font-medium">Amendment {data.amendNo}</p> : null}
        {data.nabl && !data.nabl.covered ? <p className="text-sm font-medium">{notCoveredLine(data.nabl)}</p> : null}
        {data.replaces ? <p className="text-sm">{replacesText(data.number, data.replaces, formatDate)}</p> : null}
        {data.supersededOn ? <p className="text-sm font-semibold text-red-700">Superseded. {supersededText(data.supersededOn, formatDate)}</p> : null}
      </SheetHead>
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        {formFields(data.layout.fields).map((k) => {
          // The rows are numbered as the printed sheet numbers them; the consolidated form's date box is not one of them.
          const at = data.layout.fields.indexOf(k);
          const label = at >= 0 ? `${at + 1}. ${coverLabel(k, format)}` : coverLabel(k, format);
          switch (k) {
            case "reportNo":
              return (
                <Field key={k} label={label}>
                  <Fixed value={data.number} />
                </Field>
              );
            case "reportDate":
              return (
                <Field key={k} label={label} hint={at >= 0 ? undefined : "Printed at the top right of the title. It is needed before the report goes for review."}>
                  <Input type="date" value={c.reportDate ?? ""} disabled={readOnly} onChange={(e) => set("reportDate", e.target.value || null)} />
                </Field>
              );
            case "ulrNo":
              return (
                <Field key={k} label={label} hint={data.ulrPrefix ? `Starts with ${data.ulrPrefix} (Settings > Lab work). Type the rest: it is not made automatically.` : "Type it as given. It is not made automatically."}>
                  <Input value={c.ulrNo} maxLength={100} disabled={readOnly} onChange={(e) => set("ulrNo", e.target.value)} />
                </Field>
              );
            case "inwardNo":
              return (
                <Field key={k} label={label}>
                  <Fixed value={data.inwardNo} empty="Shows once the material is received (Projects)" />
                </Field>
              );
            case "invoiceNo":
              return (
                <Field key={k} label={label} hint="The tax invoice raised for this job in Invoicing. Several are printed one after the other, with commas.">
                  <Fixed value={data.invoiceNos} empty="Shows once a tax invoice is raised (Invoicing). It prints as -" />
                </Field>
              );
            case "customerName":
              return (
                <Field key={k} label={label}>
                  <Input value={c.customerName} maxLength={LIMIT.short} disabled={readOnly} onChange={(e) => set("customerName", e.target.value)} />
                </Field>
              );
            case "customerAddress":
              return (
                <Field key={k} label={label} wide>
                  <textarea className={textareaCls} rows={2} maxLength={LIMIT.line} value={c.customerAddress} disabled={readOnly} onChange={(e) => set("customerAddress", e.target.value)} />
                </Field>
              );
            case "requestRef":
              return (
                <Fragment key={k}>
                  {sampleWise ? null : (
                    <Field label={label}>
                      <Input value={c.requestRef} maxLength={LIMIT.line} disabled={readOnly} onChange={(e) => set("requestRef", e.target.value)} />
                    </Field>
                  )}
                  <Field label={sampleWise ? `${label} (the date of the request form)` : "Date of the customer's request"}>
                    <Input type="date" value={c.requestDate ?? ""} disabled={readOnly} onChange={(e) => set("requestDate", e.target.value || null)} />
                  </Field>
                </Fragment>
              );
            case "kindAttention":
              return (
                <Field key={k} label={label}>
                  <Input value={c.kindAttention} maxLength={LIMIT.short} disabled={readOnly} onChange={(e) => set("kindAttention", e.target.value)} />
                </Field>
              );
            case "sampleReceived":
              return (
                <Field key={k} label={label}>
                  <Fixed value={data.materialIn ? formatDate(data.materialIn) : ""} empty="Comes from Material in (Projects)" />
                </Field>
              );
            case "sampleDescription":
              return (
                <Field key={k} label={label} wide hint="The name of the sample on the first line, then its dimensions, one on each line.">
                  <textarea className={textareaCls} rows={3} maxLength={1000} value={c.sampleDescription} disabled={readOnly} onChange={(e) => set("sampleDescription", e.target.value)} />
                </Field>
              );
            case "testRequested":
              return (
                <Field key={k} label={label}>
                  <Input value={c.testRequested} maxLength={LIMIT.line} disabled={readOnly} onChange={(e) => set("testRequested", e.target.value)} />
                </Field>
              );
            case "testName":
              return (
                <Field key={k} label={label}>
                  <Input value={c.testName} maxLength={LIMIT.short} disabled={readOnly} onChange={(e) => set("testName", e.target.value)} />
                </Field>
              );
            case "testStandard":
              return (
                <Field key={k} label={label}>
                  <Input value={c.testStandard} maxLength={LIMIT.line} disabled={readOnly} onChange={(e) => set("testStandard", e.target.value)} />
                </Field>
              );
            case "preConditioning":
              return (
                <Field key={k} label={label}>
                  <Input value={c.preConditioning} maxLength={LIMIT.line} disabled={readOnly} onChange={(e) => set("preConditioning", e.target.value)} />
                </Field>
              );
            case "envCondition":
              return (
                <Field key={k} label={`${label} (temperature and humidity)`}>
                  <Input value={c.envCondition} maxLength={LIMIT.line} disabled={readOnly} onChange={(e) => set("envCondition", e.target.value)} />
                </Field>
              );
            case "sampleCount":
              return (
                <Field key={k} label={label} hint="Printed as typed: it is not counted for you.">
                  <Input value={c.sampleCount} maxLength={20} disabled={readOnly} onChange={(e) => set("sampleCount", e.target.value)} />
                </Field>
              );
            case "pageCount":
              return (
                <Field key={k} label={label} hint="Counted for you from the pages of the report.">
                  <Fixed value={String(pages)} />
                </Field>
              );
            case "conclusion":
              return (
                <Field key={k} label={label} wide hint={`${c.conclusion.length.toLocaleString("en-IN")} of ${LIMIT.text.toLocaleString("en-IN")} characters`}>
                  <textarea className={textareaCls} rows={4} maxLength={LIMIT.text} value={c.conclusion} disabled={readOnly} onChange={(e) => set("conclusion", e.target.value)} />
                </Field>
              );
          }
        })}
      </div>

      {sampleWise ? (
        <section className="mt-5">
          <h3 className="mb-2 text-base font-semibold text-primary">Results page</h3>
          <Field label="Sample condition (printed at the head of the results page)">
            <Input value={c.sampleCondition} maxLength={LIMIT.short} disabled={readOnly} onChange={(e) => set("sampleCondition", e.target.value)} />
          </Field>
          <div className="mt-3">
            <TestsEditor data={data} tests={c.tests} onChange={(t) => set("tests", t)} readOnly={readOnly} testDate={testDate} />
          </div>
        </section>
      ) : (
        <>
          <h3 className="mt-5 mb-2 text-base font-semibold text-primary">Annexures</h3>
          <ul className="flex flex-col gap-1 text-sm">
            {list.map((a) => (
              <li key={a.no}>
                <label className="flex items-start gap-2">
                  <input type="checkbox" className="mt-0.5 size-5 shrink-0" checked={a.included} disabled={readOnly} onChange={(e) => (a.no === 1 ? set("annex1Included", e.target.checked) : setAnnex(a.no - 2, { included: e.target.checked }))} />
                  <span className="wrap-anywhere">
                    Annexure {a.no}: {a.title}
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </>
      )}

      <div className="mt-5 grid gap-3 sm:grid-cols-2">
        <Field label="Place of issue">
          <Input value={c.placeOfIssue} maxLength={80} disabled={readOnly} onChange={(e) => set("placeOfIssue", e.target.value)} />
        </Field>
        <Field label="Date of issue" hint="Filled in when the report is issued.">
          <Fixed value={data.issuedOn ? formatDate(data.issuedOn) : ""} empty="Not issued yet" />
        </Field>
      </div>
      <SignBlock signs={printedSigns} />
      <ControlFooter control={data.control} org={data.org} showOffice />

      {!sampleWise && c.annex1Included ? (
        <section className="mt-8 border-t pt-4 print:break-before-page">
          <h3 className="text-lg font-semibold text-primary">Annexure 1</h3>
          <div className="mt-2 grid gap-3 sm:grid-cols-2">
            <Field label="Date">
              <Input type="date" value={c.annex1.date ?? ""} disabled={readOnly} onChange={(e) => setA1({ date: e.target.value || null })} />
            </Field>
            <Field label="Test name">
              <Input value={c.annex1.testName} maxLength={LIMIT.short} disabled={readOnly} onChange={(e) => setA1({ testName: e.target.value })} />
            </Field>
          </div>
          <h4 className="mt-4 mb-1 text-sm font-semibold">Equipment used</h4>
          <div className="overflow-x-auto rounded-xl border">
            <table className="w-full min-w-[34rem] text-left text-sm">
              <thead className="bg-muted/50 text-xs text-muted-foreground">
                <tr>
                  <th className="px-2 py-2">Equipment</th>
                  <th className="px-2 py-2">Machine ID</th>
                  <th className="px-2 py-2">Calibration due</th>
                  <th className="px-2 py-2">Details (standard, work space size...)</th>
                  {!readOnly ? <th className="px-2 py-2 print:hidden" /> : null}
                </tr>
              </thead>
              <tbody className="divide-y">
                {c.annex1.equipment.map((e, i) => {
                  const st = calibrationState(e.calibrationDueOn, testDate);
                  const upd = (p: Partial<ReportEquipment>) => setA1({ equipment: c.annex1.equipment.map((x, j) => (j === i ? { ...x, ...p } : x)) });
                  return (
                    <tr key={i} className="align-top">
                      <td className="px-1.5 py-1">
                        <Input aria-label="Equipment name" value={e.name} maxLength={LIMIT.short} disabled={readOnly || !!e.facilityId} onChange={(ev) => upd({ name: ev.target.value })} />
                      </td>
                      <td className="px-1.5 py-1">
                        <Input aria-label="Machine ID" value={e.machineCode} maxLength={60} disabled={readOnly || !!e.facilityId} onChange={(ev) => upd({ machineCode: ev.target.value })} />
                      </td>
                      <td className="px-1.5 py-1">
                        <Input aria-label="Calibration due date" type="date" value={e.calibrationDueOn ?? ""} disabled={readOnly || !!e.facilityId} className={cn(st !== "OK" && "border-red-500 bg-red-50")} onChange={(ev) => upd({ calibrationDueOn: ev.target.value || null })} />
                        {st !== "OK" ? <span className="text-xs font-medium text-red-700">{st === "MISSING" ? "No date" : "Before the test date"}</span> : null}
                      </td>
                      <td className="px-1.5 py-1">
                        <Input aria-label="Equipment details" value={e.details} maxLength={LIMIT.line} disabled={readOnly} onChange={(ev) => upd({ details: ev.target.value })} />
                      </td>
                      {!readOnly ? (
                        <td className="px-1.5 py-1 print:hidden">
                          <Button type="button" variant="ghost" size="icon" aria-label="Remove this machine" onClick={() => setA1({ equipment: c.annex1.equipment.filter((_, j) => j !== i) })}>
                            <Trash2 className="size-4" aria-hidden />
                          </Button>
                        </td>
                      ) : null}
                    </tr>
                  );
                })}
                {c.annex1.equipment.length === 0 ? (
                  <tr>
                    <td className="px-3 py-3 text-muted-foreground" colSpan={5}>
                      No equipment added yet.
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
          {!readOnly ? (
            <div className="mt-2 flex flex-wrap items-center gap-2 print:hidden">
              <select className={`${selectCls} max-w-72`} aria-label="Add a machine from the facility list" value={facilityPick} onChange={(e) => setFacilityPick(e.target.value)}>
                <option value="">Add a machine from the facility list…</option>
                {data.facilities
                  .filter((f) => !data.deptCode || f.deptCode === data.deptCode)
                  .map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                      {f.machineCode ? ` (${f.machineCode})` : ""}
                    </option>
                  ))}
              </select>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={!facilityPick}
                onClick={() => {
                  const f = data.facilities.find((x) => x.id === facilityPick);
                  if (f && c.annex1.equipment.length < 20) setA1({ equipment: [...c.annex1.equipment, { facilityId: f.id, name: f.name, machineCode: f.machineCode, calibrationDueOn: f.calibrationDueOn, details: "" }] });
                  setFacilityPick("");
                }}
              >
                <Plus className="size-4" aria-hidden /> Add
              </Button>
              <Button type="button" variant="ghost" size="sm" onClick={() => c.annex1.equipment.length < 20 && setA1({ equipment: [...c.annex1.equipment, { facilityId: null, name: "", machineCode: "", calibrationDueOn: null, details: "" }] })}>
                Add other equipment
              </Button>
            </div>
          ) : null}
          {data.calibrationNote ? <p className="mt-2 rounded-lg border border-amber-300 bg-amber-50 p-2 text-sm wrap-anywhere">Note: {data.calibrationNote} (recorded by {data.calibrationNoteBy})</p> : null}

          <h4 className="mt-4 mb-1 text-sm font-semibold">Test specification</h4>
          <div className="flex flex-col gap-2">
            {c.annex1.spec.map((s, i) => (
              <div key={i} className="grid gap-2 sm:grid-cols-[2rem_1fr_1fr_auto] sm:items-center">
                <span className="text-sm text-muted-foreground">{i + 1}.</span>
                <Input aria-label={`Parameter ${i + 1}`} placeholder="Parameter (for example water temperature)" value={s.parameter} maxLength={LIMIT.short} disabled={readOnly} onChange={(e) => setA1({ spec: c.annex1.spec.map((x, j) => (j === i ? { ...x, parameter: e.target.value } : x)) })} />
                <Input aria-label={`Value ${i + 1}`} placeholder="Value" value={s.value} maxLength={LIMIT.cell} disabled={readOnly} onChange={(e) => setA1({ spec: c.annex1.spec.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)) })} />
                {!readOnly ? (
                  <Button type="button" variant="ghost" size="icon" aria-label={`Remove parameter ${i + 1}`} onClick={() => setA1({ spec: c.annex1.spec.filter((_, j) => j !== i) })}>
                    <X className="size-4" aria-hidden />
                  </Button>
                ) : null}
              </div>
            ))}
          </div>
          {!readOnly ? (
            <Button type="button" variant="outline" size="sm" className="mt-2 print:hidden" onClick={() => c.annex1.spec.length < 60 && setA1({ spec: [...c.annex1.spec, { parameter: "", value: "" }] })}>
              <Plus className="size-4" aria-hidden /> Add a parameter
            </Button>
          ) : null}

          <h4 className="mt-4 mb-1 text-sm font-semibold">Test set-up photo</h4>
          {photoGrid(c.annex1.setupPhotos, (p) => setA1({ setupPhotos: p }), "Test set-up")}
          <h4 className="mt-4 mb-1 text-sm font-semibold">Test observation</h4>
          {!readOnly && data.sheets.length ? (
            <div className="mb-2 flex flex-wrap items-center gap-2 print:hidden">
              <select className={`${selectCls} max-w-72`} aria-label="Data sheet to read the observation from" value={sheetPick} onChange={(e) => setSheetPick(e.target.value)}>
                <option value="">Read the observation from a data sheet…</option>
                {data.sheets.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.testName} ({s.template})
                  </option>
                ))}
              </select>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={pending || !sheetPick}
                onClick={() => run(() => readReportSheetAction(data.id, sheetPick), "The observation table is read from the data sheet. Check it, then save.", (reading) => setA1({ table: reading.table }))}
              >
                Read the table
              </Button>
            </div>
          ) : null}
          <ObservationEditor table={c.annex1.table} onChange={(table) => setA1({ table })} readOnly={readOnly} label="Observation" />
          <Field label="Notes on the observation (free text)" wide>
            <textarea className={cn(textareaCls, "mt-1")} rows={3} maxLength={LIMIT.text} value={c.annex1.observation} disabled={readOnly} onChange={(e) => setA1({ observation: e.target.value })} />
          </Field>
        </section>
      ) : null}

      {(sampleWise ? [] : c.annexures).map((a, i) => (
        <section key={i} className="mt-8 border-t pt-4 print:break-before-page">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-lg font-semibold text-primary">Annexure {i + 2}</h3>
            {!readOnly ? (
              <Button type="button" variant="ghost" size="sm" className="print:hidden" onClick={() => setC((x) => ({ ...x, annexures: x.annexures.filter((_, j) => j !== i) }))}>
                <Trash2 className="size-4" aria-hidden /> Remove this annexure
              </Button>
            ) : null}
          </div>
          <div className="mt-2 grid gap-3 sm:grid-cols-2">
            <Field label="Title" hint="For example: before and after test photos, functionality check, sample photo">
              <Input value={a.title} maxLength={100} disabled={readOnly} onChange={(e) => setAnnex(i, { title: e.target.value })} />
            </Field>
            <Field label="Kind">
              <select className={selectCls} value={a.kind} disabled={readOnly} onChange={(e) => setAnnex(i, { kind: e.target.value === "TEXT" ? "TEXT" : e.target.value === "BOTH" ? "BOTH" : "PHOTOS" })}>
                <option value="PHOTOS">Photos</option>
                <option value="TEXT">Text</option>
                <option value="BOTH">Text and photos</option>
              </select>
            </Field>
          </div>
          {a.kind !== "TEXT" ? photoGrid(a.photos, (p) => setAnnex(i, { photos: p }), a.title) : null}
          {a.kind !== "PHOTOS" ? (
            <Field label="Text" wide>
              <textarea className={cn(textareaCls, "mt-1")} rows={5} maxLength={LIMIT.text} value={a.text} disabled={readOnly} onChange={(e) => setAnnex(i, { text: e.target.value })} />
            </Field>
          ) : null}
        </section>
      ))}
      {!readOnly && !sampleWise ? (
        <Button type="button" variant="outline" size="sm" className="mt-6 print:hidden" onClick={() => c.annexures.length < 20 && setC((x) => ({ ...x, annexures: [...x.annexures, { title: "", kind: "BOTH", included: true, photos: [], text: "" }] }))}>
          <Plus className="size-4" aria-hidden /> Add an annexure (text and photos)
        </Button>
      ) : null}
    </article>
  );
}
