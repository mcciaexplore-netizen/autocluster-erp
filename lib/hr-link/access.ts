import "server-only";
import { assertAdmin } from "@/lib/attendance/dal";
import { assertRecruiter } from "@/lib/recruitment/dal";
import type { ErpLinks } from "./types";

export type { ErpLinks };

/**
 * Which ERP1 modules HR Studio may draw a tab for, for the signed-in person. It only decides whether a tab is DRAWN: the pages behind the
 * tabs (/recruitment/admin, /attendance/admin) check the person again themselves, with the same checks as a direct visit, so a tab that
 * is shown by mistake still opens to the module's own "no access" page, and a person the checks refuse never gets a tab.
 *
 *   recruitment:     the module's own recruiter rule (lib/recruitment/dal.ts assertRecruiter): Recruitment Admin (HR) or the ERP Admin for
 *                    every department, or "Use Recruitment" together with at least one department they manage (Recruitment > Settings).
 *                    "Use Recruitment" with no department opens nothing there, so it draws no tab either.
 *   attendanceAdmin: the module's own admin rule (lib/attendance/dal.ts assertAdmin): Attendance Admin (HR) or the ERP Admin.
 *   hub:             the "ERP modules" overview (app/(app)/hr-hub): the same rule as attendanceAdmin.
 */
export async function erpLinks(): Promise<ErpLinks> {
  const yes = (check: () => Promise<unknown>) => check().then(() => true, () => false);
  const [recruitment, attendanceAdmin] = await Promise.all([yes(assertRecruiter), yes(assertAdmin)]);
  // The overview of all modules is for the same people as the Attendance admin screens: HR and the ERP Admin.
  return { recruitment, attendanceAdmin, hub: attendanceAdmin };
}
