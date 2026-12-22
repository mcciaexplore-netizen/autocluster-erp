import "server-only";
import { assertAdmin } from "@/lib/attendance/dal";
import { can } from "@/lib/auth/can";
import { getCurrentUser } from "@/lib/auth/current-user";
import { moduleOn } from "@/lib/module-switches";
import { openPositionsCount } from "@/lib/recruitment-data";
import type { ErpLinks } from "./types";

export type { ErpLinks };

/**
 * Which ERP1 modules HR Studio may draw a tab for, for the signed-in person. It only decides whether a tab is DRAWN: the pages behind the
 * tabs (/attendance/admin, /hr-hub) check the person again themselves, with the same checks as a direct visit, so a tab that
 * is shown by mistake still opens to the module's own "no access" page, and a person the checks refuse never gets a tab.
 *
 *   attendanceAdmin: the module's own admin rule (lib/attendance/dal.ts assertAdmin): Attendance Admin (HR) or the ERP Admin.
 *   hub:             the "ERP modules" overview (app/(app)/hr-hub): the same rule as attendanceAdmin.
 *   recruitment:     HR > Recruitment (app/(app)/hr/recruitment, Issue #92): job applications' own right (careers.applications: HR and
 *                    Admin), while Job openings is on in Settings > Modules.
 */
export async function erpLinks(): Promise<ErpLinks> {
  const yes = (check: () => Promise<unknown>) => check().then(() => true, () => false);
  const attendanceAdmin = await yes(assertAdmin);
  // The overview of all modules is for the same people as the Attendance admin screens: HR and the ERP Admin.
  const me = await getCurrentUser();
  const recruitment = !!me && !me.floor && can(me, "careers.applications") && (await moduleOn("openings"));
  return { attendanceAdmin, hub: attendanceAdmin, recruitment, openPositions: recruitment ? await openPositionsCount() : null };
}
