"use client";

import { Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { FileDropzone } from "@/components/common/file-dropzone";
import { useAskReason } from "@/components/common/reason-dialog";
import { FormDialog, Tag, useAct } from "@/components/projects/ui";
import { Labelled, Panel, selectCls } from "@/components/quotations/ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  addListValueAction,
  saveAlternateSignatoryAction,
  saveFormControlAction,
  saveCalibrationRuleAction,
  saveNumberingAction,
  saveLabSignoffAction,
  saveTemplateAction,
  saveTestAction,
  saveUlrPrefixAction,
  setListValueActiveAction,
} from "@/lib/actions/lab-settings";
import type { BlobEnv } from "@/lib/files";
import { formSettingsLabel, SIGN_FORM_LABEL, type SignForm } from "@/lib/lab/forms";
import { FIELD_TYPES, HEADER_SOURCES, HEADER_SOURCE_LABEL, type TemplateColumn, type TemplateDefinition, type TemplateField, type TemplateTable } from "@/lib/lab/types";
import type { LabSettingsData } from "@/lib/lab-report-data";
import { tokenLabel } from "@/lib/org/approval-table";
import { signatoryNeedsReason } from "@/lib/org/dept-people";
import { REASON_ASK } from "@/lib/reason";
import { ReportLayoutSettings } from "./settings-report";
import { COUNTER_RESETS, COUNTER_RESET_LABEL, COUNTER_SCOPES, COUNTER_SCOPE_LABEL } from "@/lib/quotes/number";
import { cn } from "@/lib/utils";
import { typedNumber, typedSigned } from "@/lib/quotes/strict-number";

const ROLE_TOKENS = ["level:11", "agm", "md", "level:10", "level:4", "level:2", "level:5", "level:3", "level:6", "dept_head", "dept_assistant"];
const TABS = [
  ["numbers", "Report numbers"],
  ["layout", "Report layout"],
  ["control", "Document control"],
  ["lists", "Dropdown lists"],
  ["signs", "Sign-off lines"],
  ["tests", "Tests and standards"],
  ["templates", "Data sheet templates"],
] as const;
type Tab = (typeof TABS)[number][0];
const LIST_TITLE: Record<string, string> = {
  capability_available: "Capability available (feasibility form)",
  feasibility_decision: "Overall feasibility decision",
  feasibility_reason: "Why a job is not feasible (Other is always offered, so this list may stay empty)",
};

/** Settings > Lab work: report numbers and retention, document-control details, dropdown lists, sign-off lines, the test list and the data sheet templates. */
export function LabSettingsView({ data, uploadEnv }: { data: LabSettingsData; uploadEnv: BlobEnv }) {
  const [tab, setTab] = useState<Tab>("numbers");
  return (
    <div className="flex flex-col gap-4">
      <div role="tablist" aria-label="Lab work settings" className="flex flex-wrap gap-1.5">
        {TABS.map(([k, label]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={cn("rounded-full border px-3.5 py-1.5 text-sm font-medium transition-colors", tab === k ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:bg-muted")}>
            {label}
          </button>
        ))}
      </div>
      {tab === "numbers" ? <Numbers data={data} /> : null}
      {tab === "layout" ? <ReportLayoutSettings data={data} uploadEnv={uploadEnv} /> : null}
      {tab === "control" ? <Control data={data} /> : null}
      {tab === "lists" ? <Lists data={data} /> : null}
      {tab === "signs" ? (
        <>
          <Signs data={data} uploadEnv={uploadEnv} />
          <Issuers data={data} />
        </>
      ) : null}
      {tab === "tests" ? <Tests data={data} /> : null}
      {tab === "templates" ? <Templates data={data} /> : null}
    </div>
  );
}

// ---- Who issues test reports (Issue #96) ----------------------------------------------------------------------------------------------------

function IssuerRow({ row, people }: { row: LabSettingsData["issuers"][number]; people: LabSettingsData["people"] }) {
  const { pending, run } = useAct();
  const [alt, setAlt] = useState(row.alternateId ?? "");
  const [reasonDialog, askReason] = useAskReason();
  // The signatory may issue reports in the institute's name, so changing or removing one says why (one line, kept in History). Naming the first one needs no reason.
  const save = async (mustAsk: boolean) => {
    const send = (reason: string | null) =>
      run(() => saveAlternateSignatoryAction(row.code, alt || null, reason), "Saved.", undefined, (message) => {
        // Somebody is named after all (by another person meanwhile): ask now.
        if (reason || message !== REASON_ASK) return false;
        void save(true);
        return true;
      });
    if (!mustAsk) return send(null);
    const reason = await askReason({
      title: alt ? `Change the alternate authorised signatory of ${row.name}` : `Remove the alternate authorised signatory of ${row.name}`,
      description: alt ? "This person may issue the department's test reports besides its head. Write why, in one line." : "Only the head will issue the department's test reports. Write why, in one line.",
      confirmLabel: "Save",
    });
    if (reason) send(reason);
  };
  return (
    <li className="flex flex-wrap items-center gap-2 py-2">
      <span className="w-44 font-medium wrap-anywhere">{row.name}</span>
      <span className="min-w-40 text-sm text-muted-foreground wrap-anywhere">Head: {row.heads || "nobody yet (Settings > Organisation)"}</span>
      <select className={cn(selectCls, "max-w-xs")} value={alt} onChange={(e) => setAlt(e.target.value)} aria-label={`Alternate authorised signatory for ${row.name}`}>
        <option value="">No alternate signatory</option>
        {people.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </select>
      <Button type="button" variant="outline" size="sm" disabled={pending || alt === (row.alternateId ?? "")} onClick={() => save(signatoryNeedsReason(row.alternateId, alt || null))}>
        Save
      </Button>
      {reasonDialog}
    </li>
  );
}

function Issuers({ data }: { data: LabSettingsData }) {
  return (
    <Panel title="Who issues test reports">
      <p className="mb-3 text-sm text-muted-foreground">
        Only the head (HOD) of the report&apos;s own department issues a test report. A department may also name one alternate authorised signatory, who may issue its reports too. Customer Support (Level 1) only sends a report once it is issued.
      </p>
      {data.issuers.length ? (
        <ul className="flex flex-col divide-y">
          {data.issuers.map((r) => (
            <IssuerRow key={r.code} row={r} people={data.people} />
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">No lab department is set up yet (Settings &gt; Organisation).</p>
      )}
    </Panel>
  );
}

// ---- Report numbers, ULR, retention -------------------------------------------------------------------------------------------------------------

function Numbers({ data }: { data: LabSettingsData }) {
  const { pending, run } = useAct();
  const n = data.numbering;
  const [v, setV] = useState({ reportPrefix: n.reportPrefix, reportPattern: n.reportPattern, reportScope: n.reportScope, reportReset: n.reportReset, sampleRetentionMonths: String(n.sampleRetentionMonths), placeOfIssue: n.placeOfIssue });
  const [ulr, setUlr] = useState<Record<string, string>>(data.ulr);
  const [allowExpired, setAllowExpired] = useState(data.allowExpiredCalibration);
  return (
    <>
      <Panel title="Test report numbers">
        {n.notice ? <p className="mb-3 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">{n.notice}</p> : null}
        <p className="mb-3 text-sm text-muted-foreground">
          A report number is made of the department code, the month and year, a running number and the sample letter (A for the first sample, B for the second...). The running number is taken once for each job card; a number is never used twice, even for a cancelled report. Reports cannot be saved until it is set up here.
        </p>
        <div className="grid gap-4 sm:grid-cols-2">
          <Labelled label="Prefix" hint={n.fallbackPrefix ? `Leave empty to use the quotation prefix (${n.fallbackPrefix}).` : "Leave empty to use the quotation prefix (Settings > Quotations)."}>
            <Input value={v.reportPrefix} maxLength={30} onChange={(e) => setV({ ...v, reportPrefix: e.target.value })} />
          </Labelled>
          <Labelled label="Number pattern" hint="Pieces you can use: {prefix} {dept} {mm} {yy} {fy} {seq4}. The sample letter is added at the end.">
            <Input value={v.reportPattern} maxLength={80} onChange={(e) => setV({ ...v, reportPattern: e.target.value })} />
          </Labelled>
          <Labelled label="How the running number counts">
            <select className={selectCls} value={v.reportScope} onChange={(e) => setV({ ...v, reportScope: e.target.value })}>
              <option value="">Choose...</option>
              {COUNTER_SCOPES.map((s) => (
                <option key={s} value={s}>
                  {COUNTER_SCOPE_LABEL[s]}
                </option>
              ))}
            </select>
          </Labelled>
          <Labelled label="When the running number starts again">
            <select className={selectCls} value={v.reportReset} onChange={(e) => setV({ ...v, reportReset: e.target.value })}>
              <option value="">Choose...</option>
              {COUNTER_RESETS.map((s) => (
                <option key={s} value={s}>
                  {COUNTER_RESET_LABEL[s]}
                </option>
              ))}
            </select>
          </Labelled>
          <Labelled label="Keep samples for (months)" hint="After this many months from the report date, the sample shows in the list of samples due for disposal.">
            <Input type="number" min={0} max={60} value={v.sampleRetentionMonths} onChange={(e) => setV({ ...v, sampleRetentionMonths: e.target.value })} />
          </Labelled>
          <Labelled label="Place of issue" hint="Printed on the report. Leave empty to type it on each report.">
            <Input value={v.placeOfIssue} maxLength={80} onChange={(e) => setV({ ...v, placeOfIssue: e.target.value })} />
          </Labelled>
        </div>
        <Button type="button" className="mt-4" disabled={pending} onClick={() => run(() => saveNumberingAction({ ...v, sampleRetentionMonths: typedNumber(v.sampleRetentionMonths) }), "Saved.")}>
          {pending ? "Saving…" : "Save"}
        </Button>
      </Panel>
      <Panel title="Calibration">
        <p className="mb-3 text-sm text-muted-foreground">
          Each machine&apos;s calibration due date is kept in Settings &gt; Projects. When a machine on a report has no valid calibration date on the day of the test, the report cannot be authorised (and an amendment cannot be saved) until the person who authorises it records why it may go ahead.
        </p>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-0.5 size-5 shrink-0" checked={allowExpired} onChange={(e) => setAllowExpired(e.target.checked)} />
          <span>
            <strong>Allow authorising with expired calibration, with a reason.</strong> Switch this off to stop it altogether: a report with a machine out of calibration then cannot be authorised or amended at all until the date is put right.
          </span>
        </label>
        <Button type="button" className="mt-4" disabled={pending} onClick={() => run(() => saveCalibrationRuleAction(allowExpired), "Saved.")}>
          {pending ? "Saving…" : "Save"}
        </Button>
      </Panel>
      <Panel title="ULR number prefix for each lab">
        <p className="mb-3 text-sm text-muted-foreground">The ULR number of a report is typed on the report. If a lab has a fixed beginning, write it here and it is put in front when a new report starts. Leave it empty if there is none.</p>
        {data.depts.length ? (
          <ul className="flex flex-col gap-2">
            {data.depts.map((d) => (
              <li key={d.code} className="flex flex-wrap items-center gap-2">
                <span className="w-44 font-medium wrap-anywhere">{d.name}</span>
                <Input className="max-w-xs" value={ulr[d.code] ?? ""} maxLength={60} onChange={(e) => setUlr({ ...ulr, [d.code]: e.target.value })} aria-label={`ULR prefix for ${d.name}`} />
                <Button type="button" variant="outline" size="sm" disabled={pending} onClick={() => run(() => saveUlrPrefixAction(d.code, ulr[d.code] ?? ""), "Saved.")}>
                  Save
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">No lab department is set up yet (Settings &gt; Organisation).</p>
        )}
      </Panel>
    </>
  );
}

// ---- Document control -----------------------------------------------------------------------------------------------------------------------------------

interface ControlValues {
  formNo: string;
  issueNo: string;
  issueDate: string;
  amendNo: string;
  amendDate: string;
}

/** The five document-control boxes. Outside the screens that use it, so it keeps its own typing while they re-draw. */
function ControlFields({ v, set }: { v: ControlValues; set: (v: ControlValues) => void }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
      <Labelled label="Form number">
        <Input value={v.formNo} maxLength={60} onChange={(e) => set({ ...v, formNo: e.target.value })} />
      </Labelled>
      <Labelled label="Issue number">
        <Input value={v.issueNo} maxLength={30} onChange={(e) => set({ ...v, issueNo: e.target.value })} />
      </Labelled>
      <Labelled label="Issue date">
        <Input type="date" value={v.issueDate} onChange={(e) => set({ ...v, issueDate: e.target.value })} />
      </Labelled>
      <Labelled label="Amendment number">
        <Input value={v.amendNo} maxLength={30} onChange={(e) => set({ ...v, amendNo: e.target.value })} />
      </Labelled>
      <Labelled label="Amendment date">
        <Input type="date" value={v.amendDate} onChange={(e) => set({ ...v, amendDate: e.target.value })} />
      </Labelled>
    </div>
  );
}

function ControlRow({ title, initial }: { title: string; initial: ControlValues & { formKey: string } }) {
  const { pending, run } = useAct();
  const [v, setV] = useState<ControlValues>({ formNo: initial.formNo, issueNo: initial.issueNo, issueDate: initial.issueDate, amendNo: initial.amendNo, amendDate: initial.amendDate });
  return (
    <div className="rounded-xl border p-3">
      <p className="mb-2 font-medium">{title}</p>
      <ControlFields v={v} set={setV} />
      <Button type="button" variant="outline" size="sm" className="mt-3" disabled={pending} onClick={() => run(() => saveFormControlAction(initial.formKey, v), "Saved.")}>
        Save
      </Button>
    </div>
  );
}

function Control({ data }: { data: LabSettingsData }) {
  return (
    <Panel title="Document control of each form">
      <p className="mb-3 text-sm text-muted-foreground">Printed in the footer of the form and its PDF. Write them as your quality manual gives them (nothing is filled in for you). The data sheet templates carry their own, in the Data sheet templates tab.</p>
      <div className="flex flex-col gap-3">
        {data.forms.map((f) => (
          <ControlRow key={f.formKey} title={formSettingsLabel(f.formKey, f.title)} initial={f} />
        ))}
      </div>
    </Panel>
  );
}

// ---- Lists ---------------------------------------------------------------------------------------------------------------------------------------------------

function ListBlock({ listKey, items }: { listKey: string; items: LabSettingsData["lists"] }) {
  const { pending, run } = useAct();
  const [value, setValue] = useState("");
  return (
    <div className="rounded-xl border p-3">
      <p className="mb-2 font-medium">{LIST_TITLE[listKey] ?? listKey}</p>
      <ul className="mb-3 flex flex-col divide-y">
        {items.map((i) => (
          <li key={i.id} className="flex flex-wrap items-center gap-2 py-1.5">
            <span className={cn("flex-1 wrap-anywhere", !i.isActive && "text-muted-foreground line-through")}>{i.value}</span>
            {!i.isActive ? <Tag tone="plain">Hidden</Tag> : null}
            <Button type="button" variant="ghost" size="sm" disabled={pending} onClick={() => run(() => setListValueActiveAction(i.id, !i.isActive), i.isActive ? "Hidden. Old forms keep it." : "Shown again.")}>
              {i.isActive ? "Hide" : "Show"}
            </Button>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        <Input className="max-w-xs" value={value} maxLength={60} placeholder="New value" onChange={(e) => setValue(e.target.value)} aria-label={`New value for ${LIST_TITLE[listKey] ?? listKey}`} />
        <Button type="button" variant="outline" disabled={pending || !value.trim()} onClick={() => run(() => addListValueAction(listKey, value), "Added.", () => setValue(""))}>
          <Plus aria-hidden /> Add
        </Button>
      </div>
    </div>
  );
}

function Lists({ data }: { data: LabSettingsData }) {
  const keys = Object.keys(LIST_TITLE);
  return (
    <Panel title="Dropdown lists">
      <p className="mb-3 text-sm text-muted-foreground">The choices in the feasibility form. Only the values below are there to begin with: add the ones you need. A value that was used is hidden, never deleted, so old forms still show it.</p>
      <div className="flex flex-col gap-3">
        {keys.map((k) => (
          <ListBlock key={k} listKey={k} items={data.lists.filter((l) => l.listKey === k)} />
        ))}
      </div>
    </Panel>
  );
}

// ---- Sign-off lines -------------------------------------------------------------------------------------------------------------------------------------

type SignRow = LabSettingsData["signoffs"][number];

function SignLine({ row, uploadEnv }: { row: SignRow; uploadEnv: BlobEnv }) {
  const { pending, run } = useAct();
  const [s, setS] = useState({ label: row.label, token: row.token, signatureFileId: row.signatureFileId });
  const empty = row.token === "";
  return (
    <li className="rounded-xl border p-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <Labelled label="Line label">
          <Input value={s.label} maxLength={60} onChange={(e) => setS({ ...s, label: e.target.value })} />
        </Labelled>
        <Labelled label="Role" hint={empty ? "Empty: the person who did it signs. The name printed is the real person." : row.holders ? `Today: ${row.holders}` : "Nobody holds this role yet (Settings > Organisation)."}>
          <select className={selectCls} value={s.token} onChange={(e) => setS({ ...s, token: e.target.value })}>
            <option value="">The person who did it (no fixed role)</option>
            {[...new Set([...ROLE_TOKENS, s.token].filter(Boolean))].map((t) => (
              <option key={t} value={t}>
                {tokenLabel(t)}
              </option>
            ))}
          </select>
        </Labelled>
      </div>
      <div className="mt-3 text-sm">
        <p className="mb-1 font-medium">Signature picture</p>
        {s.signatureFileId ? (
          <p className="mb-2">
            <a className="text-primary underline" href={`/api/files/${s.signatureFileId}`} target="_blank" rel="noreferrer">
              Signature uploaded
            </a>{" "}
            <Button type="button" variant="ghost" size="sm" onClick={() => setS({ ...s, signatureFileId: null })}>
              Remove
            </Button>
          </p>
        ) : (
          <FileDropzone env={uploadEnv} multiple={false} onUploaded={(f) => setS({ ...s, signatureFileId: f[0]?.id ?? null })} id={`lab-sign-${row.formKey}-${row.position}`} hint="PNG or JPG" />
        )}
        <p className="mt-1 text-muted-foreground">It prints above the name only when the person who signed holds this role. Nobody&apos;s picture is ever used for someone else.</p>
      </div>
      <Button type="button" variant="outline" size="sm" className="mt-3" disabled={pending} onClick={() => run(() => saveLabSignoffAction({ formKey: row.formKey, position: row.position, ...s }), "Saved.")}>
        Save this line
      </Button>
    </li>
  );
}

function Signs({ data, uploadEnv }: { data: LabSettingsData; uploadEnv: BlobEnv }) {
  const forms = [...new Set(data.signoffs.map((s) => s.formKey))] as SignForm[];
  return (
    <Panel title="Sign-off lines">
      <p className="mb-3 text-sm text-muted-foreground">
        The lines at the foot of each form (Checked by, Approved by...). The role sets whose signature picture may print; for the test report these are also the reviewer and the authoriser. Who may actually review and authorise a report is decided by the approval table (Settings &gt; Organisation, rows for the final report and for changes after authorisation).
      </p>
      <div className="flex flex-col gap-5">
        {forms.map((f) => (
          <div key={f}>
            <h3 className="mb-2 text-base font-semibold">{SIGN_FORM_LABEL[f]}</h3>
            <ul className="flex flex-col gap-3">
              {data.signoffs
                .filter((s) => s.formKey === f)
                .map((s) => (
                  <SignLine key={`${s.formKey}-${s.position}`} row={s} uploadEnv={uploadEnv} />
                ))}
            </ul>
          </div>
        ))}
      </div>
    </Panel>
  );
}

// ---- Tests ----------------------------------------------------------------------------------------------------------------------------------------------------

function TestRow({ t, data }: { t: LabSettingsData["tests"][number]; data: LabSettingsData }) {
  const { pending, run } = useAct();
  const [v, setV] = useState({ name: t.name, standard: t.standard, templateId: t.templateId ?? "", active: t.isActive });
  return (
    <li className="grid gap-2 rounded-xl border p-3 sm:grid-cols-[1.2fr_1.5fr_1fr_auto] sm:items-end">
      <Labelled label="Test">
        <Input value={v.name} maxLength={120} onChange={(e) => setV({ ...v, name: e.target.value })} />
      </Labelled>
      <Labelled label="Standard">
        <Input value={v.standard} maxLength={500} onChange={(e) => setV({ ...v, standard: e.target.value })} />
      </Labelled>
      <Labelled label="Data sheet">
        <select className={selectCls} value={v.templateId} onChange={(e) => setV({ ...v, templateId: e.target.value })}>
          <option value="">General (chosen on the job)</option>
          {data.templates.filter((x) => x.isActive).map((x) => (
            <option key={x.id} value={x.id}>
              {x.name}
            </option>
          ))}
        </select>
      </Labelled>
      <div className="flex items-center gap-2">
        <label className="flex items-center gap-1.5 text-sm">
          <input type="checkbox" checked={v.active} onChange={(e) => setV({ ...v, active: e.target.checked })} /> In use
        </label>
        <Button type="button" variant="outline" size="sm" disabled={pending} onClick={() => run(() => saveTestAction({ id: t.id, deptCode: t.deptCode, name: v.name, standard: v.standard, templateId: v.templateId || null, active: v.active }), "Saved.")}>
          Save
        </Button>
      </div>
    </li>
  );
}

function NewTest({ dept, data }: { dept: string; data: LabSettingsData }) {
  const { pending, run } = useAct();
  const [v, setV] = useState({ name: "", standard: "", templateId: "" });
  return (
    <div className="grid gap-2 rounded-xl border border-dashed p-3 sm:grid-cols-[1.2fr_1.5fr_1fr_auto] sm:items-end">
      <Labelled label="New test">
        <Input value={v.name} maxLength={120} onChange={(e) => setV({ ...v, name: e.target.value })} />
      </Labelled>
      <Labelled label="Standard">
        <Input value={v.standard} maxLength={500} onChange={(e) => setV({ ...v, standard: e.target.value })} />
      </Labelled>
      <Labelled label="Data sheet">
        <select className={selectCls} value={v.templateId} onChange={(e) => setV({ ...v, templateId: e.target.value })}>
          <option value="">General (chosen on the job)</option>
          {data.templates.filter((x) => x.isActive).map((x) => (
            <option key={x.id} value={x.id}>
              {x.name}
            </option>
          ))}
        </select>
      </Labelled>
      <Button type="button" disabled={pending || !v.name.trim()} onClick={() => run(() => saveTestAction({ deptCode: dept, name: v.name, standard: v.standard, templateId: v.templateId || null, active: true }), "Added.", () => setV({ name: "", standard: "", templateId: "" }))}>
        <Plus aria-hidden /> Add
      </Button>
    </div>
  );
}

function Tests({ data }: { data: LabSettingsData }) {
  const [dept, setDept] = useState(data.depts[0]?.code ?? "");
  return (
    <Panel title="Tests and standards">
      <p className="mb-3 text-sm text-muted-foreground">The tests each lab offers and the standard each follows. The job card and the data sheet offer this list, and the standard is filled in from it (the person can still type another). Nothing is filled in for you.</p>
      {data.depts.length ? (
        <>
          <Labelled label="Department" className="mb-3 max-w-sm">
            <select className={selectCls} value={dept} onChange={(e) => setDept(e.target.value)}>
              {data.depts.map((d) => (
                <option key={d.code} value={d.code}>
                  {d.name}
                </option>
              ))}
            </select>
          </Labelled>
          <ul className="mb-3 flex flex-col gap-2">
            {data.tests
              .filter((t) => t.deptCode === dept)
              .map((t) => (
                <TestRow key={`${t.id}-${t.name}-${t.standard}-${t.templateId}-${t.isActive}`} t={t} data={data} />
              ))}
          </ul>
          <NewTest key={dept} dept={dept} data={data} />
        </>
      ) : (
        <p className="text-sm text-muted-foreground">No lab department is set up yet (Settings &gt; Organisation).</p>
      )}
    </Panel>
  );
}

// ---- Data sheet templates ---------------------------------------------------------------------------------------------------------------------------------

type TemplateRow = LabSettingsData["templates"][number];

/** The lowest or highest value of a reading. It keeps what is typed ("2.", "-"); text that is not a number goes on as NaN and saving refuses it (Issue #118). */
function LimitBox({ value, onChange, disabled }: { value: number | null | undefined; onChange: (n: number | null) => void; disabled: boolean }) {
  const [text, setText] = useState(value == null ? "" : String(value));
  const read = (t: string) => (t.trim() ? typedSigned(t, 6) : null);
  // The line now shows another field (one above it was removed): follow the new value.
  const [seen, setSeen] = useState(value ?? null);
  if (!Object.is(seen, value ?? null)) {
    setSeen(value ?? null);
    if (!Object.is(read(text), value ?? null)) setText(value == null || Number.isNaN(value) ? "" : String(value));
  }
  return (
    <Input
      inputMode="text"
      disabled={disabled}
      value={text}
      aria-invalid={Number.isNaN(read(text)) || undefined}
      onChange={(e) => {
        setText(e.target.value);
        onChange(read(e.target.value));
      }}
    />
  );
}

function FieldEditor({ f, set, remove, header }: { f: TemplateField; set: (f: TemplateField) => void; remove: () => void; header: boolean }) {
  return (
    <li className="grid gap-2 rounded-lg border p-2 sm:grid-cols-[1.4fr_1fr_0.7fr_0.6fr_0.6fr_auto] sm:items-end">
      <Labelled label="Label">
        <Input value={f.label} maxLength={120} onChange={(e) => set({ ...f, label: e.target.value })} />
      </Labelled>
      <Labelled label="Kind">
        <select className={selectCls} value={f.type} onChange={(e) => set({ ...f, type: e.target.value as TemplateField["type"] })}>
          {FIELD_TYPES.map((t) => (
            <option key={t} value={t}>
              {{ text: "Short text", longtext: "Long text", number: "Number", date: "Date", time: "Time", equipment: "Equipment (from the facility list)", signer: "Tested / checked / approved by" }[t]}
            </option>
          ))}
        </select>
      </Labelled>
      <Labelled label="Unit">
        <Input value={f.unit ?? ""} maxLength={20} onChange={(e) => set({ ...f, unit: e.target.value })} />
      </Labelled>
      <Labelled label="Lowest">
        <LimitBox disabled={f.type !== "number"} value={f.min} onChange={(n) => set({ ...f, min: n })} />
      </Labelled>
      <Labelled label="Highest">
        <LimitBox disabled={f.type !== "number"} value={f.max} onChange={(n) => set({ ...f, max: n })} />
      </Labelled>
      <Button type="button" variant="ghost" size="icon" onClick={remove} aria-label={`Remove ${f.label || "field"}`}>
        <Trash2 aria-hidden />
      </Button>
      {header ? (
        <Labelled label="First value comes from" className="sm:col-span-6">
          <select className={selectCls} value={f.source ?? ""} onChange={(e) => set({ ...f, source: e.target.value ? (e.target.value as TemplateField["source"]) : null })}>
            <option value="">Typed by the person</option>
            {HEADER_SOURCES.map((s) => (
              <option key={s} value={s}>
                {HEADER_SOURCE_LABEL[s]}
              </option>
            ))}
          </select>
        </Labelled>
      ) : null}
    </li>
  );
}

function ColumnEditor({ c, set, remove }: { c: TemplateColumn; set: (c: TemplateColumn) => void; remove: () => void }) {
  return (
    <li className="grid gap-2 rounded-lg border p-2 sm:grid-cols-[1.4fr_0.9fr_0.7fr_0.6fr_0.6fr_1fr_auto] sm:items-end">
      <Labelled label="Column">
        <Input value={c.label} maxLength={120} onChange={(e) => set({ ...c, label: e.target.value })} />
      </Labelled>
      <Labelled label="Kind">
        <select className={selectCls} value={c.type ?? "text"} onChange={(e) => set({ ...c, type: e.target.value as TemplateColumn["type"] })}>
          <option value="text">Text</option>
          <option value="number">Number</option>
          <option value="date">Date</option>
          <option value="time">Time</option>
        </select>
      </Labelled>
      <Labelled label="Unit">
        <Input value={c.unit ?? ""} maxLength={20} onChange={(e) => set({ ...c, unit: e.target.value })} />
      </Labelled>
      <Labelled label="Lowest">
        <LimitBox disabled={c.type !== "number" || !!c.calc} value={c.min} onChange={(n) => set({ ...c, min: n })} />
      </Labelled>
      <Labelled label="Highest">
        <LimitBox disabled={c.type !== "number" || !!c.calc} value={c.max} onChange={(n) => set({ ...c, max: n })} />
      </Labelled>
      <Labelled label="Worked out">
        <select className={selectCls} value={c.calc ?? ""} onChange={(e) => set({ ...c, calc: e.target.value ? (e.target.value as TemplateColumn["calc"]) : null })}>
          <option value="">Typed</option>
          <option value="totalHours">Hours of the row (start and end time)</option>
          <option value="cumulativeHours">Running total of hours</option>
        </select>
      </Labelled>
      <Button type="button" variant="ghost" size="icon" onClick={remove} aria-label={`Remove ${c.label || "column"}`}>
        <Trash2 aria-hidden />
      </Button>
    </li>
  );
}

const blankField = (): TemplateField => ({ key: "", label: "", type: "text" });
const blankColumn = (): TemplateColumn => ({ key: "", label: "", type: "text" });

function TemplateDialog({ row, data, open, onOpenChange }: { row: TemplateRow | null; data: LabSettingsData; open: boolean; onOpenChange: (o: boolean) => void }) {
  const { pending, run } = useAct();
  const [name, setName] = useState(row?.name ?? "");
  const [deptCode, setDeptCode] = useState(row?.deptCode ?? "");
  const [isGeneral, setIsGeneral] = useState(row?.isGeneral ?? false);
  const [active, setActive] = useState(row?.isActive ?? true);
  const [control, setControl] = useState<ControlValues>({ formNo: row?.formNo ?? "", issueNo: row?.issueNo ?? "", issueDate: row?.issueDate ?? "", amendNo: row?.amendNo ?? "", amendDate: row?.amendDate ?? "" });
  const [def, setDef] = useState<TemplateDefinition>(row?.definition ?? { headerFields: [], testFields: [], tables: [] });
  const setList = (which: "headerFields" | "testFields", i: number, f: TemplateField | null) => setDef((d) => ({ ...d, [which]: f ? d[which].map((x, k) => (k === i ? f : x)) : d[which].filter((_, k) => k !== i) }));
  const setTable = (ti: number, t: TemplateTable | null) => setDef((d) => ({ ...d, tables: t ? d.tables.map((x, k) => (k === ti ? t : x)) : d.tables.filter((_, k) => k !== ti) }));
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      wide
      title={row ? `Change "${row.name}"` : "New data sheet template"}
      description="The fields at the top of the sheet, the fields for this test, and the tables of readings. A reading outside the lowest and highest value is marked on the sheet; it is never blocked."
      pending={pending}
      onSubmit={() => run(() => saveTemplateAction({ id: row?.id, name, deptCode: deptCode || null, isGeneral, control, definition: def, active }), "Saved.", () => onOpenChange(false))}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Labelled label="Template name">
          <Input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
        </Labelled>
        <Labelled label="Department (empty: any)">
          <select className={selectCls} value={deptCode} onChange={(e) => setDeptCode(e.target.value)}>
            <option value="">Any department</option>
            {data.depts.map((d) => (
              <option key={d.code} value={d.code}>
                {d.name}
              </option>
            ))}
          </select>
        </Labelled>
      </div>
      <div className="flex flex-wrap gap-4 text-sm">
        <label className="flex items-center gap-1.5">
          <input type="checkbox" checked={isGeneral} onChange={(e) => setIsGeneral(e.target.checked)} /> General template (offered for any test)
        </label>
        <label className="flex items-center gap-1.5">
          <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} /> In use
        </label>
      </div>
      <div>
        <p className="mb-1 font-medium">Document control of this sheet</p>
        <ControlFields v={control} set={setControl} />
      </div>
      {(
        [
          ["headerFields", "Fields at the top", true],
          ["testFields", "Fields for the test", false],
        ] as const
      ).map(([which, title, header]) => (
        <div key={which}>
          <p className="mb-1 font-medium">{title}</p>
          <ul className="flex flex-col gap-2">
            {def[which].map((f, i) => (
              <FieldEditor key={i} f={f} header={header} set={(x) => setList(which, i, x)} remove={() => setList(which, i, null)} />
            ))}
          </ul>
          <Button type="button" variant="outline" size="sm" className="mt-2" onClick={() => setDef((d) => ({ ...d, [which]: [...d[which], blankField()] }))}>
            <Plus aria-hidden /> Add a field
          </Button>
        </div>
      ))}
      <div>
        <p className="mb-1 font-medium">Tables of readings</p>
        <div className="flex flex-col gap-3">
          {def.tables.map((t, ti) => (
            <div key={ti} className="rounded-xl border p-2">
              <div className="mb-2 flex gap-2">
                <Input value={t.title} maxLength={120} placeholder="Table title" onChange={(e) => setTable(ti, { ...t, title: e.target.value })} aria-label="Table title" />
                <Button type="button" variant="ghost" size="icon" onClick={() => setTable(ti, null)} aria-label={`Remove the table ${t.title}`}>
                  <Trash2 aria-hidden />
                </Button>
              </div>
              <ul className="flex flex-col gap-2">
                {t.columns.map((c, ci) => (
                  <ColumnEditor key={ci} c={c} set={(x) => setTable(ti, { ...t, columns: t.columns.map((y, k) => (k === ci ? x : y)) })} remove={() => setTable(ti, { ...t, columns: t.columns.filter((_, k) => k !== ci) })} />
                ))}
              </ul>
              <Button type="button" variant="outline" size="sm" className="mt-2" onClick={() => setTable(ti, { ...t, columns: [...t.columns, blankColumn()] })}>
                <Plus aria-hidden /> Add a column
              </Button>
            </div>
          ))}
        </div>
        <Button type="button" variant="outline" size="sm" className="mt-2" onClick={() => setDef((d) => ({ ...d, tables: [...d.tables, { key: "", title: "", columns: [blankColumn()] }] }))}>
          <Plus aria-hidden /> Add a table
        </Button>
      </div>
    </FormDialog>
  );
}

function Templates({ data }: { data: LabSettingsData }) {
  const [editing, setEditing] = useState<{ row: TemplateRow | null; n: number } | null>(null);
  const [n, setN] = useState(0);
  return (
    <Panel
      title="Data sheet templates"
      action={
        <Button
          type="button"
          size="sm"
          onClick={() => {
            setN(n + 1);
            setEditing({ row: null, n: n + 1 });
          }}
        >
          <Plus aria-hidden /> New template
        </Button>
      }
    >
      <p className="mb-3 text-sm text-muted-foreground">The layouts a raw data sheet starts from. Salt spray and a general template are there to begin with. Changing a template does not change sheets already made from it.</p>
      <ul className="flex flex-col divide-y">
        {data.templates.map((t) => (
          <li key={t.id} className="flex flex-wrap items-center gap-2 py-2">
            <span className="font-medium wrap-anywhere">{t.name}</span>
            {t.isGeneral ? <Tag tone="info">General</Tag> : null}
            {t.deptCode ? <Tag tone="plain">{t.deptCode}</Tag> : null}
            {!t.isActive ? <Tag tone="plain">Not in use</Tag> : null}
            {t.formNo ? <span className="text-sm text-muted-foreground">{t.formNo}</span> : null}
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="ml-auto"
              onClick={() => {
                setN(n + 1);
                setEditing({ row: t, n: n + 1 });
              }}
            >
              Change
            </Button>
          </li>
        ))}
      </ul>
      {editing ? <TemplateDialog key={editing.n} row={editing.row} data={data} open onOpenChange={(o) => (o ? null : setEditing(null))} /> : null}
    </Panel>
  );
}
