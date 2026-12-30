"use client";

import { Plus } from "lucide-react";
import { useState } from "react";
import { PageHeader } from "@/components/common/page-header";
import { useAskReason } from "@/components/common/reason-dialog";
import { Field } from "@/components/forms/field";
import { Section } from "@/components/maintenance/ui";
import { FormDialog, fieldCls, stamp, Tag, useAct } from "@/components/projects/ui";
import { textareaCls } from "@/components/quotations/ui";
import { Button } from "@/components/ui/button";
import { addFindingAction, closeFindingAction, finishAuditAction, saveAuditAction, saveCorrectiveActionAction } from "@/lib/actions/documents";
import type { AuditsView } from "@/lib/documents-data";
import { DOC_LIMIT } from "@/lib/documents/rules";
import { formatDate } from "@/lib/format";
import { HistoryList } from "./ui";

type Audit = AuditsView["audits"][number];
type Finding = AuditsView["findings"][number];

export function Audits({ data }: { data: AuditsView }) {
  const { pending, run } = useAct();
  const [reasonDialog, askReason] = useAskReason();
  const [audit, setAudit] = useState<Audit | "new" | null>(null);
  const [done, setDone] = useState<Audit | null>(null);
  const [finding, setFinding] = useState<{ auditId: string; deptCode: string } | null>(null);
  const [acting, setActing] = useState<Finding | null>(null);
  const [show, setShow] = useState<"OPEN" | "ALL">("OPEN");
  const [text, setText] = useState("");
  const [day, setDay] = useState(data.today);
  const rows = data.findings.filter((f) => show === "ALL" || f.status === "OPEN");
  async function cancel(a: Audit) {
    const summary = await askReason({ title: `Cancel the audit “${a.title}”?`, confirmLabel: "Cancel the audit" });
    if (summary) run(() => finishAuditAction(a.id, { status: "CANCELLED", doneOn: "", summary }), "Audit cancelled");
  }
  async function close(f: Finding, open: boolean) {
    const note = await askReason(open ? { title: `Open ${f.no} again?`, confirmLabel: "Open again" } : { title: `Close ${f.no}?`, description: "Write how you know the action worked. Your name and the time are kept.", question: "What did you check?", confirmLabel: "Close" });
    if (note) run(() => closeFindingAction(f.id, open, note), open ? "Open again" : "Closed");
  }
  return (
    <div className="flex flex-col gap-4">
      {reasonDialog}
      <PageHeader
        className="mb-0 md:mb-0"
        title="Audits and non-conformities"
        description={data.manage ? "The audit plan, what was found, what was done about it, and who closed it." : "The audits of your department and the findings you have to act on."}
        actions={
          data.manage ? (
            <>
              <Button type="button" onClick={() => setAudit("new")}>
                <Plus aria-hidden /> Plan an audit
              </Button>
              <Button type="button" variant="outline" onClick={() => setFinding({ auditId: "", deptCode: "" })}>
                Record a finding
              </Button>
            </>
          ) : null
        }
      />
      <Section title="Audit plan">
        {data.audits.length ? (
          <ul className="divide-y rounded-xl border">
            {data.audits.map((a) => (
              <li key={a.id} className="flex flex-col gap-1.5 p-3">
                <span className="flex flex-wrap items-center gap-2">
                  <strong className="wrap-anywhere">{a.title}</strong>
                  <Tag tone={a.status === "DONE" ? "ok" : a.status === "CANCELLED" ? "cancelled" : a.late ? "late" : "soon"}>{a.status === "DONE" ? "Done" : a.status === "CANCELLED" ? "Cancelled" : a.late ? "Planned, late" : "Planned"}</Tag>
                </span>
                <span className="text-sm text-muted-foreground wrap-anywhere">
                  {a.dept} · Planned {formatDate(a.plannedOn)}
                  {a.doneOn ? ` · Done ${formatDate(a.doneOn)}` : ""}
                  {a.auditor ? ` · Auditor: ${a.auditor}` : ""} · {a.findings} {a.findings === 1 ? "finding" : "findings"}
                </span>
                {a.scope ? <span className="text-sm whitespace-pre-line wrap-anywhere">{a.scope}</span> : null}
                {a.summary ? <span className="text-sm whitespace-pre-line wrap-anywhere">{a.summary}</span> : null}
                {data.manage && a.status !== "CANCELLED" ? (
                  <span className="flex flex-wrap gap-2">
                    <Button type="button" size="sm" variant="outline" onClick={() => setFinding({ auditId: a.id, deptCode: a.deptCode ?? "" })}>
                      Add a finding
                    </Button>
                    {a.status === "PLANNED" ? (
                      <>
                        <Button type="button" size="sm" variant="outline" onClick={() => { setText(""); setDay(data.today); setDone(a); }}>
                          Mark as done
                        </Button>
                        <Button type="button" size="sm" variant="ghost" onClick={() => setAudit(a)}>
                          Change
                        </Button>
                        <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => void cancel(a)}>
                          Cancel the audit
                        </Button>
                      </>
                    ) : null}
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground">No audits.</p>
        )}
      </Section>
      <Section
        title="Findings"
        actions={
          <select aria-label="Which findings" value={show} onChange={(e) => setShow(e.target.value as "OPEN" | "ALL")} className={fieldCls}>
            <option value="OPEN">Open</option>
            <option value="ALL">Open and closed</option>
          </select>
        }
      >
        {rows.length ? (
          <ul className="divide-y rounded-xl border">
            {rows.map((f) => (
              <li key={f.id} className="flex flex-col gap-1.5 p-3">
                <span className="flex flex-wrap items-center gap-2">
                  <strong>{f.no}</strong>
                  <Tag tone={f.kind === "NC" ? "late" : "info"}>{f.kind === "NC" ? "Non-conformity" : "Observation"}</Tag>
                  <Tag tone={f.status === "CLOSED" ? "ok" : f.late ? "late" : "soon"}>{f.status === "CLOSED" ? "Closed" : f.late ? "Open, late" : "Open"}</Tag>
                </span>
                <span className="whitespace-pre-line wrap-anywhere">{f.description}</span>
                <span className="text-sm text-muted-foreground wrap-anywhere">
                  {f.dept} · Found {formatDate(f.foundOn)}
                  {f.audit ? ` · ${f.audit}` : ""}
                  {f.responsible ? ` · Responsible: ${f.responsible}` : ""}
                  {f.dueOn ? ` · Due ${formatDate(f.dueOn)}` : ""}
                </span>
                <span className="text-sm whitespace-pre-line wrap-anywhere">
                  <strong>Corrective action:</strong> {f.correctiveAction || "Not written yet."}
                  {f.actionBy && f.actionAt ? <span className="text-muted-foreground"> ({f.actionBy}, {stamp(f.actionAt)})</span> : null}
                </span>
                {f.closedBy && f.closedAt ? (
                  <span className="text-sm wrap-anywhere">
                    <strong>Closed by {f.closedBy}</strong>, {stamp(f.closedAt)}: {f.closingNote}
                  </span>
                ) : null}
                <span className="flex flex-wrap gap-2">
                  {f.status === "OPEN" ? (
                    <Button type="button" size="sm" variant="outline" onClick={() => { setText(f.correctiveAction); setActing(f); }}>
                      {f.correctiveAction ? "Change the corrective action" : "Write the corrective action"}
                    </Button>
                  ) : null}
                  {data.manage ? (
                    <Button type="button" size="sm" variant={f.status === "OPEN" ? "default" : "ghost"} disabled={pending} onClick={() => void close(f, f.status === "CLOSED")}>
                      {f.status === "OPEN" ? "Close" : "Open again"}
                    </Button>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground">{show === "OPEN" ? "No open findings." : "No findings."}</p>
        )}
      </Section>
      {data.manage ? (
        <Section title="History">
          <HistoryList rows={data.history} />
        </Section>
      ) : null}
      {audit ? <AuditDialog audit={audit === "new" ? null : audit} data={data} onClose={() => setAudit(null)} /> : null}
      {finding ? <FindingDialog start={finding} data={data} onClose={() => setFinding(null)} /> : null}
      <FormDialog open={!!done} onOpenChange={(o) => !o && setDone(null)} title="Mark the audit as done" submitLabel="Mark as done" pending={pending} onSubmit={() => done && run(() => finishAuditAction(done.id, { status: "DONE", doneOn: day, summary: text }), "Audit done", () => setDone(null))}>
        <Field label="Done on" required>
          {(p) => <input {...p} type="date" value={day} onChange={(e) => setDay(e.target.value)} className={fieldCls} />}
        </Field>
        <Field label="Summary" optional>
          {(p) => <textarea {...p} value={text} onChange={(e) => setText(e.target.value)} rows={4} maxLength={DOC_LIMIT.long} className={textareaCls} />}
        </Field>
      </FormDialog>
      <FormDialog open={!!acting} onOpenChange={(o) => !o && setActing(null)} title={`Corrective action for ${acting?.no ?? ""}`} pending={pending} onSubmit={() => acting && run(() => saveCorrectiveActionAction(acting.id, text), "Saved", () => setActing(null))}>
        <Field label="What was done about it, and about its cause" required>
          {(p) => <textarea {...p} value={text} onChange={(e) => setText(e.target.value)} rows={5} maxLength={DOC_LIMIT.long} className={textareaCls} />}
        </Field>
      </FormDialog>
    </div>
  );
}

const DeptSelect = ({ depts, value, onChange, p }: { depts: AuditsView["depts"]; value: string; onChange: (v: string) => void; p: object }) => (
  <select {...p} value={value} onChange={(e) => onChange(e.target.value)} className={fieldCls}>
    <option value="">Whole institute</option>
    {depts.map((d) => (
      <option key={d.code} value={d.code}>
        {d.name}
      </option>
    ))}
  </select>
);

function AuditDialog({ audit, data, onClose }: { audit: Audit | null; data: AuditsView; onClose: () => void }) {
  const { pending, run } = useAct();
  const [v, setV] = useState({ title: audit?.title ?? "", deptCode: audit?.deptCode ?? "", plannedOn: audit?.plannedOn ?? "", auditor: audit?.auditor ?? "", scope: audit?.scope ?? "" });
  const set = (x: Partial<typeof v>) => setV({ ...v, ...x });
  return (
    <FormDialog open onOpenChange={(o) => !o && onClose()} title={audit ? "Change the plan" : "Plan an audit"} pending={pending} onSubmit={() => run(() => saveAuditAction(audit?.id ?? null, { ...v, deptCode: v.deptCode || null }), "Audit saved", onClose)}>
      <Field label="What is audited" required>
        {(p) => <input {...p} value={v.title} onChange={(e) => set({ title: e.target.value })} maxLength={DOC_LIMIT.title} className={fieldCls} autoComplete="off" />}
      </Field>
      <Field label="Department">{(p) => <DeptSelect p={p} depts={data.depts} value={v.deptCode} onChange={(deptCode) => set({ deptCode })} />}</Field>
      <Field label="Planned on" required>
        {(p) => <input {...p} type="date" value={v.plannedOn} onChange={(e) => set({ plannedOn: e.target.value })} className={fieldCls} />}
      </Field>
      <Field label="Auditor" optional>
        {(p) => <input {...p} value={v.auditor} onChange={(e) => set({ auditor: e.target.value })} maxLength={DOC_LIMIT.name} className={fieldCls} autoComplete="off" />}
      </Field>
      <Field label="Scope" optional>
        {(p) => <textarea {...p} value={v.scope} onChange={(e) => set({ scope: e.target.value })} rows={3} maxLength={DOC_LIMIT.long} className={textareaCls} />}
      </Field>
    </FormDialog>
  );
}

function FindingDialog({ start, data, onClose }: { start: { auditId: string; deptCode: string }; data: AuditsView; onClose: () => void }) {
  const { pending, run } = useAct();
  const [v, setV] = useState({ ...start, kind: "NC", foundOn: data.today, description: "", responsibleId: "", dueOn: "" });
  const set = (x: Partial<typeof v>) => setV({ ...v, ...x });
  return (
    <FormDialog open onOpenChange={(o) => !o && onClose()} title="Record a finding" pending={pending} onSubmit={() => run(() => addFindingAction({ ...v, auditId: v.auditId || null, deptCode: v.deptCode || null, responsibleId: v.responsibleId || null }), "Finding recorded", onClose)}>
      <Field label="Kind" required>
        {(p) => (
          <select {...p} value={v.kind} onChange={(e) => set({ kind: e.target.value })} className={fieldCls}>
            <option value="NC">Non-conformity</option>
            <option value="OBSERVATION">Observation</option>
          </select>
        )}
      </Field>
      <Field label="Audit">
        {(p) => (
          <select {...p} value={v.auditId} onChange={(e) => set({ auditId: e.target.value })} className={fieldCls}>
            <option value="">Not from an audit</option>
            {data.audits.filter((a) => a.status !== "CANCELLED").map((a) => (
              <option key={a.id} value={a.id}>
                {a.title}
              </option>
            ))}
          </select>
        )}
      </Field>
      <Field label="Department">{(p) => <DeptSelect p={p} depts={data.depts} value={v.deptCode} onChange={(deptCode) => set({ deptCode })} />}</Field>
      <Field label="Found on" required>
        {(p) => <input {...p} type="date" value={v.foundOn} onChange={(e) => set({ foundOn: e.target.value })} className={fieldCls} />}
      </Field>
      <Field label="What was found" required>
        {(p) => <textarea {...p} value={v.description} onChange={(e) => set({ description: e.target.value })} rows={4} maxLength={DOC_LIMIT.long} className={textareaCls} />}
      </Field>
      <Field label="Responsible" optional helper="This person and the HOD get a notice.">
        {(p) => (
          <select {...p} value={v.responsibleId} onChange={(e) => set({ responsibleId: e.target.value })} className={fieldCls}>
            <option value="">Nobody yet</option>
            {data.people.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </select>
        )}
      </Field>
      <Field label="Due" optional>
        {(p) => <input {...p} type="date" value={v.dueOn} onChange={(e) => set({ dueOn: e.target.value })} className={fieldCls} />}
      </Field>
    </FormDialog>
  );
}
