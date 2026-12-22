/**
 * Maintenance: calibration overdue or due soon, open breakdowns and other requests, and contracts ending soon. It reads Maintenance's own
 * loaders, so what a person sees here is what Maintenance shows them; a contract's amount is never shown on the dashboard.
 */
import "server-only";
import { getAmcList, getCalibrationDue, getRequestList } from "@/lib/maintenance-data";
import type { DashboardCard } from "../types";

export const maintenanceCard: DashboardCard = {
  key: "maintenance",
  module: "maintenance",
  title: "Maintenance and calibration",
  description: "Machines that need calibration, open breakdowns and service requests, and contracts about to end.",
  needs: ["maintenance.view"],
  byDepartment: true,
  usesRange: false,
  async load({ depts }) {
    const [due, reqs, amcs] = await Promise.all([getCalibrationDue(), getRequestList(), depts ? Promise.resolve(null) : getAmcList()]);
    const mineRows = due.rows.filter((r) => !depts || depts.includes(r.deptCode));
    const overdue = mineRows.filter((r) => r.cal.state === "OVERDUE").length;
    const dueSoon = mineRows.filter((r) => r.cal.state === "DUE_SOON").length;
    const open = reqs.rows.filter((r) => r.status === "OPEN" || r.status === "IN_PROGRESS");
    const breakdowns = open.filter((r) => r.kind === "BREAKDOWN");
    const down = open.filter((r) => r.machineDown).length;
    const stats = [
      { label: "Calibration overdue", value: String(overdue), tone: overdue ? ("late" as const) : undefined, href: "/maintenance/calibration" },
      { label: "Calibration due soon", value: String(dueSoon), tone: dueSoon ? ("warn" as const) : undefined, href: "/maintenance/calibration" },
      { label: "Open breakdowns", value: String(breakdowns.length), tone: breakdowns.length ? ("late" as const) : undefined, note: down ? `${down} machine${down === 1 ? " is" : "s are"} down` : undefined, href: "/maintenance/requests" },
      { label: "Other open requests", value: String(open.length - breakdowns.length), href: "/maintenance/requests" },
      ...(amcs ? [{ label: "Contracts ending soon", value: String(amcs.counts.endingSoon), tone: amcs.counts.endingSoon ? ("warn" as const) : undefined, href: "/maintenance/amcs" }] : []),
    ];
    return {
      stats,
      notes: depts ? ["You see the machines and requests of your own departments."] : undefined,
    };
  },
};
