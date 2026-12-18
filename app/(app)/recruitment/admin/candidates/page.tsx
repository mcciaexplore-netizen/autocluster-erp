import { CandidatesView } from "@/components/recruitment/CandidatesView";
import { PageTitle } from "@/components/recruitment/ui";
import { listCandidates } from "@/lib/recruitment/candidates";
import { requireRecruiter } from "@/lib/recruitment/dal";
import { listJobs } from "@/lib/recruitment/jobs";
import { REC_STAGES, STAGE_LABEL } from "@/lib/recruitment/rec.manifest";
import { candidatesScope, jobsScope } from "@/lib/recruitment/scope";

export const instant = false;
export const metadata = { title: "Candidates · Recruitment Admin" };
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
const UUID = /^[0-9a-f-]{36}$/i;

/** Candidates in the recruiter's departments: filter by job, status, AI score and date; search by name or email; export as CSV. */
export default async function Candidates({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireRecruiter();
  const sp = await searchParams;
  const f = { job: one(sp.job), status: one(sp.status), score: one(sp.score), from: one(sp.from), to: one(sp.to), q: one(sp.q) };
  const score = ["high", "mid", "low", "none"].includes(f.score) ? (f.score as "high" | "mid" | "low" | "none") : undefined;
  const [rows, jobs] = await Promise.all([
    listCandidates({ scope: candidatesScope(user), jobId: UUID.test(f.job) ? f.job : undefined, status: (REC_STAGES as readonly string[]).includes(f.status) ? f.status : undefined, score, from: f.from, to: f.to, q: f.q }),
    listJobs({ scope: jobsScope(user) }),
  ]);
  const qs = new URLSearchParams(Object.entries(f).filter(([, v]) => v)).toString();
  return (
    <div className="page-enter space-y-5">
      <PageTitle title="Candidates" subtitle={`${rows.length} ${rows.length === 1 ? "candidate" : "candidates"}${rows.length >= 1000 ? " (the latest 1,000; narrow the filters)" : ""}`}
        actions={<a className="btn btn-ghost btn-sm" href={`/api/recruitment/candidates/export${qs ? `?${qs}` : ""}`}>Export CSV</a>} />
      <form className="glass flex flex-wrap items-end gap-3 p-4" role="search">
        <label className="min-w-44 flex-1"><span className="label-xs mb-1 block">Search</span><input className="input" name="q" defaultValue={f.q} placeholder="Name or email" /></label>
        <label><span className="label-xs mb-1 block">Job</span><select className="input max-w-56" name="job" defaultValue={f.job}><option value="">All jobs</option>{jobs.map((j) => <option key={j.id} value={j.id}>{j.title}</option>)}</select></label>
        <label><span className="label-xs mb-1 block">Status</span><select className="input" name="status" defaultValue={f.status}><option value="">All</option>{REC_STAGES.map((s) => <option key={s} value={s}>{STAGE_LABEL[s]}</option>)}</select></label>
        <label><span className="label-xs mb-1 block">AI score</span><select className="input" name="score" defaultValue={f.score}><option value="">Any</option><option value="high">Above 70</option><option value="mid">40 to 70</option><option value="low">Below 40</option><option value="none">Not screened</option></select></label>
        <label><span className="label-xs mb-1 block">Applied from</span><input className="input" type="date" name="from" defaultValue={f.from} /></label>
        <label><span className="label-xs mb-1 block">to</span><input className="input" type="date" name="to" defaultValue={f.to} /></label>
        <button className="btn btn-primary btn-sm">Filter</button>
      </form>
      <CandidatesView rows={rows.map((r) => ({ id: r.id, name: r.name, email: r.email, jobTitle: r.jobTitle, department: r.department, createdAt: r.createdAt.toISOString(), aiScore: r.aiScore, status: r.status, isInternal: r.isInternal }))} />
    </div>
  );
}
