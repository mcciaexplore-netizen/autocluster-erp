import { redirect } from "next/navigation";
import { requireRecruiter } from "@/lib/recruitment/dal";

export const instant = false;

/** /recruitment opens the dashboard (anyone else gets the ERP's no-access page from requireRecruiter). */
export default async function RecruitmentHome() {
  await requireRecruiter();
  redirect("/recruitment/admin");
}
