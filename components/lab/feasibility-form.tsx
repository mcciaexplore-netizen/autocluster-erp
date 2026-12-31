"use client";

import { Plus, Trash2, X } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { useAskReason } from "@/components/common/reason-dialog";
import { FileDropzone } from "@/components/common/file-dropzone";
import { useAct } from "@/components/projects/ui";
import { selectCls, textareaCls } from "@/components/quotations/ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { approveFeasibilityAction, checkFeasibilityAction, saveFeasibilityAction, sendBackFeasibilityAction } from "@/lib/actions/lab-feasibility";
import { decisionLabel, feasibilityAnswer, OTHER_REASON } from "@/lib/lab/feasibility-reason";
import { amendLabel } from "@/lib/lab/jobcard";
import { LIMIT } from "@/lib/lab/limits";
import type { FeasibilityView } from "@/lib/lab/views";
import { DRAWING_HINT, type BlobEnv } from "@/lib/files";
import { formatDate } from "@/lib/format";
import { ChangesBlock, ControlFooter, DocBar, DocStatus, Notice, ReadOnlyNote, SheetHead, SignBlock } from "./chrome";

interface RowState {
  scopeOfWork: string;
  technicalRequirement: string;
  capabilityAvailable: string;
  capabilityDetails: string;
  capabilitySpecification: string;
  specialRequirements: string;
  withVendor: boolean;
  drawing: { id: string; name: string } | null;
}
const blankRow = (): RowState => ({ scopeOfWork: "", technicalRequirement: "", capabilityAvailable: "", capabilityDetails: "", capabilitySpecification: "", specialRequirements: "", withVendor: false, drawing: null });

function Cell({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex min-w-0 flex-col gap-1 text-sm font-medium">
      <span className="text-muted-foreground">{label}</span>
      {children}
    </label>
  );
}

export function FeasibilityForm({ data, uploadEnv }: { data: FeasibilityView; uploadEnv: BlobEnv }) {
  const { pending, run } = useAct();
  const [reasonDialog, askReason] = useAskReason();
  const editable = data.can.edit;
  const [f, setF] = useState({
    formDate: data.formDate,
    deptCode: data.deptCode ?? "",
    customerName: data.customerName,
    customerAddress: data.customerAddress,
    contactPerson: data.contactPerson,
    contactNumber: data.contactNumber,
    email: data.email,
    technicalRequirement: data.technicalRequirement,
    decision: data.decision,
    reason: data.reason,
    reasonNote: data.reasonNote,
  });
  const [rows, setRows] = useState<RowState[]>(() => (data.rows.length ? data.rows.map((r) => ({ ...r, drawing: r.drawing })) : [blankRow()]));
  const answer = feasibilityAnswer(f.decision);
  const decide = (decision: string) => {
    set("decision", decision);
    // One part only: with vendor help it is that part.
    if (feasibilityAnswer(decision) === "VENDOR" && rows.length === 1) setRow(0, { withVendor: true });
  };
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  const setRow = (i: number, p: Partial<RowState>) => setRows((l) => l.map((r, j) => (j === i ? { ...r, ...p } : r)));

  async function save() {
    let reason: string | undefined;
    if (data.status !== "DRAFT") {
      const r = await askReason({
        title: data.status === "APPROVED" ? `Change this approved form? It becomes Amendment ${amendLabel(data.amendNo + 1)}.` : "Change this checked form?",
        description: "It goes back to a draft and has to be checked again. Please say why.",
        confirmLabel: "Change and save",
      });
      if (!r) return;
      reason = r;
    }
    const input = { ...f, deptCode: f.deptCode || null, rows: rows.map((r) => ({ ...r, drawingFileId: r.drawing?.id ?? null })) };
    run(() => saveFeasibilityAction(data.id, input, reason), "Saved.");
  }

  const cap = (n: number) => `${n.toLocaleString("en-IN")}`;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2 print:hidden">
        <h1 className="text-2xl font-semibold wrap-anywhere">Feasibility form</h1>
        <DocStatus status={data.status} amendNo={data.amendNo} />
        <span className="text-sm text-muted-foreground">
          Enquiry{" "}
          <Link href={`/crm/enquiries/${data.leadId}`} className="font-medium text-primary underline-offset-2 hover:underline">
            {data.leadNo}
          </Link>
          {data.projectId ? (
            <>
              {" "}
              ·{" "}
              <Link href={`/projects/${data.projectId}`} className="font-medium text-primary underline-offset-2 hover:underline">
                Project
              </Link>
            </>
          ) : null}
        </span>
      </div>
      <DocBar kind="lab_feasibility" id={data.id} name="Feasibility form" status={data.status} can={data.can} acts={{ check: checkFeasibilityAction, approve: approveFeasibilityAction, sendBack: sendBackFeasibilityAction }} pdf={`/lab/feasibility/${data.id}/pdf`}>
        {editable ? (
          <Button type="button" variant="secondary" disabled={pending} onClick={save}>
            {pending ? "Saving…" : "Save"}
          </Button>
        ) : null}
      </DocBar>
      {!editable ? <ReadOnlyNote what="form" dept={data.deptName} /> : null}
      {editable && data.status === "CHECKED" ? <Notice>Checked by {data.checkedByName}. The HOD approves it next{data.projectId ? "" : answer === "VENDOR" ? "; Purchase is then told to ask the vendors" : answer === "NO" ? "; the enquiry is then marked Lost (Not feasible)" : ""}. Any change now needs a reason and sends it back to a draft.</Notice> : null}
      {editable && data.status === "APPROVED" ? <Notice>Approved. A change now is an amendment and needs a reason.</Notice> : null}

      <article className="rounded-2xl border bg-card p-4 sm:p-6 print:border-0 print:p-0">
        <SheetHead org={data.org} title="Feasibility Check" />
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <Cell label="Date">
            <Input type="date" value={f.formDate} disabled={!editable} onChange={(e) => set("formDate", e.target.value)} />
          </Cell>
          <Cell label="Quotation number">
            <div className="flex min-h-11 items-center rounded-xl border bg-muted/40 px-3 text-base wrap-anywhere">{data.quotationNo || <span className="text-muted-foreground">Shows here once there is a quotation</span>}</div>
          </Cell>
          <Cell label="Department">
            <select className={selectCls} value={f.deptCode} disabled={!editable} onChange={(e) => set("deptCode", e.target.value)}>
              <option value="">Choose…</option>
              {data.departments.map((d) => (
                <option key={d.code} value={d.code}>
                  {d.name}
                </option>
              ))}
            </select>
          </Cell>
          <Cell label="Customer name">
            <Input value={f.customerName} maxLength={LIMIT.short} disabled={!editable} onChange={(e) => set("customerName", e.target.value)} />
          </Cell>
          <Cell label="Customer address">
            <textarea className={textareaCls} rows={2} maxLength={LIMIT.line} value={f.customerAddress} disabled={!editable} onChange={(e) => set("customerAddress", e.target.value)} />
          </Cell>
          <Cell label="Contact person">
            <Input value={f.contactPerson} maxLength={LIMIT.short} disabled={!editable} onChange={(e) => set("contactPerson", e.target.value)} />
          </Cell>
          <Cell label="Contact number">
            <Input value={f.contactNumber} maxLength={60} inputMode="tel" disabled={!editable} onChange={(e) => set("contactNumber", e.target.value)} />
          </Cell>
          <Cell label="Email">
            <Input value={f.email} maxLength={200} type="email" disabled={!editable} onChange={(e) => set("email", e.target.value)} />
          </Cell>
          <div className="sm:col-span-2">
            <Cell label="Technical requirement">
              <textarea className={textareaCls} rows={3} maxLength={LIMIT.text} value={f.technicalRequirement} disabled={!editable} onChange={(e) => set("technicalRequirement", e.target.value)} />
              <span className="text-xs font-normal text-muted-foreground">
                {cap(f.technicalRequirement.length)} of {cap(LIMIT.text)} characters
              </span>
            </Cell>
          </div>
        </div>

        <h3 className="mt-5 mb-2 text-base font-semibold text-primary">Feasibility</h3>
        <div className="flex flex-col gap-3">
          {rows.map((r, i) => (
            <fieldset key={i} className="rounded-xl border p-3">
              <legend className="px-1 text-sm font-semibold">Row {i + 1}</legend>
              <div className="grid gap-3 sm:grid-cols-2">
                <Cell label="Scope of work">
                  <textarea className={textareaCls} rows={2} maxLength={LIMIT.text} value={r.scopeOfWork} disabled={!editable} onChange={(e) => setRow(i, { scopeOfWork: e.target.value })} />
                </Cell>
                <Cell label="Technical requirement">
                  <textarea className={textareaCls} rows={2} maxLength={LIMIT.text} value={r.technicalRequirement} disabled={!editable} onChange={(e) => setRow(i, { technicalRequirement: e.target.value })} />
                </Cell>
                <Cell label="Capability available">
                  <select className={selectCls} value={r.capabilityAvailable} disabled={!editable} onChange={(e) => setRow(i, { capabilityAvailable: e.target.value })}>
                    <option value="">Choose…</option>
                    {[...new Set([...(r.capabilityAvailable ? [r.capabilityAvailable] : []), ...data.lists.available])].map((v) => (
                      <option key={v} value={v}>
                        {v}
                      </option>
                    ))}
                  </select>
                </Cell>
                <Cell label="Capability details">
                  <textarea className={textareaCls} rows={2} maxLength={LIMIT.text} value={r.capabilityDetails} disabled={!editable} onChange={(e) => setRow(i, { capabilityDetails: e.target.value })} />
                </Cell>
                <Cell label="Capability specification">
                  <textarea className={textareaCls} rows={2} maxLength={LIMIT.text} value={r.capabilitySpecification} disabled={!editable} onChange={(e) => setRow(i, { capabilitySpecification: e.target.value })} />
                </Cell>
                <Cell label="Special requirements, if any">
                  <textarea className={textareaCls} rows={2} maxLength={LIMIT.text} value={r.specialRequirements} disabled={!editable} onChange={(e) => setRow(i, { specialRequirements: e.target.value })} />
                </Cell>
              </div>
              <div className="mt-3">
                <p className="mb-1 text-sm font-medium text-muted-foreground">Drawing</p>
                {r.drawing ? (
                  <p className="flex flex-wrap items-center gap-2 text-sm">
                    <a className="font-medium text-primary underline-offset-2 hover:underline wrap-anywhere" href={`/api/files/${r.drawing.id}`} target="_blank" rel="noreferrer">
                      {r.drawing.name}
                    </a>
                    {editable ? (
                      <Button type="button" variant="ghost" size="sm" onClick={() => setRow(i, { drawing: null })}>
                        <X className="size-4" aria-hidden /> Remove
                      </Button>
                    ) : null}
                  </p>
                ) : editable ? (
                  <FileDropzone env={uploadEnv} multiple={false} onUploaded={(list) => list[0] && setRow(i, { drawing: { id: list[0].id, name: list[0].name } })} hint={DRAWING_HINT} />
                ) : (
                  <p className="text-sm text-muted-foreground">No drawing.</p>
                )}
              </div>
              {editable && rows.length > 1 ? (
                <Button type="button" variant="ghost" size="sm" className="mt-2" onClick={() => setRows((l) => l.filter((_, j) => j !== i))}>
                  <Trash2 className="size-4" aria-hidden /> Remove this row
                </Button>
              ) : null}
            </fieldset>
          ))}
        </div>
        {editable ? (
          <Button type="button" variant="outline" size="sm" className="mt-3 print:hidden" onClick={() => (rows.length >= 50 ? toast.error("Please keep the form to 50 rows or fewer.") : setRows((l) => [...l, blankRow()]))}>
            <Plus className="size-4" aria-hidden /> Add a row
          </Button>
        ) : null}

        <div className="mt-5 max-w-md">
          <Cell label="Overall feasibility decision">
            <select className={selectCls} value={f.decision} disabled={!editable} onChange={(e) => decide(e.target.value)}>
              <option value="">Not decided yet</option>
              {[...new Set([...(f.decision ? [f.decision] : []), ...data.lists.decision])].map((v) => (
                <option key={v} value={v}>
                  {decisionLabel(v)}
                </option>
              ))}
            </select>
          </Cell>
          {answer === "VENDOR" ? (
            <fieldset className="mt-3 rounded-xl border p-3">
              <legend className="px-1 text-sm font-semibold">Which parts go to a vendor?</legend>
              <p className="mb-2 text-sm text-muted-foreground">Tick every part for the whole job. The parts you leave are done in the lab.</p>
              {rows.map((r, i) => (
                <label key={i} className="flex min-h-11 items-center gap-3 text-base">
                  <input type="checkbox" className="size-5 shrink-0" checked={r.withVendor} disabled={!editable} onChange={(e) => setRow(i, { withVendor: e.target.checked })} />
                  <span className="min-w-0 wrap-anywhere">
                    Row {i + 1}: {r.scopeOfWork.trim() || <span className="text-muted-foreground">no scope of work yet</span>}
                  </span>
                </label>
              ))}
            </fieldset>
          ) : null}
          {answer === "NO" || answer === "VENDOR" ? (
            <div className="mt-3 flex flex-col gap-3">
              <Cell label={answer === "VENDOR" ? "Why is a vendor needed?" : "Why is it not feasible?"}>
                <select className={selectCls} value={f.reason} disabled={!editable} onChange={(e) => set("reason", e.target.value)}>
                  <option value="">Choose a reason</option>
                  {[...new Set([...(f.reason && f.reason !== OTHER_REASON ? [f.reason] : []), ...data.lists.reason])].map((v) => (
                    <option key={v} value={v}>
                      {v}
                    </option>
                  ))}
                  <option value={OTHER_REASON}>{OTHER_REASON}</option>
                </select>
              </Cell>
              {f.reason === OTHER_REASON ? (
                <Cell label="Write the reason">
                  <textarea className={textareaCls} value={f.reasonNote} maxLength={500} rows={2} disabled={!editable} onChange={(e) => set("reasonNote", e.target.value)} />
                </Cell>
              ) : null}
            </div>
          ) : null}
        </div>
        <SignBlock signs={data.signs} preparedBy={data.preparedByName} />
        <ControlFooter control={data.control} org={data.org} showOffice />
        <p className="mt-2 text-xs text-muted-foreground print:hidden">Date of form: {formatDate(data.formDate)}</p>
      </article>
      <ChangesBlock changes={data.changes} />
      {reasonDialog}
    </div>
  );
}
