import { notFound } from "next/navigation";
import { JobForm } from "@/components/recruitment/JobForm";
import { JobStatusBadge, PageTitle } from "@/components/recruitment/ui";
import { requireRecruiter, UUID_RE } from "@/lib/recruitment/dal";
import { listDepartments } from "@/lib/recruitment/departments";
import { listForms } from "@/lib/recruitment/forms";
import { getJob } from "@/lib/recruitment/jobs";
import { getRoundNames } from "@/lib/recruitment/settings";
import { jobsScope } from "@/lib/recruitment/scope";

export const instant = false;
export const metadata = { title: "Edit job · Recruitment Admin" };

export default async function EditJob({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireRecruiter();
  const { id } = await params;
  if (!UUID_RE.test(id)) notFound();
  const job = await getJob(id);
  if (!job || (!user.global && !user.departmentIds.includes(job.departmentId))) notFound();
  const [departments, forms, templates] = await Promise.all([listDepartments({ ids: user.departmentIds }), listForms(jobsScope(user)), getRoundNames()]);
  return (
    <div className="page-enter space-y-5">
      <PageTitle title={job.title} subtitle={<span className="flex items-center gap-2">{job.department} <JobStatusBadge status={job.status} /> · {job.applicants} applicants</span>} />
      <JobForm id={job.id} departments={departments} forms={forms.filter((f) => f.isActive || f.id === job.formId).map((f) => ({ id: f.id, name: f.name, jobTitle: f.jobId === job.id ? null : f.jobTitle }))} templates={templates}
        initial={{ title: job.title, departmentId: job.departmentId, jobType: job.jobType, vacancies: job.vacancies, interviewRounds: job.interviewRounds, roundNames: job.roundNames,
          description: job.description, requirements: job.requirements, status: job.status, formId: job.formId ?? "" }} />
    </div>
  );
}
