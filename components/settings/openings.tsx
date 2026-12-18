"use client";

import { Briefcase, Eye, EyeOff, Inbox, Loader2, Pencil, Plus, Archive, RotateCcw } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { EmptyState } from "@/components/common/empty-state";
import { Field } from "@/components/forms/field";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { useUnsavedChangesWarning } from "@/hooks/use-unsaved-changes";
import { saveOpeningAction, setOpeningStatusAction } from "@/lib/actions/openings";
import { formatDate } from "@/lib/format";
import type { OpeningRow, Openings } from "@/lib/openings-data";
import { cn } from "@/lib/utils";

const STATUS = {
  PUBLISHED: { label: "On the website", cls: "bg-emerald-50 text-emerald-800 border-emerald-200" },
  DRAFT: { label: "Draft, not on the website", cls: "bg-secondary text-muted-foreground" },
  RETIRED: { label: "Retired", cls: "bg-secondary text-muted-foreground" },
} as const;

/** Settings > Job openings: what the website's /careers page lists. */
export function OpeningsView({ data }: { data: Openings }) {
  const [editing, setEditing] = useState<OpeningRow | "new" | null>(null);
  const live = data.openings.filter((o) => o.status === "PUBLISHED").length;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={() => setEditing("new")}>
          <Plus aria-hidden /> Add opening
        </Button>
        <p className="text-sm text-muted-foreground">
          {live === 1 ? "1 opening is" : `${live} openings are`} on the website.{" "}
          {data.applications ? (
            <>
              <Link href="/settings/openings/applications" className="inline-flex items-center gap-1 font-medium text-primary hover:underline">
                <Inbox className="size-4" aria-hidden />
                {data.applications.total === 1 ? "1 application" : `${data.applications.total} applications`}
              </Link>
              {data.applications.fresh ? ` (${data.applications.fresh} new)` : ""}.
            </>
          ) : null}
        </p>
      </div>
      {data.openings.length ? (
        <ul className="flex flex-col gap-3">
          {data.openings.map((o) => (
            <OpeningCard key={o.id} o={o} onEdit={() => setEditing(o)} />
          ))}
        </ul>
      ) : (
        <EmptyState icon={Briefcase} title="No job openings yet" description="Add one, and publish it when it should show on the website's Careers page." />
      )}
      {editing ? <OpeningSheet key={editing === "new" ? "new" : editing.id} opening={editing === "new" ? null : editing} onClose={() => setEditing(null)} /> : null}
    </div>
  );
}

function OpeningCard({ o, onEdit }: { o: OpeningRow; onEdit: () => void }) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const to = (status: OpeningRow["status"], done: string) =>
    start(async () => {
      const r = await setOpeningStatusAction(o.id, status);
      if (!r.ok) return void toast.error(r.message);
      toast.success(done);
      router.refresh();
    });
  return (
    <li className={cn("flex flex-col gap-2 rounded-2xl border bg-card p-5", o.status === "RETIRED" && "opacity-70")}>
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="text-lg font-semibold text-primary">{o.title}</h2>
          <p className="text-sm text-muted-foreground">
            {[o.qualification, o.experience, o.vacancies ? `${o.vacancies} ${o.vacancies === 1 ? "post" : "posts"}` : null].filter(Boolean).join(" · ")}
          </p>
        </div>
        <span className={cn("rounded-full border px-2.5 py-0.5 text-sm", STATUS[o.status].cls)}>{STATUS[o.status].label}</span>
      </div>
      <p className="text-base">{o.summary}</p>
      <p className="text-xs text-muted-foreground">
        {o.status === "PUBLISHED" && o.publishedAt ? `On the website since ${formatDate(o.publishedAt.slice(0, 10))}. ` : ""}
        {o.status === "RETIRED" && o.retiredAt ? `Retired on ${formatDate(o.retiredAt.slice(0, 10))}. ` : ""}
        {o.updatedBy ? `Last changed by ${o.updatedBy}.` : ""}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" onClick={onEdit} disabled={busy}>
          <Pencil aria-hidden /> Change
        </Button>
        {o.status !== "PUBLISHED" ? (
          <Button size="sm" onClick={() => to("PUBLISHED", "It's on the website now.")} disabled={busy}>
            {busy ? <Loader2 className="animate-spin" aria-hidden /> : o.status === "RETIRED" ? <RotateCcw aria-hidden /> : <Eye aria-hidden />} Publish
          </Button>
        ) : (
          <Button variant="outline" size="sm" onClick={() => to("DRAFT", "Taken off the website.")} disabled={busy}>
            <EyeOff aria-hidden /> Take off the website
          </Button>
        )}
        {o.status !== "RETIRED" ? (
          <Button variant="ghost" size="sm" onClick={() => to("RETIRED", "Retired. It stays here for the record.")} disabled={busy}>
            <Archive aria-hidden /> Retire
          </Button>
        ) : null}
      </div>
    </li>
  );
}

function OpeningSheet({ opening, onClose }: { opening: OpeningRow | null; onClose: () => void }) {
  const router = useRouter();
  const initial = {
    title: opening?.title ?? "",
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
    const vacancies = f.vacancies.trim() ? Number(f.vacancies) : null;
    if (vacancies != null && (!Number.isInteger(vacancies) || vacancies < 1)) errs.vacancies = "A whole number, or leave it empty.";
    setError(errs);
    if (Object.keys(errs).length) return void toast.error("Some details need a second look.");
    start(async () => {
      const r = await saveOpeningAction({ id: opening?.id ?? null, title: f.title, qualification: f.qualification, experience: f.experience, summary: f.summary, vacancies, publish: f.publish });
      if (!r.ok) return void toast.error(r.message);
      toast.success(opening ? "Opening saved." : f.publish ? "Opening added and on the website." : "Opening added as a draft.");
      onClose();
      router.refresh();
    });
  };
  return (
    <Sheet open onOpenChange={(o) => !o && onClose()}>
      <SheetContent side="right" className="gap-0 overflow-y-auto p-0 data-[side=right]:w-full data-[side=right]:sm:max-w-xl">
        <SheetHeader className="border-b p-5 pr-12">
          <SheetTitle className="text-xl">{opening ? `Change "${opening.title}"` : "Add a job opening"}</SheetTitle>
          <SheetDescription>What the website&apos;s Careers page shows. Applicants send their CV with the careers form; HR and Admin see it under Job applications, never in the CRM.</SheetDescription>
        </SheetHeader>
        <div className="flex flex-col gap-4 p-5">
          <Field label="Job title" required error={error.title}>
            {(p) => <Input {...p} value={f.title} onChange={(e) => set({ title: e.target.value })} maxLength={120} />}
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
              <span className="block font-medium">Show on the website</span>
              <span className="block text-sm text-muted-foreground">{opening?.status === "PUBLISHED" ? "Already on the website. Use \"Take off the website\" on the card to remove it." : "Leave unticked to keep it as a draft."}</span>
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
