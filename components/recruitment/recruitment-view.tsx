"use client";

import { Archive, Briefcase, FileText, Inbox, Loader2, Mail, Pencil, Phone, Plus, RotateCcw, UserPlus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { EmptyState } from "@/components/common/empty-state";
import { Field } from "@/components/forms/field";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useUnsavedChangesWarning } from "@/hooks/use-unsaved-changes";
import { addApplicantAction, saveOpeningAction, setApplicationStageAction, setOpeningStatusAction } from "@/lib/actions/recruitment";
import { APPLICATION_STATUS, APPLICATION_STATUSES, type ApplicationStatus } from "@/lib/careers/applications";
import { formatDate } from "@/lib/format";
import type { Recruitment, RecruitmentApplication, RecruitmentOpening } from "@/lib/recruitment-data";
import { cn } from "@/lib/utils";
import { typedNumber } from "@/lib/quotes/strict-number";

const TYPES = ["Full-time", "Part-time", "Contract", "Remote"] as const;
const NONE = "__none";
const ALL = "all";
const NOT_MATCHED = "unmatched";

const STATE = {
  PUBLISHED: { label: "On the website", cls: "bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950 dark:text-emerald-100 dark:border-emerald-800" },
  DRAFT: { label: "Open, not on the website", cls: "bg-secondary text-muted-foreground" },
  RETIRED: { label: "Closed", cls: "bg-secondary text-muted-foreground" },
} as const;

/** HR > Recruitment (Issue #92): the one list of job openings (the website's Careers page shows those with "Show on website" on), and the applicant pipeline. */
export function RecruitmentView({ data }: { data: Recruitment }) {
  const [editing, setEditing] = useState<RecruitmentOpening | "new" | null>(null);
  const [adding, setAdding] = useState(false);
  const [filter, setFilter] = useState<string>(ALL);
  const shown = data.openings.filter((o) => o.status === "PUBLISHED").length;
  const open = data.openings.filter((o) => o.status !== "RETIRED");
  const applied = data.applications.filter((a) => a.stage === "NEW").length;
  const unmatched = data.applications.filter((a) => !a.openingId).length;
  const inView = data.applications.filter((a) => (filter === ALL ? true : filter === NOT_MATCHED ? !a.openingId : a.openingId === filter));
  return (
    <div className="flex flex-col gap-8">
      <section className="flex flex-col gap-4" aria-labelledby="openings-h">
        <div className="flex flex-wrap items-center gap-3">
          <h2 id="openings-h" className="text-xl font-semibold">
            Openings
          </h2>
          <p className="text-sm text-muted-foreground">
            {shown === 1 ? "1 opening is" : `${shown} openings are`} on the website&apos;s Careers page.
          </p>
          <Button className="ms-auto" onClick={() => setEditing("new")}>
            <Plus aria-hidden /> Add opening
          </Button>
        </div>
        {data.openings.length ? (
          <ul className="grid gap-3 lg:grid-cols-2">
            {data.openings.map((o) => (
              <OpeningCard key={o.id} o={o} onEdit={() => setEditing(o)} onApplicants={() => setFilter(o.id)} />
            ))}
          </ul>
        ) : (
          <EmptyState icon={Briefcase} title="No job openings yet" description="Add one, and switch on Show on website when it should be on the website's Careers page." />
        )}
      </section>

      <section className="flex flex-col gap-4" aria-labelledby="pipeline-h">
        <div className="flex flex-wrap items-center gap-3">
          <h2 id="pipeline-h" className="text-xl font-semibold">
            Applicant pipeline
          </h2>
          <p className="text-sm text-muted-foreground">
            {data.applications.length === 1 ? "1 applicant" : `${data.applications.length} applicants`}, {applied} under Applied. Website applications arrive under Applied, with their CV.
          </p>
          <div className="ms-auto flex flex-wrap gap-2">
            <Select value={filter} onValueChange={setFilter}>
              <SelectTrigger className="w-64" aria-label="Opening">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>Every opening</SelectItem>
                {data.openings.map((o) => (
                  <SelectItem key={o.id} value={o.id}>
                    {o.title} ({o.applicants.total})
                  </SelectItem>
                ))}
                {unmatched ? <SelectItem value={NOT_MATCHED}>Not matched to an opening ({unmatched})</SelectItem> : null}
              </SelectContent>
            </Select>
            <Button variant="outline" onClick={() => setAdding(true)} disabled={!open.length}>
              <UserPlus aria-hidden /> Add an applicant
            </Button>
          </div>
        </div>
        {data.applications.length ? (
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-5">
            {APPLICATION_STATUSES.map((stage) => {
              const here = inView.filter((a) => a.stage === stage);
              return (
                <section key={stage} className="flex min-w-0 flex-col gap-3 rounded-2xl bg-muted/50 p-3" aria-label={APPLICATION_STATUS[stage].label}>
                  <h3 className="flex items-center gap-2 text-sm font-semibold">
                    <span className={cn("rounded-full border px-2 py-0.5", APPLICATION_STATUS[stage].cls)}>{APPLICATION_STATUS[stage].label}</span>
                    <span className="text-muted-foreground">{here.length}</span>
                  </h3>
                  {here.map((a) => (
                    <ApplicantCard key={a.id} a={a} />
                  ))}
                </section>
              );
            })}
          </div>
        ) : (
          <EmptyState icon={Inbox} title="No applicants yet" description="Applications sent with the website's Careers form show here under Applied, with their CVs." />
        )}
      </section>

      {editing ? <OpeningSheet key={editing === "new" ? "new" : editing.id} opening={editing === "new" ? null : editing} departments={data.departments} onClose={() => setEditing(null)} /> : null}
      {adding ? <ApplicantSheet openings={open} preset={open.some((o) => o.id === filter) ? filter : ""} onClose={() => setAdding(false)} /> : null}
    </div>
  );
}

function OpeningCard({ o, onEdit, onApplicants }: { o: RecruitmentOpening; onEdit: () => void; onApplicants: () => void }) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const to = (status: RecruitmentOpening["status"], done: string) =>
    start(async () => {
      const r = await setOpeningStatusAction(o.id, status);
      if (!r.ok) return void toast.error(r.message);
      toast.success(done);
      router.refresh();
    });
  const closed = o.status === "RETIRED";
  return (
    <li className={cn("flex flex-col gap-2 rounded-2xl border bg-card p-5", closed && "opacity-70")}>
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <h3 className="text-lg font-semibold text-primary">{o.title}</h3>
          <p className="text-sm text-muted-foreground">{[o.department, o.location, o.employmentType].filter(Boolean).join(" · ") || "Department, location and type not given yet"}</p>
        </div>
        <span className={cn("rounded-full border px-2.5 py-0.5 text-sm", STATE[o.status].cls)}>{STATE[o.status].label}</span>
      </div>
      <p className="text-sm text-muted-foreground">
        {[o.qualification, o.experience, o.vacancies ? `${o.vacancies} ${o.vacancies === 1 ? "post" : "posts"}` : null].filter(Boolean).join(" · ")}
      </p>
      <p className="text-base">{o.summary}</p>
      <button type="button" onClick={onApplicants} className="self-start text-sm font-medium text-primary hover:underline">
        {o.applicants.total === 1 ? "1 applicant" : `${o.applicants.total} applicants`}
        {o.applicants.applied ? ` (${o.applicants.applied} under Applied)` : ""}
      </button>
      <p className="text-xs text-muted-foreground">
        {o.status === "PUBLISHED" && o.publishedAt ? `On the website since ${formatDate(o.publishedAt)}. ` : ""}
        {closed && o.retiredAt ? `Closed on ${formatDate(o.retiredAt)}. ` : ""}
        {o.updatedBy ? `Last changed by ${o.updatedBy}.` : ""}
      </p>
      <div className="flex flex-wrap items-center gap-3">
        {!closed ? (
          <label className="inline-flex items-center gap-2 text-sm font-medium">
            <Switch checked={o.status === "PUBLISHED"} disabled={busy} onCheckedChange={(v) => (v ? to("PUBLISHED", "It's on the website now.") : to("DRAFT", "Taken off the website."))} />
            Show on website
          </label>
        ) : null}
        <Button variant="outline" size="sm" onClick={onEdit} disabled={busy}>
          <Pencil aria-hidden /> Change
        </Button>
        {closed ? (
          <Button variant="outline" size="sm" onClick={() => to("DRAFT", "Reopened. Switch on Show on website to put it back on the website.")} disabled={busy}>
            {busy ? <Loader2 className="animate-spin" aria-hidden /> : <RotateCcw aria-hidden />} Reopen
          </Button>
        ) : (
          <Button variant="ghost" size="sm" onClick={() => to("RETIRED", "Closed and off the website. It stays here for the record.")} disabled={busy}>
            {busy ? <Loader2 className="animate-spin" aria-hidden /> : <Archive aria-hidden />} Close
          </Button>
        )}
      </div>
    </li>
  );
}

function ApplicantCard({ a }: { a: RecruitmentApplication }) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const change = (s: string) =>
    start(async () => {
      const r = await setApplicationStageAction(a.id, s as ApplicationStatus);
      if (!r.ok) return void toast.error(r.message);
      toast.success(`Moved to ${APPLICATION_STATUS[s as ApplicationStatus].label}.`);
      router.refresh();
    });
  return (
    <article className="flex min-w-0 flex-col gap-2 rounded-xl border bg-card p-3 text-sm">
      <div className="min-w-0">
        <h4 className="font-semibold break-words">{a.name}</h4>
        <p className="text-xs break-words text-muted-foreground">{a.position || "Opening not given"}</p>
      </div>
      {a.email ? (
        <a href={`mailto:${a.email}`} className="inline-flex min-w-0 items-center gap-1 text-primary hover:underline">
          <Mail className="size-4 shrink-0" aria-hidden /> <span className="truncate">{a.email}</span>
        </a>
      ) : null}
      {a.phone ? (
        <a href={`tel:${a.phone}`} className="inline-flex items-center gap-1 text-primary hover:underline">
          <Phone className="size-4 shrink-0" aria-hidden /> {a.phone}
        </a>
      ) : null}
      {a.cv ? (
        <a href={a.cv.href} target="_blank" rel="noreferrer" className="inline-flex min-w-0 items-center gap-1 font-medium text-primary hover:underline">
          <FileText className="size-4 shrink-0" aria-hidden /> <span className="truncate">CV: {a.cv.name}</span>
        </a>
      ) : (
        <span className="text-xs text-muted-foreground">No CV attached</span>
      )}
      {[a.collegeOrCompany, a.applicantType, a.qualification].some(Boolean) ? (
        <p className="text-xs text-muted-foreground">{[a.collegeOrCompany, a.applicantType, a.qualification].filter(Boolean).join(" · ")}</p>
      ) : null}
      {a.message ? (
        <details className="text-xs">
          <summary className="cursor-pointer font-medium">{a.fromWebsite ? "Message" : "Notes"}</summary>
          <p className="mt-1 max-h-48 overflow-auto whitespace-pre-line">{a.message}</p>
        </details>
      ) : null}
      <Select value={a.stage} onValueChange={change} disabled={busy}>
        <SelectTrigger className="w-full" aria-label={`Hiring stage of ${a.name}`}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {APPLICATION_STATUSES.map((s) => (
            <SelectItem key={s} value={s}>
              {APPLICATION_STATUS[s].label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <p className="text-xs text-muted-foreground">
        {a.applicationNo} · {a.fromWebsite ? "website" : "added by hand"}, {formatDate(a.appliedOn)}
        {a.statusChangedBy ? ` · stage set by ${a.statusChangedBy}` : ""}
        {a.movedFrom ? ` · moved from CRM enquiry ${a.movedFrom}` : ""}
      </p>
    </article>
  );
}

function OpeningSheet({ opening, departments, onClose }: { opening: RecruitmentOpening | null; departments: string[]; onClose: () => void }) {
  const router = useRouter();
  const initial = {
    title: opening?.title ?? "",
    department: opening?.department ?? "",
    location: opening?.location ?? "",
    employmentType: opening?.employmentType ?? "",
    qualification: opening?.qualification ?? "",
    experience: opening?.experience ?? "",
    summary: opening?.summary ?? "",
    vacancies: opening?.vacancies ? String(opening.vacancies) : "",
    publish: opening ? opening.status === "PUBLISHED" : false,
  };
  const [f, setF] = useState(initial);
  const [error, setError] = useState<Record<string, string>>({});
  const [saving, start] = useTransition();
  useUnsavedChangesWarning(JSON.stringify(f) !== JSON.stringify(initial));
  const set = (patch: Partial<typeof f>) => setF((x) => ({ ...x, ...patch }));
  const save = () => {
    const errs: Record<string, string> = {};
    if (f.title.trim().length < 3) errs.title = "Enter the job title.";
    if (f.summary.trim().length < 10) errs.summary = "Write a line or two about the work.";
    const vacancies = f.vacancies.trim() ? typedNumber(f.vacancies) : null;
    if (vacancies != null && (!Number.isInteger(vacancies) || vacancies < 1)) errs.vacancies = "A whole number, or leave it empty.";
    setError(errs);
    if (Object.keys(errs).length) return void toast.error("Some details need a second look.");
    start(async () => {
      const r = await saveOpeningAction({
        id: opening?.id ?? null,
        title: f.title,
        department: f.department,
        location: f.location,
        employmentType: f.employmentType as (typeof TYPES)[number] | "",
        qualification: f.qualification,
        experience: f.experience,
        summary: f.summary,
        vacancies,
        publish: f.publish,
      });
      if (!r.ok) return void toast.error(r.message);
      toast.success(opening ? "Opening saved." : f.publish ? "Opening added and on the website." : "Opening added, not on the website yet.");
      onClose();
      router.refresh();
    });
  };
  const deptChoices = [...new Set([...departments, ...(f.department ? [f.department] : [])])];
  return (
    <Sheet open onOpenChange={(o) => !o && onClose()}>
      <SheetContent side="right" className="gap-0 overflow-y-auto p-0 data-[side=right]:w-full data-[side=right]:sm:max-w-xl">
        <SheetHeader className="border-b p-5 pr-12">
          <SheetTitle className="text-xl">{opening ? `Change "${opening.title}"` : "Add a job opening"}</SheetTitle>
          <SheetDescription>The website&apos;s Careers page shows the title, qualification, experience, posts and the lines about the work, while Show on website is on.</SheetDescription>
        </SheetHeader>
        <div className="flex flex-col gap-4 p-5">
          <Field label="Job title" required error={error.title}>
            {(p) => <Input {...p} value={f.title} onChange={(e) => set({ title: e.target.value })} maxLength={120} />}
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Department" optional>
              {(p) => (
                <Select value={f.department || NONE} onValueChange={(v) => set({ department: v === NONE ? "" : v })}>
                  <SelectTrigger id={p.id} aria-describedby={p["aria-describedby"]} className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NONE}>Not given</SelectItem>
                    {deptChoices.map((d) => (
                      <SelectItem key={d} value={d}>
                        {d}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </Field>
            <Field label="Employment type" optional>
              {(p) => (
                <Select value={f.employmentType || NONE} onValueChange={(v) => set({ employmentType: v === NONE ? "" : v })}>
                  <SelectTrigger id={p.id} aria-describedby={p["aria-describedby"]} className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NONE}>Not given</SelectItem>
                    {TYPES.map((t) => (
                      <SelectItem key={t} value={t}>
                        {t}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </Field>
          </div>
          <Field label="Location" optional helper="e.g. Pune (Bhosari), or Remote">
            {(p) => <Input {...p} value={f.location} onChange={(e) => set({ location: e.target.value })} maxLength={120} />}
          </Field>
          <Field label="Qualification" optional helper="e.g. Diploma (Mechanical) or ITI (Machinist)">
            {(p) => <Input {...p} value={f.qualification} onChange={(e) => set({ qualification: e.target.value })} maxLength={200} />}
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Experience" optional helper="e.g. Fresher, or 3–5 years">
              {(p) => <Input {...p} value={f.experience} onChange={(e) => set({ experience: e.target.value })} maxLength={200} />}
            </Field>
            <Field label="Number of posts" optional error={error.vacancies}>
              {(p) => <Input {...p} inputMode="numeric" value={f.vacancies} onChange={(e) => set({ vacancies: e.target.value })} />}
            </Field>
          </div>
          <Field label="About the work" required error={error.summary} helper="Two or three lines: what the person will do.">
            {(p) => <Textarea {...p} rows={4} value={f.summary} onChange={(e) => set({ summary: e.target.value })} maxLength={1500} />}
          </Field>
          <label className="flex items-start gap-3 rounded-xl border p-3">
            <Checkbox checked={f.publish} onCheckedChange={(v) => set({ publish: v === true })} className="mt-0.5" />
            <span>
              <span className="block font-medium">Show on website</span>
              <span className="block text-sm text-muted-foreground">
                {opening?.status === "RETIRED" ? "Ticking it reopens this closed opening and puts it on the website." : "Untick to keep it off the website's Careers page."}
              </span>
            </span>
          </label>
          <div className="flex gap-2 pt-2">
            <Button onClick={save} disabled={saving}>
              {saving ? <Loader2 className="animate-spin" aria-hidden /> : null} {opening ? "Save" : "Add opening"}
            </Button>
            <Button variant="ghost" onClick={onClose} disabled={saving}>
              Cancel
            </Button>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}

function ApplicantSheet({ openings, preset, onClose }: { openings: RecruitmentOpening[]; preset: string; onClose: () => void }) {
  const router = useRouter();
  const initial = { openingId: preset, name: "", email: "", phone: "", message: "" };
  const [f, setF] = useState(initial);
  const [error, setError] = useState<Record<string, string>>({});
  const [saving, start] = useTransition();
  useUnsavedChangesWarning(JSON.stringify(f) !== JSON.stringify(initial));
  const set = (patch: Partial<typeof f>) => setF((x) => ({ ...x, ...patch }));
  const save = () => {
    const errs: Record<string, string> = {};
    if (!f.openingId) errs.openingId = "Choose the opening this applicant is for.";
    if (f.name.trim().length < 2) errs.name = "Enter the applicant's name.";
    if (f.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email.trim())) errs.email = "That email address doesn't look right.";
    setError(errs);
    if (Object.keys(errs).length) return void toast.error("Some details need a second look.");
    start(async () => {
      const r = await addApplicantAction(f);
      if (!r.ok) return void toast.error(r.message);
      toast.success(`Added under Applied as ${r.applicationNo}.`);
      onClose();
      router.refresh();
    });
  };
  return (
    <Sheet open onOpenChange={(o) => !o && onClose()}>
      <SheetContent side="right" className="gap-0 overflow-y-auto p-0 data-[side=right]:w-full data-[side=right]:sm:max-w-xl">
        <SheetHeader className="border-b p-5 pr-12">
          <SheetTitle className="text-xl">Add an applicant</SheetTitle>
          <SheetDescription>Someone who applied outside the website: a walk-in, a referral or an emailed CV. Website applications arrive by themselves.</SheetDescription>
        </SheetHeader>
        <div className="flex flex-col gap-4 p-5">
          <Field label="Opening" required error={error.openingId}>
            {(p) => (
              <Select value={f.openingId} onValueChange={(v) => set({ openingId: v })}>
                <SelectTrigger id={p.id} aria-describedby={p["aria-describedby"]} className="w-full">
                  <SelectValue placeholder="Choose the opening" />
                </SelectTrigger>
                <SelectContent>
                  {openings.map((o) => (
                    <SelectItem key={o.id} value={o.id}>
                      {o.title}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </Field>
          <Field label="Full name" required error={error.name}>
            {(p) => <Input {...p} value={f.name} onChange={(e) => set({ name: e.target.value })} maxLength={120} />}
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Email" optional error={error.email}>
              {(p) => <Input {...p} type="email" value={f.email} onChange={(e) => set({ email: e.target.value })} maxLength={200} />}
            </Field>
            <Field label="Phone" optional>
              {(p) => <Input {...p} type="tel" value={f.phone} onChange={(e) => set({ phone: e.target.value })} maxLength={30} />}
            </Field>
          </div>
          <Field label="Notes" optional helper="Where the CV came from, notes from a call.">
            {(p) => <Textarea {...p} rows={4} value={f.message} onChange={(e) => set({ message: e.target.value })} maxLength={4000} />}
          </Field>
          <div className="flex gap-2 pt-2">
            <Button onClick={save} disabled={saving}>
              {saving ? <Loader2 className="animate-spin" aria-hidden /> : null} Add under Applied
            </Button>
            <Button variant="ghost" onClick={onClose} disabled={saving}>
              Cancel
            </Button>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}
