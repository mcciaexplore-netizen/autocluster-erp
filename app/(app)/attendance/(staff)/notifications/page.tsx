import { redirect } from "next/navigation";

export const instant = false;

/** The notices moved to a page of their own, for every module (Issue #125). Kept for old links. */
export default function NotificationsPage() {
  redirect("/notices");
}
