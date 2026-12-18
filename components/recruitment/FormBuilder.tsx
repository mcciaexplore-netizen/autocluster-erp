"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { ArrowDown, ArrowUp, Copy, GripVertical, Lock, Plus, Trash2 } from "lucide-react";
import { Modal } from "@/components/recruitment/host/Modal";
import { useToast } from "@/components/recruitment/host/Toast";
import type { RecFormField } from "@/db/schema-recruitment";
import { saveFormAction, setFormActiveAction } from "@/lib/recruitment/actions/admin";
import { FIELD_TYPES, FIELD_TYPE_LABEL, type FieldType } from "@/lib/recruitment/rec.manifest";
import { useAct } from "./use-act";

const LOCKED = ["Full name", "Email", "Phone", "Resume (PDF or Word)", "Years of experience", "Current company", "LinkedIn profile"];
const newId = () => `q${Math.random().toString(36).slice(2, 10)}`;

/**
 * Open / Closed for a form, as two buttons. On a saved form a press takes effect at once (no Save needed); on a new one it is saved with
 * the form.
 */
export function OpenClosed({ active, pending, onChange }: { active: boolean; pending: boolean; onChange: (on: boolean) => void }) {
  const btn = (on: boolean) =>
    `btn btn-sm ${active === on ? (on ? "btn-primary" : "btn-danger") : "btn-ghost"}`;
  return (
    <div className="flex flex-wrap items-center gap-3">
      <span className="label-xs">Applications</span>
      <div role="group" aria-label="Taking applications" className="flex gap-1.5">
        <button type="button" className={btn(true)} aria-pressed={active} disabled={pending || active} onClick={() => onChange(true)}>Open</button>
        <button type="button" className={btn(false)} aria-pressed={!active} disabled={pending || !active} onClick={() => onChange(false)}>Closed</button>
      </div>
      <span className="text-xs text-muted">{active ? "The link is taking applications." : "The link says applications are closed."}</span>
    </div>
  );
}

/** Copies the form's public address to the clipboard. */
export function CopyLink({ url }: { url: string }) {
  const toast = useToast();
  return (
    <button type="button" className="btn btn-ghost btn-sm" onClick={() => void navigator.clipboard.writeText(url).then(() => toast.success("Link copied."), () => toast.error("Copy failed: select the link and copy it."))}>
      <Copy size={14} /> Copy link
    </button>
  );
}

/**
 * The form builder: the form's name, the job it takes applications for (or none: applicants pick an open job), and its own questions,
 * in order (drag a question's handle, or use the arrows). The standard questions are always asked and cannot be removed. Preview shows
 * the form as applicants see it.
 */
export function FormBuilder({ id, initial, jobs, publicUrl }: {
  id: string | null; initial: { name: string; jobId: string; isActive: boolean; fields: RecFormField[] }; jobs: { id: string; title: string }[]; publicUrl: string | null;
}) {
  const router = useRouter();
  const { pending, act } = useAct();
  const [name, setName] = useState(initial.name);
  const [jobId, setJobId] = useState(initial.jobId);
  const [isActive, setActive] = useState(initial.isActive);
  const [fields, setFields] = useState<RecFormField[]>(initial.fields);
  const [drag, setDrag] = useState<number | null>(null);
  const [preview, setPreview] = useState(false);
  const patch = (i: number, p: Partial<RecFormField>) => setFields((fs) => fs.map((f, j) => (j === i ? { ...f, ...p } : f)));
  const moveTo = (from: number, to: number) => setFields((fs) => { if (to < 0 || to >= fs.length) return fs; const n = [...fs]; const [x] = n.splice(from, 1); n.splice(to, 0, x); return n; });
  const save = () => act(() => saveFormAction(id, { name, jobId, isActive, fields }), { after: (r) => { if (!id) router.push(`/recruitment/admin/forms/${r.id}`); } });
  const label = (t: string) => <span className="label-xs mb-1 block">{t}</span>;
  return (
    <div className="space-y-4">
      <section className="glass space-y-4 p-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block">{label("Form name *")}<input className="input" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Research Associate application" /></label>
          <label className="block">{label("Takes applications for")}
            <select className="input" value={jobId} onChange={(e) => setJobId(e.target.value)}>
              <option value="">Any open job (the applicant chooses)</option>{jobs.map((j) => <option key={j.id} value={j.id}>{j.title}</option>)}
            </select></label>
        </div>
        <OpenClosed active={isActive} pending={pending}
          onChange={(on) => (id ? act(() => setFormActiveAction(id, on), { after: () => setActive(on) }) : setActive(on))} />
        {publicUrl && <div className="flex flex-wrap items-center gap-2 rounded-[10px] bg-alt px-3 py-2 text-sm"><span className="min-w-0 flex-1 truncate font-mono text-xs text-ink">{publicUrl}</span><CopyLink url={publicUrl} /></div>}
      </section>

      <section className="glass space-y-3 p-5">
        <h2 className="font-bold text-ink">Questions</h2>
        <ul className="space-y-1.5" aria-label="Standard questions">
          {LOCKED.map((l) => <li key={l} className="flex items-center gap-2 rounded-[8px] bg-alt px-3 py-2 text-sm text-muted"><Lock size={13} aria-hidden /> {l}<span className="ml-auto text-xs">always asked</span></li>)}
        </ul>
        <ol className="space-y-2">
          {fields.map((f, i) => (
            <li key={f.id} draggable onDragStart={() => setDrag(i)} onDragOver={(e) => e.preventDefault()} onDrop={() => { if (drag !== null) moveTo(drag, i); setDrag(null); }}
              className={`space-y-3 rounded-[10px] border border-line p-3 ${drag === i ? "opacity-50" : ""}`}>
              <div className="flex flex-wrap items-center gap-2">
                <GripVertical size={16} className="cursor-grab text-subtle" aria-hidden />
                <select className="input w-auto" aria-label="Question type" value={f.type} onChange={(e) => patch(i, { type: e.target.value as FieldType, options: e.target.value === "dropdown" ? (f.options?.length ? f.options : ["Option 1"]) : undefined })}>
                  {FIELD_TYPES.map((t) => <option key={t} value={t}>{FIELD_TYPE_LABEL[t]}</option>)}
                </select>
                <label className="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={f.required} onChange={(e) => patch(i, { required: e.target.checked })} /> Required</label>
                <span className="ml-auto flex gap-1">
                  <button type="button" className="btn btn-ghost btn-sm px-2" aria-label="Move up" disabled={i === 0} onClick={() => moveTo(i, i - 1)}><ArrowUp size={14} /></button>
                  <button type="button" className="btn btn-ghost btn-sm px-2" aria-label="Move down" disabled={i === fields.length - 1} onClick={() => moveTo(i, i + 1)}><ArrowDown size={14} /></button>
                  <button type="button" className="btn btn-ghost btn-sm px-2 text-brand-red" aria-label="Remove question" onClick={() => setFields((fs) => fs.filter((_, j) => j !== i))}><Trash2 size={14} /></button>
                </span>
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                <input className="input" aria-label="Question" placeholder="Question (label)" maxLength={200} value={f.label} onChange={(e) => patch(i, { label: e.target.value })} />
                {f.type !== "checkbox" && f.type !== "file" && <input className="input" aria-label="Placeholder" placeholder="Placeholder (optional)" maxLength={200} value={f.placeholder ?? ""} onChange={(e) => patch(i, { placeholder: e.target.value })} />}
              </div>
              {f.type === "dropdown" && (
                <label className="block">{label("Options, one per line")}
                  <textarea className="input min-h-20" value={(f.options ?? []).join("\n")} onChange={(e) => patch(i, { options: e.target.value.split("\n").map((o) => o.trim()).filter(Boolean) })} /></label>
              )}
            </li>
          ))}
        </ol>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setFields((fs) => [...fs, { id: newId(), type: "text", label: "", required: false }])}><Plus size={14} /> Add question</button>
      </section>

      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" className="btn btn-ghost" onClick={() => setPreview(true)}>Preview</button>
        <button type="button" className="btn btn-primary" disabled={pending || !name.trim()} onClick={save}>Save</button>
      </div>

      {preview && (
        <Modal title={name || "Application form"} onClose={() => setPreview(false)}>
          <div className="space-y-3 text-sm">
            {LOCKED.map((l) => <div key={l}><span className="label-xs mb-1 block">{l}</span><div className="input bg-alt text-subtle">…</div></div>)}
            {fields.map((f) => (
              <div key={f.id}>
                <span className="label-xs mb-1 block">{f.label || "(no question)"}{f.required && <span className="text-brand-red"> *</span>}</span>
                {f.type === "dropdown" ? <select className="input" disabled><option>{f.options?.[0] ?? "Choose…"}</option></select>
                  : f.type === "long_text" ? <textarea className="input min-h-16" disabled placeholder={f.placeholder} />
                  : f.type === "checkbox" ? <label className="flex items-center gap-2"><input type="checkbox" disabled /> {f.label}</label>
                  : <input className="input" disabled placeholder={f.type === "file" ? "Choose a file" : f.placeholder} />}
              </div>
            ))}
            <button type="button" className="btn btn-primary w-full" disabled>Submit application</button>
          </div>
        </Modal>
      )}
    </div>
  );
}
