import { ApplyForm } from "@/components/recruitment/ApplyForm";
import { Badge, JobTypeBadge } from "@/components/recruitment/ui";
import { startPublicExtraUpload, startPublicUpload, submitPublicApplication } from "@/lib/recruitment/actions/apply";
import { formByToken, openJobsForForm } from "@/lib/recruitment/forms";
import { orgName } from "@/lib/recruitment/host-adapter";
import { getJob } from "@/lib/recruitment/jobs";

export const instant = false;
export const metadata = { title: "Apply · Careers", robots: { index: false } };

/** The public application form (no sign-in: the link is the key). A form linked to a job applies to it; otherwise the applicant picks an open job. */
export default async function ApplyPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const org = await orgName();
  const form = await formByToken(token);
  const job = form?.jobId ? await getJob(form.jobId) : null;
  const closed = !form || !form.isActive || (form.jobId && job?.status !== "open");
  if (closed) {
    return (
      <div className="glass px-6 py-12 text-center">
        <h1 className="text-xl font-bold text-ink">Applications are closed</h1>
        <p className="mt-2 text-sm text-muted">This application form is not taking applications right now. Thank you for your interest in {org}.</p>
      </div>
    );
  }
  const jobs = form.jobId ? undefined : await openJobsForForm();
  return (
    <div className="space-y-5">
      <div className="space-y-2">
        <p className="text-xs font-bold uppercase tracking-widest text-subtle">{org}</p>
        <h1 className="text-2xl font-bold text-ink">{job ? job.title : form.name}</h1>
        {job && <div className="flex flex-wrap gap-2"><Badge>{job.department}</Badge><JobTypeBadge type={job.jobType} /></div>}
      </div>
      {job?.description && <details className="glass p-4 text-sm"><summary className="cursor-pointer font-semibold text-ink">About the role</summary><p className="mt-3 whitespace-pre-line text-ink">{job.description}</p>{job.requirements && <><p className="mt-3 font-semibold text-ink">Requirements</p><p className="mt-1 whitespace-pre-line text-ink">{job.requirements}</p></>}</details>}
      {jobs && jobs.length === 0 ? (
        <p className="glass p-6 text-center text-sm text-muted">There are no open positions right now.</p>
      ) : (
        <ApplyForm token={token} org={org} fields={form.fields} jobs={jobs} upload={startPublicUpload.bind(null, token)} extraUpload={startPublicExtraUpload.bind(null, token)} submit={submitPublicApplication.bind(null, token)} />
      )}
    </div>
  );
}
