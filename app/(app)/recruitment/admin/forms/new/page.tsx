import { FormBuilder } from "@/components/recruitment/FormBuilder";
import { PageTitle } from "@/components/recruitment/ui";
import { requireRecruiter } from "@/lib/recruitment/dal";
import { listJobs } from "@/lib/recruitment/jobs";
import { jobsScope } from "@/lib/recruitment/scope";

export const instant = false;
export const metadata = { title: "Create form · Recruitment Admin" };

export default async function NewForm({ searchParams }: { searchParams: Promise<{ job?: string }> }) {
  const user = await requireRecruiter();
  const jobs = await listJobs({ scope: jobsScope(user) });
  const job = (await searchParams).job ?? "";
  return (
    <div className="page-enter space-y-5">
      <PageTitle title="Create form" />
      <FormBuilder id={null} publicUrl={null} jobs={jobs.filter((j) => j.status !== "closed").map((j) => ({ id: j.id, title: j.title }))}
        initial={{ name: "", jobId: jobs.some((j) => j.id === job) ? job : "", isActive: true, fields: [] }} />
    </div>
  );
}
