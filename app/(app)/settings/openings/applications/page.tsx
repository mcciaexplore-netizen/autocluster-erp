import { redirect } from "next/navigation";

/** The old Job applications list: the applications are in HR > Recruitment's pipeline now (Issue #92). Old links and emails land there. */
export default function ApplicationsPage() {
  redirect("/hr/recruitment");
}
