import { redirect } from "next/navigation";

/** The Maintenance overview comes in a later step; until then the machine list is the front page. */
export const instant = false;

export default function MaintenancePage() {
  redirect("/maintenance/machines");
}
