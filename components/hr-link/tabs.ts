import { CalendarCheck, LayoutGrid } from "lucide-react";
import type { ComponentType } from "react";
import type { ErpLinks } from "@/lib/hr-link/types";

/**
 * HR Studio's tab bar with the ERP1 pages it shows in a frame (see embed.ts). HR Studio's own Recruitment tab is switched off
 * (components/hrstudio/features.ts): ACDRI's applications stay in Job openings, and there is no Recruitment module in this version.
 *   attendanceadmin:   the Attendance admin screens (/attendance/admin: Today, approvals, reports) for HR and the ERP Admin.
 *   erpmodules:        the overview of every ERP1 module next to HR Studio's people (/hr-hub), for HR and the ERP Admin. It goes first among the added tabs.
 * Whether a tab is drawn follows the ERP1 permissions only (lib/hr-link/access.ts); the page inside checks them again.
 */
export const ATTENDANCE_TAB = "attendanceadmin";
export const ATTENDANCE_SRC = "/attendance/admin";
export const HUB_TAB = "erpmodules";
export const HUB_SRC = "/hr-hub";

type Item = { id: string; label: string; icon: ComponentType<{ size?: number }>; staff: boolean };

export function withErpTabs(allowed: Item[], links: ErpLinks | null): Item[] {
  let items = allowed;
  if (links?.hub) items = [...items, { id: HUB_TAB, label: "ERP modules", icon: LayoutGrid, staff: true }];
  if (links?.attendanceAdmin) items = [...items, { id: ATTENDANCE_TAB, label: "Attendance admin", icon: CalendarCheck, staff: true }];
  return items;
}
