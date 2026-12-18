import { notFound } from "next/navigation";
import { FormBuilder } from "@/components/recruitment/FormBuilder";
import { PageTitle } from "@/components/recruitment/ui";
import { requireRecruiter, UUID_RE } from "@/lib/recruitment/dal";
import { getForm } from "@/lib/recruitment/forms";
import { siteUrl } from "@/lib/recruitment/host-adapter";
import { listJobs } from "@/lib/recruitment/jobs";
import { jobsScope } from "@/lib/recruitment/scope";

export const instant = false;
export const metadata = { title: "Form · Recruitment Admin" };

export default async function EditForm({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireRecruiter();
  const { id } = await params;
  if (!UUID_RE.test(id)) notFound();
  const form = await getForm(id);
  if (!form || (form.departmentId && !user.global && !user.departmentIds.includes(form.departmentId))) notFound();
  const jobs = await listJobs({ scope: jobsScope(user) });
  return (
    <div className="page-enter space-y-5">
      <PageTitle title={form.name} subtitle={`${form.submissions} ${form.submissions === 1 ? "submission" : "submissions"}`} />
      <FormBuilder id={form.id} publicUrl={`${siteUrl()}/apply/${form.publicToken}`}
        jobs={jobs.filter((j) => j.status !== "closed" || j.id === form.jobId).map((j) => ({ id: j.id, title: j.title }))}
        initial={{ name: form.name, jobId: form.jobId ?? "", isActive: form.isActive, fields: form.fields }} />
    </div>
  );
}
