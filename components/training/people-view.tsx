"use client";

import { useState } from "react";
import { PageHeader } from "@/components/common/page-header";
import { HistoryList } from "@/components/documents/ui";
import { Field } from "@/components/forms/field";
import { Section } from "@/components/maintenance/ui";
import { FormDialog, fieldCls, Tag, useAct } from "@/components/projects/ui";
import { Button } from "@/components/ui/button";
import { saveCommitteeMemberAction, saveFacultyAction } from "@/lib/actions/training";
import type { TrainingPeopleView } from "@/lib/training-data";
import { TRN_LIMIT } from "@/lib/training/rules";

type Faculty = TrainingPeopleView["faculty"][number];
type Member = TrainingPeopleView["committee"][number];

export function TrainingPeople({ data }: { data: TrainingPeopleView }) {
  const [faculty, setFaculty] = useState<Faculty | "new" | null>(null);
  const [member, setMember] = useState<Member | "new" | null>(null);
  const row = "flex flex-wrap items-center justify-between gap-2 p-3";
  return (
    <div className="flex flex-col gap-4">
      <PageHeader title="Faculty and committee" />
      <Section title="Faculty" hint={data.keepFaculty ? undefined : "The head of Skill Development registers the faculty."} actions={data.keepFaculty ? <Button type="button" onClick={() => setFaculty("new")}>Register faculty</Button> : null}>
        {data.faculty.length ? (
          <ul className="flex flex-col divide-y rounded-xl border">
            {data.faculty.map((f) => (
              <li key={f.id} className={row}>
                <div className="min-w-0">
                  <p className="font-semibold wrap-anywhere">{f.name} {f.isActive ? null : <Tag tone="cancelled">Off</Tag>}</p>
                  <p className="text-sm text-muted-foreground wrap-anywhere">{[f.qualification, f.organisation, f.topics, f.phone, f.email, f.evaluation ? `Evaluated ${f.evaluation.average} of 5 (${f.evaluation.n} ${f.evaluation.n === 1 ? "programme" : "programmes"})` : ""].filter(Boolean).join(" · ")}</p>
                </div>
                {data.keepFaculty ? <Button type="button" size="sm" variant="ghost" onClick={() => setFaculty(f)}>Change</Button> : null}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground">No faculty registered yet.</p>
        )}
      </Section>
      <Section title="Committee" actions={data.manage ? <Button type="button" onClick={() => setMember("new")}>Add a member</Button> : null}>
        {data.committee.length ? (
          <ul className="flex flex-col divide-y rounded-xl border">
            {data.committee.map((c) => (
              <li key={c.id} className={row}>
                <p className="min-w-0 wrap-anywhere"><span className="font-semibold">{c.name}</span>, {c.role} {c.isActive ? null : <Tag tone="cancelled">No longer a member</Tag>}</p>
                {data.manage ? <Button type="button" size="sm" variant="ghost" onClick={() => setMember(c)}>Change</Button> : null}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground">Nobody on the committee yet.</p>
        )}
      </Section>
      <Section title="History">
        <HistoryList rows={data.history} />
      </Section>
      {faculty ? <FacultyDialog f={faculty === "new" ? null : faculty} onClose={() => setFaculty(null)} /> : null}
      {member ? <MemberDialog c={member === "new" ? null : member} onClose={() => setMember(null)} /> : null}
    </div>
  );
}

const Active = ({ label, on, set }: { label: string; on: boolean; set: (v: boolean) => void }) => (
  <label className="flex min-h-11 items-center gap-3 text-base">
    <input type="checkbox" className="size-5" checked={on} onChange={(e) => set(e.target.checked)} /> {label}
  </label>
);

function FacultyDialog({ f, onClose }: { f: Faculty | null; onClose: () => void }) {
  const { pending, run } = useAct();
  const [v, setV] = useState({ name: f?.name ?? "", organisation: f?.organisation ?? "", qualification: f?.qualification ?? "", topics: f?.topics ?? "", phone: f?.phone ?? "", email: f?.email ?? "", isActive: f?.isActive ?? true });
  const box = (k: Exclude<keyof typeof v, "isActive">, label: string, max: number, required?: boolean) => (
    <Field label={label} required={required} optional={!required}>
      {(p) => <input {...p} value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })} maxLength={max} className={fieldCls} autoComplete="off" />}
    </Field>
  );
  return (
    <FormDialog open onOpenChange={(o) => !o && onClose()} title={f ? "Change faculty" : "Register faculty"} submitLabel={f ? "Save" : "Register"} pending={pending} onSubmit={() => run(() => saveFacultyAction(f?.id ?? null, v), "Saved", onClose)}>
      {box("name", "Name", TRN_LIMIT.name, true)}
      {box("qualification", "Qualification", TRN_LIMIT.short)}
      {box("organisation", "Organisation", TRN_LIMIT.short)}
      {box("topics", "Topics", TRN_LIMIT.text)}
      {box("phone", "Phone", TRN_LIMIT.phone)}
      {box("email", "Email", TRN_LIMIT.email)}
      {f ? <Active label="Offered for new programmes" on={v.isActive} set={(isActive) => setV({ ...v, isActive })} /> : null}
    </FormDialog>
  );
}

function MemberDialog({ c, onClose }: { c: Member | null; onClose: () => void }) {
  const { pending, run } = useAct();
  const [v, setV] = useState({ name: c?.name ?? "", role: c?.role ?? "", isActive: c?.isActive ?? true });
  return (
    <FormDialog open onOpenChange={(o) => !o && onClose()} title={c ? "Change the member" : "Add a member"} submitLabel={c ? "Save" : "Add"} pending={pending} onSubmit={() => run(() => saveCommitteeMemberAction(c?.id ?? null, v), "Saved", onClose)}>
      <Field label="Name" required>{(p) => <input {...p} value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} maxLength={TRN_LIMIT.name} className={fieldCls} autoComplete="off" />}</Field>
      <Field label="Role" required helper="For example Chairperson or Member.">{(p) => <input {...p} value={v.role} onChange={(e) => setV({ ...v, role: e.target.value })} maxLength={TRN_LIMIT.short} className={fieldCls} autoComplete="off" />}</Field>
      {c ? <Active label="Still a member" on={v.isActive} set={(isActive) => setV({ ...v, isActive })} /> : null}
    </FormDialog>
  );
}
