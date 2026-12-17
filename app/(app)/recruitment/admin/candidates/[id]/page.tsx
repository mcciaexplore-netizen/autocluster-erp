import Link from "next/link";
import { notFound } from "next/navigation";
import { sql } from "drizzle-orm";
import { Briefcase, ExternalLink, FileText, Mail, Phone } from "lucide-react";
import { CandidateActions, InterviewButtons, NoteForm, OfferButtons, RescreenButton } from "@/components/recruitment/CandidateActions";
import { Badge, MeetingBadge, OfferBadge, StageBadge, dateIST, dateTimeIST, rupees } from "@/components/recruitment/ui";
import { googleCanInvite } from "@/lib/recruitment/google-calendar";
import { candidateTimeline } from "@/lib/recruitment/activity";
import { aiConfigured } from "@/lib/recruitment/ai";
import { getCandidate } from "@/lib/recruitment/candidates";
import { requireRecruiter, UUID_RE } from "@/lib/recruitment/dal";
import { listInterviews } from "@/lib/recruitment/interviews";
import { listOffers } from "@/lib/recruitment/offers";
import { REC_STAGES, STAGE_LABEL, INTERVIEW_STATUS_LABEL, scoreTone } from "@/lib/recruitment/rec.manifest";
import { getRoundNames } from "@/lib/recruitment/settings";

export const instant = false;
export const metadata = { title: "Candidate · Recruitment Admin" };

const TABS = [
  { key: "overview", label: "Overview" },
  { key: "ai", label: "AI Screening" },
  { key: "interviews", label: "Interviews" },
  { key: "timeline", label: "Timeline" },
] as const;

const SCORE_RING: Record<string, string> = { green: "border-brand-green text-brand-green-text", amber: "border-[#d97706] text-[#b45309]", red: "border-brand-red text-brand-red", neutral: "border-line text-subtle" };
const REC_TONE = { shortlist: "green", review: "amber", reject: "red" } as const;

/** One candidate: the header, where they are in the pipeline, and Overview / AI Screening / Interviews / Timeline. */
export default async function CandidatePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string }> }) {
  const user = await requireRecruiter();
  const { id } = await params;
  if (!UUID_RE.test(id)) notFound();
  const c = await getCandidate(id);
  if (!c || (!user.global && !user.departmentIds.includes(c.departmentId))) notFound();
  const wanted = (await searchParams).tab;
  const tab = TABS.find((t) => t.key === wanted)?.key ?? "overview";
  const [interviews, offers, timeline, templates] = await Promise.all([
    listInterviews({ scope: sql`true`, candidateId: c.id }),
    listOffers({ scope: sql`true`, candidateId: c.id }),
    tab === "timeline" ? candidateTimeline(c.id) : Promise.resolve([]),
    getRoundNames(),
  ]);
  // Hired and in HR Studio already? Only HR and the Admin (who may press "Add to HR Studio") are shown this, so a department manager
  // never learns who is on HR Studio's books. Computed from the email, no table: see lib/hr-link/employee.ts.
  let inHrStudio = false;
  if (user.global && c.status === "hired") {
    const [{ hrStudioPresence }, { normEmail }] = await Promise.all([import("@/lib/hr-link/employee"), import("@/lib/hr-link/rules")]);
    const p = await hrStudioPresence([c.email]);
    inHrStudio = p.ok && p.inHr.has(normEmail(c.email));
  }
  const live = REC_STAGES.filter((s) => s !== "rejected");
  const at = live.indexOf(c.status as (typeof live)[number]);
  const done = interviews.filter((i) => i.status !== "cancelled").length;
  return (
    <div className="page-enter space-y-5">
      <Link href="/recruitment/admin/candidates" className="text-sm text-muted hover:text-primary">← Candidates</Link>
      <header className="glass space-y-4 p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <h1 className="flex flex-wrap items-center gap-2 text-2xl font-bold text-ink">{c.name} <StageBadge stage={c.status} />{c.isInternal && <Badge tone="purple">Internal</Badge>}{inHrStudio && <Badge tone="green">In HR Studio</Badge>}</h1>
            <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted">
              <a href={`mailto:${c.email}`} className="flex items-center gap-1.5 hover:text-primary"><Mail size={14} aria-hidden /> {c.email}</a>
              <a href={`tel:${c.phone}`} className="flex items-center gap-1.5 hover:text-primary"><Phone size={14} aria-hidden /> {c.phone}</a>
              <span className="flex items-center gap-1.5"><Briefcase size={14} aria-hidden /> {c.experienceYears != null ? `${c.experienceYears} years` : "Experience not given"}{c.currentCompany ? ` · ${c.currentCompany}` : ""}</span>
            </p>
          </div>
          <CandidateActions c={{ id: c.id, name: c.name, jobTitle: c.jobTitle, status: c.status, rounds: c.interviewRounds, roundNames: c.roundNames, done }} templates={templates} googleMeet={googleCanInvite()} addToHrStudio={user.global && c.status === "hired" && !inHrStudio} />
        </div>
        <ol className="grid grid-cols-6 gap-1.5" aria-label="Pipeline stage">
          {live.map((s, i) => (
            <li key={s} aria-current={s === c.status ? "step" : undefined}>
              <span className={`block h-1.5 rounded-full ${c.status === "rejected" ? "bg-red-tint" : i <= at ? "bg-primary" : "bg-alt"}`} />
              <span className={`mt-1 block text-[0.7rem] ${s === c.status ? "font-bold text-ink" : "text-subtle"}`}>{STAGE_LABEL[s]}</span>
            </li>
          ))}
        </ol>
      </header>

      <nav className="flex flex-wrap gap-1 border-b border-line" aria-label="Candidate sections">
        {TABS.map((t) => (
          <Link key={t.key} href={`?tab=${t.key}`} aria-current={tab === t.key ? "page" : undefined}
            className={`-mb-px border-b-2 px-3 py-2 text-sm font-semibold ${tab === t.key ? "border-primary text-primary" : "border-transparent text-muted hover:text-ink"}`}>{t.label}</Link>
        ))}
      </nav>

      {tab === "overview" && (
        <div className="grid gap-4 xl:grid-cols-2">
          <section className="glass space-y-3 p-5">
            <h2 className="font-bold text-ink">Application</h2>
            <p className="text-sm text-ink">Applied for <b>{c.jobTitle}</b> ({c.department}) on {dateIST(c.createdAt)}</p>
            <div className="flex flex-wrap gap-2">
              {c.resumeUrl ? (
                <>
                  <a className="btn btn-primary btn-sm" href={`/api/recruitment/resume/${c.id}?view=1`} target="_blank" rel="noopener noreferrer"><FileText size={14} /> View resume</a>
                  <a className="btn btn-ghost btn-sm" href={`/api/recruitment/resume/${c.id}`}>Download</a>
                </>
              ) : <span className="text-sm text-subtle">No resume.</span>}
              {c.linkedinUrl && <a className="btn btn-ghost btn-sm" href={c.linkedinUrl} target="_blank" rel="noopener noreferrer nofollow"><ExternalLink size={14} /> LinkedIn</a>}
            </div>
          </section>
          <section className="glass space-y-3 p-5">
            <h2 className="font-bold text-ink">Form answers</h2>
            {Object.keys(c.responses).length === 0 ? <p className="text-sm text-subtle">No extra questions were answered.</p> : (
              <dl className="space-y-2 text-sm">
                {Object.entries(c.responses).map(([k, a]) => (
                  <div key={k}><dt className="text-xs font-semibold text-muted">{a.label}</dt>
                    <dd className="whitespace-pre-line text-ink">{a.file ? <a className="text-primary underline" href={`/api/recruitment/resume/${c.id}?field=${encodeURIComponent(k)}`}>{a.value}</a> : a.value}</dd></div>
                ))}
              </dl>
            )}
          </section>
          {offers.length > 0 && (
            <section className="glass space-y-3 p-5 xl:col-span-2">
              <h2 className="font-bold text-ink">Offers</h2>
              <ul className="divide-y divide-line">
                {offers.map((o) => (
                  <li key={o.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                    <span><OfferBadge status={o.status} /> <b className="text-ink">{rupees(o.salary)}</b> per annum · joining {o.joiningDate} · expires {o.expiresAt}</span>
                    <OfferButtons o={{ id: o.id, status: o.status, hasLetter: o.hasLetter, candidateName: o.candidateName }} />
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}

      {tab === "ai" && (
        <section className="glass space-y-4 p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <h2 className="font-bold text-ink">AI screening</h2>
            <RescreenButton id={c.id} />
          </div>
          {c.aiScore == null ? (
            <p className="text-sm text-muted">{c.aiError ?? (aiConfigured() ? "Not screened yet: it runs a few seconds after the application arrives. Refresh, or press Re-screen." : "AI screening not configured (GEMINI_API_KEY is not set).")}</p>
          ) : (
            <div className="grid gap-5 md:grid-cols-[9rem_minmax(0,1fr)]">
              <div className="flex flex-col items-center gap-2">
                <span className={`grid h-28 w-28 place-items-center rounded-full border-[6px] text-4xl font-bold tabular-nums ${SCORE_RING[scoreTone(c.aiScore)]}`} aria-label={`Score ${c.aiScore} of 100`}>{c.aiScore}</span>
                {c.aiRecommendation && <Badge tone={REC_TONE[c.aiRecommendation as keyof typeof REC_TONE] ?? "neutral"}>{c.aiRecommendation === "shortlist" ? "Shortlist" : c.aiRecommendation === "review" ? "Review" : "Reject"}</Badge>}
              </div>
              <div className="space-y-4">
                <p className="text-sm leading-relaxed text-ink">{c.aiSummary}</p>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div><h3 className="mb-1 text-sm font-bold text-brand-green-text">Strengths</h3><ul className="list-disc space-y-1 pl-5 text-sm text-ink marker:text-brand-green">{c.aiStrengths.map((s, i) => <li key={i}>{s}</li>)}</ul></div>
                  <div><h3 className="mb-1 text-sm font-bold text-brand-red">Gaps</h3><ul className="list-disc space-y-1 pl-5 text-sm text-ink marker:text-brand-red">{c.aiGaps.map((s, i) => <li key={i}>{s}</li>)}</ul></div>
                </div>
                <p className="text-xs text-subtle">Screened {c.aiScreenedAt ? dateTimeIST(c.aiScreenedAt) : ""}. The score is advice for the recruiter: it never changes a candidate&apos;s stage by itself.{c.aiError ? ` Last re-screen failed: ${c.aiError}` : ""}</p>
              </div>
            </div>
          )}
        </section>
      )}

      {tab === "interviews" && (
        <section className="glass space-y-3 p-5">
          <h2 className="font-bold text-ink">Interviews</h2>
          {interviews.length === 0 ? <p className="text-sm text-subtle">No interviews yet. Use Schedule interview above.</p> : (
            <div className="table-wrap"><table>
              <thead><tr><th>Round</th><th>When</th><th>Interviewer</th><th>Status</th><th>Rating</th><th>Outcome</th><th className="text-right">Actions</th></tr></thead>
              <tbody>
                {interviews.map((i) => (
                  <tr key={i.id}>
                    <td className="font-semibold">{i.roundNumber}. {i.roundName}{i.feedback && <span className="block max-w-xs whitespace-pre-line text-xs font-normal text-muted">{i.feedback}</span>}</td>
                    <td className="text-sm"><span className="whitespace-nowrap">{dateTimeIST(i.scheduledAt)} · {i.durationMinutes} min</span>
                      <span className="mt-1 block"><MeetingBadge type={i.meetingType} joinLink={i.status === "scheduled" ? i.joinLink : null} location={i.location} /></span>
                      {i.googleEventLink && <a href={i.googleEventLink} target="_blank" rel="noopener noreferrer" className="mt-1 block text-xs text-primary underline">Google Calendar event ↗</a>}</td>
                    <td>{i.interviewerName}</td>
                    <td><Badge tone={i.status === "completed" ? "green" : i.status === "scheduled" ? "blue" : "red"}>{INTERVIEW_STATUS_LABEL[i.status]}</Badge></td>
                    <td>{i.rating ? "★".repeat(i.rating) : "–"}</td>
                    <td>{i.outcome ? <Badge tone={i.outcome === "pass" ? "green" : i.outcome === "fail" ? "red" : "amber"}>{i.outcome}</Badge> : "–"}</td>
                    <td><InterviewButtons iv={{ id: i.id, roundName: i.roundName, candidateName: c.name, status: i.status, hasFeedback: !!i.feedback }} candidate={{ id: c.id, name: c.name, jobTitle: c.jobTitle }} /></td>
                  </tr>
                ))}
              </tbody>
            </table></div>
          )}
        </section>
      )}

      {tab === "timeline" && (
        <section className="glass space-y-4 p-5">
          <h2 className="font-bold text-ink">Timeline</h2>
          <NoteForm id={c.id} />
          <ol className="space-y-3 border-l border-line pl-4">
            {timeline.map((a) => (
              <li key={a.id} className="relative text-sm">
                <span className="absolute -left-[1.32rem] top-1.5 h-2 w-2 rounded-full bg-primary" aria-hidden />
                <p className={a.kind === "note" ? "whitespace-pre-line rounded-[8px] bg-alt px-3 py-2 text-ink" : "text-ink"}>{a.message}</p>
                <p className="text-xs text-subtle">{dateTimeIST(a.createdAt)}{a.actorName ? ` · ${a.actorName}` : ""}</p>
              </li>
            ))}
            {timeline.length === 0 && <li className="text-sm text-subtle">Nothing yet.</li>}
          </ol>
        </section>
      )}
    </div>
  );
}
