"use client";

import { useState } from "react";
import { FileDropzone } from "@/components/common/file-dropzone";
import { useAct } from "@/components/projects/ui";
import { Labelled, Panel, selectCls, textareaCls } from "@/components/quotations/ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { saveDeptReportAction, saveReportLayoutAction } from "@/lib/actions/lab-settings";
import type { BlobEnv } from "@/lib/files";
import { choosableFields, coverFields, coverLabel, DEFAULT_FORMAT, FORMAT_LABEL, REPORT_FORMATS, SIGN_LABEL_DEFAULTS, isReportFormat, type CoverKey, type ReportFormat } from "@/lib/lab/report-format";
import type { LabSettingsData } from "@/lib/lab-report-data";

type Dept = LabSettingsData["deptReport"][number];

/** One picture (the logo or the seal): uploaded here, shown as a link, removed with one press. */
function PictureField({ label, hint, fileId, onChange, uploadEnv, id }: { label: string; hint: string; fileId: string | null; onChange: (id: string | null) => void; uploadEnv: BlobEnv; id: string }) {
  return (
    <div className="text-sm">
      <p className="mb-1 font-medium">{label}</p>
      {fileId ? (
        <p className="mb-2">
          <a className="text-primary underline" href={`/api/files/${fileId}`} target="_blank" rel="noreferrer">
            {label} uploaded
          </a>{" "}
          <Button type="button" variant="ghost" size="sm" onClick={() => onChange(null)}>
            Remove
          </Button>
        </p>
      ) : (
        <FileDropzone env={uploadEnv} multiple={false} onUploaded={(f) => onChange(f[0]?.id ?? null)} id={id} hint="PNG or JPG" />
      )}
      <p className="mt-1 text-muted-foreground">{hint}</p>
    </div>
  );
}

function DeptCard({ d }: { d: Dept }) {
  const { pending, run } = useAct();
  const [email, setEmail] = useState(d.email);
  const [format, setFormat] = useState<ReportFormat>(d.format);
  const [shown, setShown] = useState<Set<CoverKey>>(new Set(coverFields(d.format, d.choices)));
  const choose = (f: string) => {
    if (!isReportFormat(f)) return;
    setFormat(f);
    // A new layout starts from its own fields; the person then switches the ones they want to change.
    setShown(new Set(coverFields(f, {})));
  };
  const save = () => run(() => saveDeptReportAction(d.code, { email, format, fields: Object.fromEntries(choosableFields(format).map((k) => [k, shown.has(k)])) }), "Saved.");
  return (
    <li className="rounded-xl border p-3">
      <h3 className="mb-2 text-base font-semibold wrap-anywhere">{d.name}</h3>
      <div className="grid gap-3 sm:grid-cols-2">
        <Labelled label="Report layout">
          <select className={selectCls} value={format} onChange={(e) => choose(e.target.value)}>
            {REPORT_FORMATS.map((f) => (
              <option key={f} value={f}>
                {FORMAT_LABEL[f]}
              </option>
            ))}
          </select>
        </Labelled>
        <Labelled label="Department email" hint="Printed in the header of this department's reports. Empty: the organisation's email (Settings > Organisation).">
          <Input type="email" value={email} maxLength={200} onChange={(e) => setEmail(e.target.value)} />
        </Labelled>
      </div>
      <fieldset className="mt-3">
        <legend className="mb-1 text-sm font-medium">Fields printed on the first page</legend>
        <p className="mb-2 text-xs text-muted-foreground">The report number, date, customer and page count are always printed. Tick the others this department prints; the rows are numbered in the order shown.</p>
        <ul className="grid gap-1.5 sm:grid-cols-2">
          {choosableFields(format).map((k) => (
            <li key={k}>
              <label className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  className="mt-0.5 size-5 shrink-0"
                  checked={shown.has(k)}
                  onChange={(e) => {
                    const next = new Set(shown);
                    if (e.target.checked) next.add(k);
                    else next.delete(k);
                    setShown(next);
                  }}
                />
                <span className="wrap-anywhere">{coverLabel(k, format)}</span>
              </label>
            </li>
          ))}
        </ul>
      </fieldset>
      <Button type="button" variant="outline" size="sm" className="mt-3" disabled={pending} onClick={save}>
        Save {d.name}
      </Button>
    </li>
  );
}

/** Settings > Lab work > Report layout: what the printed test report says and shows. */
export function ReportLayoutSettings({ data, uploadEnv }: { data: LabSettingsData; uploadEnv: BlobEnv }) {
  const { pending, run } = useAct();
  const r = data.report;
  const [v, setV] = useState({ ...r });
  const set = <K extends keyof typeof v>(k: K, x: (typeof v)[K]) => setV((p) => ({ ...p, [k]: x }));
  const save = () =>
    run(
      () =>
        saveReportLayoutAction({
          orgName: v.orgName,
          supportLine: v.supportLine,
          isoLine: v.isoLine,
          phone: v.phone,
          disclaimer: v.disclaimer,
          keepingText: v.keepingText,
          sampleCondition: v.sampleCondition,
          trfDateLabel: v.trfDateLabel,
          logoFileId: v.logoFileId,
          sealFileId: v.sealFileId,
          signSampleLeft: v.signSampleLeft,
          signSampleRight: v.signSampleRight,
          signConsLeft: v.signConsLeft,
          signConsRight: v.signConsRight,
        }),
      "Saved.",
    );
  const sw = SIGN_LABEL_DEFAULTS.SAMPLE_WISE;
  const cs = SIGN_LABEL_DEFAULTS[DEFAULT_FORMAT];
  return (
    <>
      <Panel title="Header, texts and pictures">
        <p className="mb-3 text-sm text-muted-foreground">
          Printed on every test report. Nothing is filled in for you. A header line you leave empty uses the one in Settings &gt; Quotations where there is one (the institute name, the ISO line, the website, the CIN and the registered office).
        </p>
        <div className="grid gap-4 sm:grid-cols-2">
          <Labelled label="Institute name (two lines if you press Enter)" hint={r.fallbackOrgName ? `Empty: ${r.fallbackOrgName}` : "Empty: the organisation's name (Settings > Organisation)."}>
            <textarea className={textareaCls} rows={2} maxLength={400} value={v.orgName} onChange={(e) => set("orgName", e.target.value)} />
          </Labelled>
          <Labelled label="Line under the institute name (for example who supports it)">
            <textarea className={textareaCls} rows={2} maxLength={600} value={v.supportLine} onChange={(e) => set("supportLine", e.target.value)} />
          </Labelled>
          <Labelled label="Certification line under the logo" hint={r.fallbackIsoLine ? `Empty: ${r.fallbackIsoLine}` : "Empty: the ISO line of Settings > Quotations."}>
            <Input value={v.isoLine} maxLength={400} onChange={(e) => set("isoLine", e.target.value)} />
          </Labelled>
          <Labelled label="Phone and fax lines of the footer" hint="One line each. Printed at the foot of every page, under the CIN and the registered office.">
            <textarea className={textareaCls} rows={3} maxLength={1000} value={v.phone} onChange={(e) => set("phone", e.target.value)} />
          </Labelled>
          <Labelled label="Disclaimer paragraph" hint="Printed on the first page of a sample-wise report under the word DISCLAIMER, which is added for you. Print it exactly as written here. Put two stars on each side of words that must print bold: **like this**.">
            <textarea className={textareaCls} rows={5} maxLength={8000} value={v.disclaimer} onChange={(e) => set("disclaimer", e.target.value)} />
          </Labelled>
          <Labelled label="Sample-keeping paragraph" hint="Write {months} where the number of months goes: it is taken from Settings > Lab work > Report numbers (Keep samples for). Words between two stars print bold: **like this**. Text typed here without {months} is printed as written.">
            <textarea className={textareaCls} rows={5} maxLength={2000} value={v.keepingText} onChange={(e) => set("keepingText", e.target.value)} />
          </Labelled>
          <Labelled label="Sample condition (a new sample-wise report starts with it)">
            <Input value={v.sampleCondition} maxLength={400} onChange={(e) => set("sampleCondition", e.target.value)} />
          </Labelled>
          <Labelled label="Label before the date of the request form" hint="Printed in the request row of a sample-wise report, followed by the date.">
            <Input value={v.trfDateLabel} maxLength={120} onChange={(e) => set("trfDateLabel", e.target.value)} />
          </Labelled>
        </div>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <PictureField label="Logo" hint={v.logoFileId ? "Printed at the top left of every page, as a round picture." : r.fallbackLogo ? "Printed at the top left of every page, as a round picture. None is uploaded here, so the logo of Settings > Invoicing is printed." : "Printed at the top left of every page, as a round picture. None is uploaded here and Settings > Invoicing has none either, so no picture is printed."} fileId={v.logoFileId} onChange={(id) => set("logoFileId", id)} uploadEnv={uploadEnv} id="lab-report-logo" />
          <PictureField label="Seal" hint="Printed at the bottom left of every page of a sample-wise report." fileId={v.sealFileId} onChange={(id) => set("sealFileId", id)} uploadEnv={uploadEnv} id="lab-report-seal" />
        </div>
        <h3 className="mt-5 mb-2 text-sm font-semibold">Labels over the two signature blocks</h3>
        <p className="mb-2 text-sm text-muted-foreground">The person and the signature picture come from the sign-off lines (the Sign-off lines tab) and the people&apos;s designations; only the printed label is set here. Empty: the form&apos;s own wording.</p>
        <div className="grid gap-4 sm:grid-cols-2">
          <Labelled label="Sample-wise, left block" hint={`Empty: ${sw.left}`}>
            <Input value={v.signSampleLeft} maxLength={60} onChange={(e) => set("signSampleLeft", e.target.value)} />
          </Labelled>
          <Labelled label="Sample-wise, right block" hint={`Empty: ${sw.right}`}>
            <Input value={v.signSampleRight} maxLength={60} onChange={(e) => set("signSampleRight", e.target.value)} />
          </Labelled>
          <Labelled label="Consolidated, left block" hint={`Empty: ${cs.left}`}>
            <Input value={v.signConsLeft} maxLength={60} onChange={(e) => set("signConsLeft", e.target.value)} />
          </Labelled>
          <Labelled label="Consolidated, right block" hint={`Empty: ${cs.right}`}>
            <Input value={v.signConsRight} maxLength={60} onChange={(e) => set("signConsRight", e.target.value)} />
          </Labelled>
        </div>
        <Button type="button" className="mt-4" disabled={pending} onClick={save}>
          {pending ? "Saving…" : "Save"}
        </Button>
      </Panel>
      <Panel title="Layout and fields of each lab department">
        <p className="mb-3 text-sm text-muted-foreground">A department that has not been set up prints the consolidated layout. The PDF is drawn each time it is opened, with the layout in force then.</p>
        {data.deptReport.length ? (
          <ul className="flex flex-col gap-3">
            {data.deptReport.map((d) => (
              <DeptCard key={`${d.code}-${d.format}-${d.email}`} d={d} />
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">No lab department is set up yet (Settings &gt; Organisation).</p>
        )}
      </Panel>
    </>
  );
}
