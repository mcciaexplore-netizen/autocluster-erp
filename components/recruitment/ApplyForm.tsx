"use client";

import { useState, useTransition } from "react";
import { upload as uploadToBlob } from "@vercel/blob/client";
import { CheckCircle2, Upload } from "lucide-react";
import type { RecFormField } from "@/db/schema-recruitment";
import type { ActionResult } from "@/lib/recruitment/dal";

/**
 * The application form: the standard questions (name, email, phone, resume, experience, current company, LinkedIn), then the form's own
 * questions. The resume (and any file question) goes straight to the ERP's private file storage (Vercel Blob) with a short-lived ticket from
 * /api/recruitment/upload, which only works for this form's token, before the form is sent. Used by the public link (/apply/<token>), the
 * only way candidates apply. (The App Hub PUT the file to a signed Supabase upload link.)
 */

type Upload = (fileName: string, size: number) => Promise<ActionResult<{ uploadId: string; key: string; contentType: string }>>;
type ExtraUpload = (uploadId: string, fieldId: string, fileName: string, size: number) => Promise<ActionResult<{ contentType: string; key: string }>>;
type Submit = (input: unknown) => Promise<ActionResult<{ id: string }>>;

const RESUME_ACCEPT = ".pdf,.doc,.docx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document";

async function put(key: string, file: File, contentType: string, ticket: { token: string; uploadId: string }) {
  try {
    await uploadToBlob(key, file, { access: "private", handleUploadUrl: "/api/recruitment/upload", contentType, clientPayload: JSON.stringify(ticket) });
  } catch {
    throw new Error("The file could not be uploaded. Please try again.");
  }
}

export function ApplyForm({ token, org, fields, jobs, upload, extraUpload, submit }: {
  /** The form's own token: the upload tickets are only given for it. */
  token: string;
  /** The organisation's name (Settings > Organisation profile). */
  org: string;
  fields: RecFormField[];
  /** For a form linked to no job: the open jobs to choose from. */
  jobs?: { id: string; title: string; department: string }[];
  upload: Upload;
  extraUpload?: ExtraUpload;
  submit: Submit;
}) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [resume, setResume] = useState<File | null>(null);
  const [files, setFiles] = useState<Record<string, File | null>>({});
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [step, setStep] = useState("");

  if (done) {
    return (
      <div className="glass flex flex-col items-center gap-3 p-8 text-center" role="status" data-applied>
        <CheckCircle2 size={40} className="text-brand-green" aria-hidden />
        <h2 className="text-xl font-bold text-ink">Thank you for applying to {org}!</h2>
        <p className="max-w-md text-sm text-muted">We will review your application and contact you within 5-7 business days.</p>
      </div>
    );
  }

  const onSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError(null);
    const fd = new FormData(e.currentTarget);
    if (!resume) return setError("Attach your resume (PDF or Word).");
    start(async () => {
      try {
        setStep("Uploading your resume…");
        const up = await upload(resume.name, resume.size);
        if (!up.ok) throw new Error(up.error);
        await put(up.data.key, resume, up.data.contentType, { token, uploadId: up.data.uploadId });
        const all = { ...answers };
        for (const f of fields.filter((x) => x.type === "file")) {
          const file = files[f.id];
          if (!file) continue;
          if (!extraUpload) throw new Error("Files can't be attached here.");
          setStep(`Uploading ${file.name}…`);
          const x = await extraUpload(up.data.uploadId, f.id, file.name, file.size);
          if (!x.ok) throw new Error(x.error);
          await put(x.data.key, file, x.data.contentType, { token, uploadId: up.data.uploadId });
          all[f.id] = `${x.data.key}|${file.name}`;
        }
        setStep("Sending your application…");
        const r = await submit({
          name: fd.get("name"), email: fd.get("email"), phone: fd.get("phone"), experienceYears: fd.get("experienceYears"), currentCompany: fd.get("currentCompany"),
          linkedinUrl: fd.get("linkedinUrl"), uploadId: up.data.uploadId, resumeName: resume.name, answers: all, jobId: fd.get("jobId") ?? null,
        });
        if (!r.ok) throw new Error(r.error);
        setDone(true);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Something went wrong. Please try again.");
      } finally {
        setStep("");
      }
    });
  };

  const label = (text: string, required = false) => <span className="label-xs mb-1.5 block">{text}{required && <span className="text-brand-red"> *</span>}</span>;
  const set = (id: string, v: string) => setAnswers((a) => ({ ...a, [id]: v }));

  return (
    <form className="glass space-y-4 p-5 sm:p-6" onSubmit={onSubmit} noValidate={false}>
      {jobs && (
        <label className="block">{label("Position", true)}
          <select className="input" name="jobId" required defaultValue="">
            <option value="" disabled>Choose the job you are applying for</option>
            {jobs.map((j) => <option key={j.id} value={j.id}>{j.title} · {j.department}</option>)}
          </select>
        </label>
      )}
      <label className="block">{label("Full name", true)}<input className="input" name="name" required maxLength={120} autoComplete="name" /></label>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block">{label("Email", true)}<input className="input" name="email" type="email" required maxLength={200} autoComplete="email" /></label>
        <label className="block">{label("Phone", true)}<input className="input" name="phone" type="tel" required maxLength={20} autoComplete="tel" placeholder="+91 98765 43210" /></label>
      </div>
      <div className="block">
        {label("Resume (PDF or Word, up to 10 MB)", true)}
        <label className="flex cursor-pointer items-center gap-3 rounded-[10px] border-2 border-dashed border-line px-4 py-4 hover:border-line-hover">
          <Upload size={20} className="text-primary" aria-hidden />
          <span className="min-w-0 flex-1 truncate text-sm text-ink">{resume ? resume.name : "Choose your resume"}</span>
          <input className="sr-only" type="file" accept={RESUME_ACCEPT} onChange={(e) => setResume(e.target.files?.[0] ?? null)} aria-label="Resume" />
        </label>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block">{label("Years of experience")}<input className="input" name="experienceYears" type="number" min={0} max={60} inputMode="numeric" /></label>
        <label className="block">{label("Current company")}<input className="input" name="currentCompany" maxLength={160} /></label>
      </div>
      <label className="block">{label("LinkedIn profile")}<input className="input" name="linkedinUrl" type="url" maxLength={300} placeholder="https://www.linkedin.com/in/…" /></label>

      {fields.map((f) => (
        <div key={f.id} className="block">
          {f.type !== "checkbox" && label(f.label, f.required)}
          {f.type === "long_text" ? (
            <textarea className="input min-h-28" required={f.required} placeholder={f.placeholder} maxLength={5000} value={answers[f.id] ?? ""} onChange={(e) => set(f.id, e.target.value)} />
          ) : f.type === "dropdown" ? (
            <select className="input" required={f.required} value={answers[f.id] ?? ""} onChange={(e) => set(f.id, e.target.value)}>
              <option value="">{f.placeholder || "Choose…"}</option>
              {(f.options ?? []).map((o) => <option key={o} value={o}>{o}</option>)}
            </select>
          ) : f.type === "checkbox" ? (
            <label className="flex items-start gap-2 text-sm text-ink">
              <input type="checkbox" className="mt-1" required={f.required} checked={answers[f.id] === "yes"} onChange={(e) => set(f.id, e.target.checked ? "yes" : "")} />
              <span>{f.label}{f.required && <span className="text-brand-red"> *</span>}</span>
            </label>
          ) : f.type === "file" ? (
            <input className="input" type="file" accept=".pdf,.doc,.docx,.png,.jpg,.jpeg" required={f.required} onChange={(e) => setFiles((x) => ({ ...x, [f.id]: e.target.files?.[0] ?? null }))} />
          ) : (
            <input className="input" required={f.required} placeholder={f.placeholder} maxLength={500}
              type={f.type === "number" ? "number" : f.type === "email" ? "email" : f.type === "phone" ? "tel" : f.type === "date" ? "date" : "text"}
              value={answers[f.id] ?? ""} onChange={(e) => set(f.id, e.target.value)} />
          )}
        </div>
      ))}

      {error && <p className="alert alert-red" role="alert">{error}</p>}
      <button className="btn btn-primary w-full" disabled={pending}>{pending ? step || "Sending…" : "Submit application"}</button>
      <p className="text-center text-xs text-subtle">Your details are used only to consider you for this position at {org}.</p>
    </form>
  );
}
