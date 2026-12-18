import Link from "next/link";
import { JobsTable } from "@/components/recruitment/JobsTable";
import { PageTitle } from "@/components/recruitment/ui";
import { requireRecruiter } from "@/lib/recruitment/dal";
import { listDepartments } from "@/lib/recruitment/departments";
import { listJobs } from "@/lib/recruitment/jobs";
import { JOB_STATUS_LABEL, REC_JOB_STATUSES } from "@/lib/recruitment/rec.manifest";
import { jobsScope } from "@/lib/recruitment/scope";

export const instant = false;
export const metadata = { title: "Jobs · Recruitment Admin" };
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

/** Jobs in the recruiter's departments, filtered by department and status. */
export default async function AdminJobs({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireRecruiter();
  const sp = await searchParams;
  const f = { dept: one(sp.dept), status: one(sp.status) };
  const [jobs, departments] = await Promise.all([
    listJobs({ scope: jobsScope(user), departmentId: /^[0-9a-f-]{36}$/i.test(f.dept) ? f.dept : undefined, status: (REC_JOB_STATUSES as readonly string[]).includes(f.status) ? f.status : undefined }),
    listDepartments({ ids: user.departmentIds }),
  ]);
  return (
    <div className="page-enter space-y-5">
      <PageTitle title="Jobs" subtitle={`${jobs.length} ${jobs.length === 1 ? "job" : "jobs"}`} actions={<Link href="/recruitment/admin/jobs/new" className="btn btn-primary btn-sm">Create job</Link>} />
      <form className="glass flex flex-wrap items-end gap-3 p-4">
        <label><span className="label-xs mb-1 block">Department</span>
          <select className="input" name="dept" defaultValue={f.dept}><option value="">All</option>{departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label>
        <label><span className="label-xs mb-1 block">Status</span>
          <select className="input" name="status" defaultValue={f.status}><option value="">All</option>{REC_JOB_STATUSES.map((s) => <option key={s} value={s}>{JOB_STATUS_LABEL[s]}</option>)}</select></label>
        <button className="btn btn-primary btn-sm">Filter</button>
      </form>
      <JobsTable jobs={jobs.map((j) => ({ id: j.id, title: j.title, department: j.department, jobType: j.jobType, vacancies: j.vacancies, applicants: j.applicants, status: j.status }))} />
    </div>
  );
}
