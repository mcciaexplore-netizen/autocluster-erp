import { redirect } from "next/navigation";

/** The import page's first address: it lives at /settings/approvals/import now. */
export default function Page() {
  redirect("/settings/approvals/import");
}
