"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { saveJobAction } from "@/lib/recruitment/actions/admin";
import { JOB_TYPE_LABEL, REC_JOB_TYPES, type RecJobStatus, type RecJobType } from "@/lib/recruitment/rec.manifest";
import { useAct } from "./use-act";

export type JobFormValues = {
  title: string; departmentId: string; jobType: RecJobType; vacancies: number; interviewRounds: number; roundNames: string[];
  description: string; requirements: string; status: RecJobStatus; formId: string;
};

/**
 * Create or edit a job. "Save as draft" keeps it off the jobs board; "Publish" opens it. Round names come from the saved templates or are
 * typed. Description and requirements are plain text (line breaks kept); a form can be linked so it takes applications for this job.
 */
export function JobForm({ id, initial, departments, forms, templates }: {
  id: string | null; initial: JobFormValues; departments: { id: string; name: string }[]; forms: { id: string; name: string; jobTitle: string | null }[]; templates: string[];
}) {
  const router = useRouter();
  const { pending, act } = useAct();
  const [v, setV] = useState(initial);
  const set = <K extends keyof JobFormValues>(k: K, x: JobFormValues[K]) => setV((s) => ({ ...s, [k]: x }));
  const save = (status: RecJobStatus) =>
    act(() => saveJobAction(id, { ...v, status }), { done: status === "open" ? "Job published." : id ? "Job saved." : "Draft saved.", after: () => router.push("/recruitment/admin/jobs") });
  const label = (t: string) => <span className="label-xs mb-1.5 block">{t}</span>;
  return (
    <form className="glass space-y-4 p-5" onSubmit={(e) => { e.preventDefault(); save(v.status === "draft" ? "open" : v.status); }}>
      <label className="block">{label("Job title *")}<input className="input" required maxLength={160} value={v.title} onChange={(e) => set("title", e.target.value)} /></label>
      <div className="grid gap-4 sm:grid-cols-3">
        <label className="block">{label("Department *")}
          <select className="input" required value={v.departmentId} onChange={(e) => set("departmentId", e.target.value)}>
            <option value="">Choose…</option>{departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select></label>
        <label className="block">{label("Job type")}
          <select className="input" value={v.jobType} onChange={(e) => set("jobType", e.target.value as RecJobType)}>{REC_JOB_TYPES.map((t) => <option key={t} value={t}>{JOB_TYPE_LABEL[t]}</option>)}</select></label>
        <label className="block">{label("Vacancies")}<input className="input" type="number" min={1} max={500} value={v.vacancies} onChange={(e) => set("vacancies", Number(e.target.value))} /></label>
      </div>
      <fieldset className="space-y-2">
        <legend className="label-xs mb-1.5 block">Interview rounds</legend>
        <select className="input w-auto" value={v.interviewRounds} onChange={(e) => set("interviewRounds", Number(e.target.value))} aria-label="Number of interview rounds">
          {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n} {n === 1 ? "round" : "rounds"}</option>)}
        </select>
        <div className="grid gap-2 sm:grid-cols-2">
          {Array.from({ length: v.interviewRounds }, (_, i) => (
            <label key={i} className="flex items-center gap-2 text-sm"><span className="w-16 shrink-0 text-muted">Round {i + 1}</span>
              <input className="input" list="rec-round-names" maxLength={60} placeholder={templates[i] ?? `Round ${i + 1}`} value={v.roundNames[i] ?? ""}
                onChange={(e) => { const r = [...v.roundNames]; r[i] = e.target.value; set("roundNames", r); }} /></label>
          ))}
        </div>
        <datalist id="rec-round-names">{templates.map((t) => <option key={t} value={t} />)}</datalist>
      </fieldset>
      <label className="block">{label("Job description")}<textarea className="input min-h-40" maxLength={20000} value={v.description} onChange={(e) => set("description", e.target.value)} placeholder="What the role does, who it works with, where." /></label>
      <label className="block">{label("Requirements")}<textarea className="input min-h-32" maxLength={20000} value={v.requirements} onChange={(e) => set("requirements", e.target.value)} placeholder="Qualifications, experience, skills. One per line reads well." /></label>
      <label className="block">{label("Application form")}
        <select className="input" value={v.formId} onChange={(e) => set("formId", e.target.value)}>
          <option value="">None: staff apply with the standard questions; make a form under Forms for a public link</option>
          {forms.map((f) => <option key={f.id} value={f.id}>{f.name}{f.jobTitle ? ` (now on ${f.jobTitle})` : ""}</option>)}
        </select></label>
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" className="btn btn-ghost" onClick={() => router.back()}>Cancel</button>
        <button type="button" className="btn btn-ghost" disabled={pending} onClick={() => save("draft")}>Save as draft</button>
        <button className="btn btn-primary" disabled={pending}>{v.status === "draft" ? "Publish" : "Save"}</button>
      </div>
    </form>
  );
}
