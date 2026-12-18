import { Briefcase, CalendarCheck, LayoutGrid } from "lucide-react";
import type { ComponentType } from "react";
import type { ErpLinks } from "@/lib/hr-link/types";
import { HIDE_NATIVE_RECRUITMENT } from "./config";

/**
 * HR Studio's tab bar with the two ERP1 modules it shows in a frame (see embed.ts):
 *   recruitmentmodule: the Recruitment module (/recruitment/admin). It takes the place of HR Studio's native Recruitment tab (HIDE_NATIVE_RECRUITMENT),
 *                      for whoever the module's own rule lets in, even where HR Studio's own level would not have shown Recruitment.
 *   attendanceadmin:   the Attendance admin screens (/attendance/admin: Today, approvals, reports) for HR and the ERP Admin.
 *   erpmodules:        the overview of every ERP1 module next to HR Studio's people (/hr-hub), for HR and the ERP Admin. It goes first among the added tabs.
 * Whether a tab is drawn follows the ERP1 permissions only (lib/hr-link/access.ts); the page inside checks them again.
 */
export const RECRUITMENT_TAB = "recruitmentmodule";
export const ATTENDANCE_TAB = "attendanceadmin";
export const RECRUITMENT_SRC = "/recruitment/admin";
export const ATTENDANCE_SRC = "/attendance/admin";
export const HUB_TAB = "erpmodules";
export const HUB_SRC = "/hr-hub";

type Item = { id: string; label: string; icon: ComponentType<{ size?: number }>; staff: boolean };

export function withErpTabs(allowed: Item[], links: ErpLinks | null): Item[] {
  let items = HIDE_NATIVE_RECRUITMENT ? allowed.filter((item) => item.id !== "recruitment") : allowed;
  if (links?.hub) items = [...items, { id: HUB_TAB, label: "ERP modules", icon: LayoutGrid, staff: true }];
  if (links?.recruitment) items = [...items, { id: RECRUITMENT_TAB, label: HIDE_NATIVE_RECRUITMENT ? "Recruitment" : "Recruitment module", icon: Briefcase, staff: true }];
  if (links?.attendanceAdmin) items = [...items, { id: ATTENDANCE_TAB, label: "Attendance admin", icon: CalendarCheck, staff: true }];
  return items;
}
