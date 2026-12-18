import Link from "next/link";
import { InterviewButtons } from "@/components/recruitment/CandidateActions";
import { ScheduleButton } from "@/components/recruitment/ToolbarButtons";
import { Badge, MeetingBadge, PageTitle, dateTimeIST } from "@/components/recruitment/ui";
import { googleCanInvite } from "@/lib/recruitment/google-calendar";
import { requireRecruiter } from "@/lib/recruitment/dal";
import { listInterviews, type InterviewRow } from "@/lib/recruitment/interviews";
import { INTERVIEW_STATUS_LABEL, REC_INTERVIEW_STATUSES } from "@/lib/recruitment/rec.manifest";
import { getRoundNames } from "@/lib/recruitment/settings";
import { candidatesScope } from "@/lib/recruitment/scope";

export const instant = false;
export const metadata = { title: "Interviews · Recruitment Admin" };
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
const istDay = (d: Date) => new Date(d.getTime() + 5.5 * 3600_000).toISOString().slice(0, 10);
const timeOf = (d: Date) => d.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" });

/**
 * Interviews in the recruiter's departments. List (from today on, or everything with ?when=all) with today's in blue, or a week calendar
 * (?view=calendar&week=YYYY-MM-DD, Monday first).
 */
export default async function Interviews({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireRecruiter();
  const sp = await searchParams;
  const view = one(sp.view) === "calendar" ? "calendar" : "list";
  const status = (REC_INTERVIEW_STATUSES as readonly string[]).includes(one(sp.status)) ? one(sp.status) : undefined;
  const today = istDay(new Date());
  const weekStart = (() => {
    const w = /^\d{4}-\d{2}-\d{2}$/.test(one(sp.week)) ? one(sp.week) : today;
    const d = new Date(`${w}T00:00:00+05:30`);
    const dow = (new Date(d.getTime() + 5.5 * 3600_000).getUTCDay() + 6) % 7;
    return new Date(d.getTime() - dow * 86_400_000);
  })();
  const range = view === "calendar"
    ? { from: weekStart, to: new Date(weekStart.getTime() + 7 * 86_400_000) }
    : one(sp.when) === "all" ? {} : { from: new Date(`${today}T00:00:00+05:30`) };
  const [rows, templates] = await Promise.all([listInterviews({ scope: candidatesScope(user), status, ...range }), getRoundNames()]);
  const tabs = (v: string) => `btn btn-sm ${view === v ? "btn-primary" : "btn-ghost"}`;
  const shift = (days: number) => istDay(new Date(weekStart.getTime() + days * 86_400_000 + 3600_000));
  return (
    <div className="page-enter space-y-5">
      <PageTitle title="Interviews" actions={<><Link className={tabs("list")} href="?view=list">List</Link><Link className={tabs("calendar")} href="?view=calendar">Calendar</Link><ScheduleButton templates={templates} googleMeet={googleCanInvite()} /></>} />
      {view === "list" ? (
        <>
          <form className="glass flex flex-wrap items-end gap-3 p-4">
            <input type="hidden" name="view" value="list" />
            <label><span className="label-xs mb-1 block">Show</span><select className="input" name="when" defaultValue={one(sp.when)}><option value="">From today</option><option value="all">All, past too</option></select></label>
            <label><span className="label-xs mb-1 block">Status</span><select className="input" name="status" defaultValue={status ?? ""}><option value="">All</option>{REC_INTERVIEW_STATUSES.map((s) => <option key={s} value={s}>{INTERVIEW_STATUS_LABEL[s]}</option>)}</select></label>
            <button className="btn btn-primary btn-sm">Filter</button>
          </form>
          <div className="table-wrap"><table>
            <thead><tr><th>Candidate</th><th>Job</th><th>Round</th><th>Scheduled</th><th>Type</th><th>Interviewer</th><th>Status</th><th className="text-right">Actions</th></tr></thead>
            <tbody>
              {rows.map((i) => (
                <tr key={i.id} className={istDay(i.scheduledAt) === today && i.status === "scheduled" ? "bg-blue-tint" : undefined} data-interview={i.id}>
                  <td><Link href={`/recruitment/admin/candidates/${i.candidateId}?tab=interviews`} className="font-semibold hover:text-primary">{i.candidateName}</Link></td>
                  <td>{i.jobTitle}</td>
                  <td>{i.roundNumber}. {i.roundName}</td>
                  <td className="whitespace-nowrap">{dateTimeIST(i.scheduledAt)}<span className="block text-xs text-subtle">{i.durationMinutes} min</span></td>
                  <td><MeetingBadge compact type={i.meetingType} joinLink={i.status === "scheduled" ? i.joinLink : null} location={i.location} /></td>
                  <td>{i.interviewerName}</td>
                  <td><Badge tone={i.status === "completed" ? "green" : i.status === "scheduled" ? "blue" : "red"}>{INTERVIEW_STATUS_LABEL[i.status]}</Badge></td>
                  <td><InterviewButtons iv={{ id: i.id, roundName: i.roundName, candidateName: i.candidateName, status: i.status, hasFeedback: !!i.feedback }} candidate={{ id: i.candidateId, name: i.candidateName, jobTitle: i.jobTitle }} /></td>
                </tr>
              ))}
              {rows.length === 0 && <tr><td colSpan={8} className="text-subtle">No interviews{range.from ? " from today on" : ""}.</td></tr>}
            </tbody>
          </table></div>
        </>
      ) : (
        <Calendar rows={rows} weekStart={weekStart} today={today} prev={shift(-7)} next={shift(7)} />
      )}
    </div>
  );
}

function Calendar({ rows, weekStart, today, prev, next }: { rows: InterviewRow[]; weekStart: Date; today: string; prev: string; next: string }) {
  const days = Array.from({ length: 7 }, (_, i) => new Date(weekStart.getTime() + i * 86_400_000 + 3600_000));
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <Link className="btn btn-ghost btn-sm" href={`?view=calendar&week=${prev}`}>← Previous week</Link>
        <Link className="btn btn-ghost btn-sm" href="?view=calendar">This week</Link>
        <Link className="btn btn-ghost btn-sm" href={`?view=calendar&week=${next}`}>Next week →</Link>
      </div>
      <div className="grid gap-2 md:grid-cols-7">
        {days.map((d) => {
          const key = istDay(d);
          const list = rows.filter((r) => istDay(r.scheduledAt) === key);
          return (
            <section key={key} className={`glass min-h-32 space-y-1.5 p-2 ${key === today ? "border-primary" : ""}`} aria-label={key}>
              <h2 className={`text-xs font-bold ${key === today ? "text-primary" : "text-muted"}`}>{d.toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "Asia/Kolkata" })}</h2>
              {list.map((i) => (
                <Link key={i.id} href={`/recruitment/admin/candidates/${i.candidateId}?tab=interviews`}
                  className={`block rounded-[8px] px-2 py-1.5 text-xs ${i.status === "cancelled" ? "bg-alt text-subtle line-through" : "bg-blue-tint text-ink"}`}>
                  <b>{timeOf(i.scheduledAt)}</b> {i.candidateName}<span className="block text-subtle">{i.roundName} · {i.interviewerName} · {i.meetingType === "in_person" ? "In person" : i.meetingType === "google_meet" ? "Google Meet" : "Online"}</span>
                </Link>
              ))}
            </section>
          );
        })}
      </div>
    </div>
  );
}
