import { JobForm } from "@/components/recruitment/JobForm";
import { PageTitle } from "@/components/recruitment/ui";
import { requireRecruiter } from "@/lib/recruitment/dal";
import { listDepartments } from "@/lib/recruitment/departments";
import { listForms } from "@/lib/recruitment/forms";
import { getRoundNames } from "@/lib/recruitment/settings";
import { jobsScope } from "@/lib/recruitment/scope";

export const instant = false;
export const metadata = { title: "Create job · Recruitment Admin" };

export default async function NewJob() {
  const user = await requireRecruiter();
  const [departments, forms, templates] = await Promise.all([listDepartments({ ids: user.departmentIds, activeOnly: true }), listForms(jobsScope(user)), getRoundNames()]);
  return (
    <div className="page-enter space-y-5">
      <PageTitle title="Create job" />
      <JobForm id={null} departments={departments} forms={forms.filter((f) => f.isActive).map((f) => ({ id: f.id, name: f.name, jobTitle: f.jobTitle }))} templates={templates}
        initial={{ title: "", departmentId: departments.length === 1 ? departments[0].id : "", jobType: "full_time", vacancies: 1, interviewRounds: 1, roundNames: [], description: "", requirements: "", status: "draft", formId: "" }} />
    </div>
  );
}
