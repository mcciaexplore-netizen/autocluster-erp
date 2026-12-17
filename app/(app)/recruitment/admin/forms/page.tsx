import Link from "next/link";
import { FormsTable } from "@/components/recruitment/FormsTable";
import { PageTitle } from "@/components/recruitment/ui";
import { requireRecruiter } from "@/lib/recruitment/dal";
import { listForms } from "@/lib/recruitment/forms";
import { siteUrl } from "@/lib/recruitment/host-adapter";
import { jobsScope } from "@/lib/recruitment/scope";

export const instant = false;
export const metadata = { title: "Forms · Recruitment Admin" };

/** Application forms: each has a public link (/apply/<token>) to share; anyone can apply through it without signing in. */
export default async function Forms() {
  const user = await requireRecruiter();
  const forms = await listForms(jobsScope(user));
  const base = siteUrl(); // empty when APP_URL is not set: the links are then relative (the App Hub fell back to its own address)
  return (
    <div className="page-enter space-y-5">
      <PageTitle title="Forms" subtitle="Share a form's public link on job portals, social media or email. Anyone can apply through it without signing in." actions={<Link href="/recruitment/admin/forms/new" className="btn btn-primary btn-sm">Create form</Link>} />
      <FormsTable forms={forms.map((f) => ({ id: f.id, name: f.name, jobTitle: f.jobTitle, submissions: f.submissions, url: `${base}/apply/${f.publicToken}`, isActive: f.isActive }))} />
    </div>
  );
}
