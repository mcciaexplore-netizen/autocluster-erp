import { SettingsView } from "@/components/recruitment/SettingsView";
import { PageTitle } from "@/components/recruitment/ui";
import { requireGlobal } from "@/lib/recruitment/dal";
import { listDepartments, listRecruiters } from "@/lib/recruitment/departments";
import { EMAIL_KEYS, EMAIL_LABEL, getEmailTemplates, getRoundNames } from "@/lib/recruitment/settings";

export const instant = false;
export const metadata = { title: "Settings · Recruitment Admin" };

/** Departments, department managers, interview round names and candidate email templates. HR Admin (and the Support / Super Admin) only. */
export default async function Settings() {
  await requireGlobal();
  const [departments, recruiters, rounds, emails] = await Promise.all([listDepartments(), listRecruiters(), getRoundNames(), getEmailTemplates()]);
  return (
    <div className="page-enter space-y-5">
      <PageTitle title="Settings" />
      <SettingsView departments={departments} recruiters={recruiters} rounds={rounds} emails={EMAIL_KEYS.map((k) => ({ key: k, label: EMAIL_LABEL[k], ...emails[k] }))} />
    </div>
  );
}
