"use client";

import { ArrowLeft, FileText, Inbox, Mail, Phone } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { toast } from "sonner";
import { EmptyState } from "@/components/common/empty-state";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { setApplicationStatusAction } from "@/lib/actions/job-applications";
import { APPLICATION_STATUS, APPLICATION_STATUSES, type ApplicationStatus } from "@/lib/careers/applications";
import { formatDate } from "@/lib/format";
import type { JobApplicationRow, JobApplications } from "@/lib/job-applications-data";
import { cn } from "@/lib/utils";

const ALL = "all";

/** Settings > Job openings > Applications: one row per application, filter by opening and status. */
export function JobApplicationsView({ data, opening, status }: { data: JobApplications; opening: string; status: string }) {
  const router = useRouter();
  const go = (o: string, s: string) => {
    const p = new URLSearchParams();
    if (o && o !== ALL) p.set("opening", o);
    if (s && s !== ALL) p.set("status", s);
    router.push(`/settings/openings/applications${p.size ? `?${p}` : ""}`);
  };
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <Link href="/settings/openings" className="inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline">
          <ArrowLeft className="size-4" aria-hidden /> Job openings
        </Link>
        <div className="ms-auto flex flex-wrap gap-2">
          <Select value={opening || ALL} onValueChange={(v) => go(v, status)}>
            <SelectTrigger className="w-64" aria-label="Opening">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>Every opening</SelectItem>
              {data.openings.map((o) => (
                <SelectItem key={o.id} value={o.id}>
                  {o.title} ({o.total}{o.fresh ? `, ${o.fresh} new` : ""})
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={status || ALL} onValueChange={(v) => go(opening, v)}>
            <SelectTrigger className="w-40" aria-label="Status">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>Any status</SelectItem>
              {APPLICATION_STATUSES.map((s) => (
                <SelectItem key={s} value={s}>
                  {APPLICATION_STATUS[s].label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>
      {data.applications.length ? (
        <ul className="flex flex-col gap-3">
          {data.applications.map((a) => (
            <ApplicationCard key={a.id} a={a} />
          ))}
        </ul>
      ) : (
        <EmptyState icon={Inbox} title={opening || status ? "No applications match" : "No applications yet"} description="Applications sent with the website's Careers form show here, with their CVs." />
      )}
    </div>
  );
}

function ApplicationCard({ a }: { a: JobApplicationRow }) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const change = (s: string) =>
    start(async () => {
      const r = await setApplicationStatusAction(a.id, s as ApplicationStatus);
      if (!r.ok) return void toast.error(r.message);
      toast.success(`Marked ${APPLICATION_STATUS[s as ApplicationStatus].label}.`);
      router.refresh();
    });
  return (
    <li className="flex flex-col gap-2 rounded-2xl border bg-card p-5">
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="text-lg font-semibold text-primary">{a.name}</h2>
          <p className="text-sm text-muted-foreground">
            {[a.position || "Opening not given", a.collegeOrCompany, a.applicantType, a.qualification].filter(Boolean).join(" · ")}
          </p>
        </div>
        <Select value={a.status} onValueChange={change} disabled={busy}>
          <SelectTrigger className={cn("w-36 border", APPLICATION_STATUS[a.status]?.cls)} aria-label={`Status of ${a.name}'s application`}>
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
      </div>
      <div className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
        {a.email ? (
          <a href={`mailto:${a.email}`} className="inline-flex items-center gap-1 text-primary hover:underline">
            <Mail className="size-4" aria-hidden /> {a.email}
          </a>
        ) : null}
        {a.phone ? (
          <a href={`tel:${a.phone}`} className="inline-flex items-center gap-1 text-primary hover:underline">
            <Phone className="size-4" aria-hidden /> {a.phone}
          </a>
        ) : null}
        {a.cv ? (
          <a href={a.cv.href} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-medium text-primary hover:underline">
            <FileText className="size-4" aria-hidden /> CV: {a.cv.name}
          </a>
        ) : (
          <span className="text-muted-foreground">No CV attached</span>
        )}
      </div>
      {a.message ? <p className="whitespace-pre-line text-base">{a.message}</p> : null}
      <p className="text-xs text-muted-foreground">
        {a.applicationNo} · applied {formatDate(a.appliedOn)}
        {a.statusChangedBy ? ` · status set by ${a.statusChangedBy}` : ""}
        {a.movedFrom ? ` · moved from CRM enquiry ${a.movedFrom}` : ""}
      </p>
    </li>
  );
}
