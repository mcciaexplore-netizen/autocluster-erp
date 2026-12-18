import Link from "next/link";
import { Briefcase, CalendarClock, FileSignature, Inbox } from "lucide-react";
import { PageTitle, dateTimeIST } from "@/components/recruitment/ui";
import { recentActivity } from "@/lib/recruitment/activity";
import { dashboard } from "@/lib/recruitment/dashboard";
import { requireRecruiter } from "@/lib/recruitment/dal";
import { STAGE_LABEL } from "@/lib/recruitment/rec.manifest";
import { activityScope, scopeOn } from "@/lib/recruitment/scope";

export const instant = false;
export const metadata = { title: "Dashboard · Recruitment Admin" };

/** A bar chart drawn with plain blocks (no chart library): one row per label. */
function Bars({ rows, tone = "bg-primary" }: { rows: { label: string; value: number }[]; tone?: string }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <ul className="space-y-2">
      {rows.map((r) => (
        <li key={r.label} className="grid grid-cols-[7.5rem_minmax(0,1fr)_2.5rem] items-center gap-2 text-sm">
          <span className="truncate text-muted">{r.label}</span>
          <span className="h-3 overflow-hidden rounded-full bg-alt"><span className={`block h-full rounded-full ${tone}`} style={{ width: `${(r.value / max) * 100}%` }} /></span>
          <span className="text-right font-semibold tabular-nums text-ink">{r.value}</span>
        </li>
      ))}
    </ul>
  );
}

/** The recruiter's dashboard: their departments' figures (a global recruiter's are everyone's), the pipeline and recent activity. */
export default async function AdminDashboard() {
  const user = await requireRecruiter();
  const [d, activity] = await Promise.all([dashboard(scopeOn(user)), recentActivity(activityScope(user), 15)]);
  const cards = [
    { label: "Open positions", value: d.openPositions, icon: Briefcase, href: "/recruitment/admin/jobs?status=open" },
    { label: "Applications this month", value: d.applicationsThisMonth, icon: Inbox, href: "/recruitment/admin/candidates" },
    { label: "Interviews this week", value: d.interviewsThisWeek, icon: CalendarClock, href: "/recruitment/admin/interviews" },
    { label: "Offers pending", value: d.offersPending, icon: FileSignature, href: "/recruitment/admin/offers" },
  ];
  return (
    <div className="page-enter space-y-5">
      <PageTitle title="Recruitment" subtitle={user.global ? "Every department." : "Your departments only."} actions={<Link href="/recruitment/admin/jobs/new" className="btn btn-primary btn-sm">Create job</Link>} />
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {cards.map((c) => (
          <Link key={c.label} href={c.href} className="glass flex items-center gap-3 p-4 hover:border-line-hover">
            <span className="icon-tile inline-flex h-11 w-11 items-center justify-center rounded-[10px] bg-blue-tint text-primary"><c.icon size={20} aria-hidden /></span>
            <span><span className="block text-2xl font-bold tabular-nums text-ink">{c.value}</span><span className="text-xs text-muted">{c.label}</span></span>
          </Link>
        ))}
      </div>
      <div className="grid gap-4 xl:grid-cols-2">
        <section className="glass space-y-3 p-5"><h2 className="font-bold text-ink">Pipeline</h2><Bars rows={d.funnel.map((f) => ({ label: STAGE_LABEL[f.stage], value: f.count }))} /></section>
        <section className="glass space-y-3 p-5"><h2 className="font-bold text-ink">Hired by month</h2><Bars tone="bg-brand-green" rows={d.hiredByMonth.map((m) => ({ label: m.month, value: m.count }))} /></section>
        {user.global && <section className="glass space-y-3 p-5"><h2 className="font-bold text-ink">Applications by department</h2><Bars tone="bg-brand-purple" rows={d.byDepartment.map((x) => ({ label: x.department, value: x.count }))} /></section>}
        <section className="glass space-y-3 p-5">
          <h2 className="font-bold text-ink">Recent activity</h2>
          {activity.length === 0 ? <p className="text-sm text-subtle">Nothing yet.</p> : (
            <ul className="divide-y divide-line">
              {activity.map((a) => (
                <li key={a.id} className="py-2 text-sm">
                  {a.candidateId ? <Link href={`/recruitment/admin/candidates/${a.candidateId}`} className="text-ink hover:text-primary">{a.message}</Link> : <span className="text-ink">{a.message}</span>}
                  <span className="block text-xs text-subtle">{dateTimeIST(a.createdAt)}{a.actorName ? ` · ${a.actorName}` : ""}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
