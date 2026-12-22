import { CalendarCheck, LayoutGrid } from "lucide-react";
import type { ComponentType } from "react";
import type { ErpLinks } from "@/lib/hr-link/types";

/**
 * HR Studio's tab bar with the ERP1 pages it shows in a frame (see embed.ts).
 *   recruitment:       HR > Recruitment (/hr/recruitment, Issue #92): the one list of job openings (the website's Careers page reads it) and
 *                      the applicant pipeline, for HR and the ERP Admin. It takes the place of HR Studio's own Recruitment screen, in the
 *                      same spot in the tab bar, and is drawn only for people with the right (links.recruitment).
 *   attendanceadmin:   the Attendance admin screens (/attendance/admin: Today, approvals, reports) for HR and the ERP Admin.
 *   erpmodules:        the overview of every ERP1 module next to HR Studio's people (/hr-hub), for HR and the ERP Admin. It goes first among the added tabs.
 * Whether a tab is drawn follows the ERP1 permissions only (lib/hr-link/access.ts); the page inside checks them again.
 */
export const ATTENDANCE_TAB = "attendanceadmin";
export const ATTENDANCE_SRC = "/attendance/admin";
export const HUB_TAB = "erpmodules";
export const HUB_SRC = "/hr-hub";
export const RECRUITMENT_TAB = "recruitment";
export const RECRUITMENT_SRC = "/hr/recruitment";

type Item = { id: string; label: string; icon: ComponentType<{ size?: number }>; staff: boolean };

export function withErpTabs(allowed: Item[], links: ErpLinks | null): Item[] {
  // HR Studio's own Recruitment item stays in its place in the bar, but only for people the ERP gives Recruitment to.
  let items = allowed.filter((item) => item.id !== RECRUITMENT_TAB || !!links?.recruitment);
  if (links?.hub) items = [...items, { id: HUB_TAB, label: "ERP modules", icon: LayoutGrid, staff: true }];
  if (links?.attendanceAdmin) items = [...items, { id: ATTENDANCE_TAB, label: "Attendance admin", icon: CalendarCheck, staff: true }];
  return items;
}
