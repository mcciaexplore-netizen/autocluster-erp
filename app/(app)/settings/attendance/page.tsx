import "@/components/attendance/attendance-theme.css";
import "../../attendance/attendance.css";
import type { Metadata } from "next";
import { AreaGate } from "@/components/auth/area-gate";
import { PageHeader } from "@/components/common/page-header";
import { SettingsView } from "@/components/attendance/admin/SettingsView";
import { ConfirmProvider } from "@/components/attendance/host/ConfirmDialog";
import { Toaster } from "@/components/attendance/host/Toast";
import { requireAdmin } from "@/lib/attendance/dal";
import { getSettings, listShifts } from "@/lib/attendance/config";
import { holidaysOfYear, listLeaveTypes } from "@/lib/attendance/leave";
import { istDay } from "@/lib/attendance/time";

/** Checks who is signed in and what they may see (forbidden() otherwise), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Attendance set-up" };

type Search = Promise<Record<string, string | string[] | undefined>>;

/** The Attendance set-up screens, in the order they are used. Each saves by itself. */
async function Setup({ searchParams }: { searchParams: Search }) {
  await requireAdmin();
  const sp = await searchParams;
  const thisYear = Number(istDay().slice(0, 4));
  const y = Number(Array.isArray(sp.year) ? sp.year[0] : sp.year);
  const year = Number.isInteger(y) && Math.abs(y - thisYear) <= 5 ? y : thisYear;
  const [settings, shifts, types, hols] = await Promise.all([getSettings(), listShifts(), listLeaveTypes(false), holidaysOfYear(year)]);
  // .att-root: Attendance's own look is scoped to this one element, so nothing here changes the rest of Settings.
  return (
    <div className="att-root">
      <Toaster>
        <ConfirmProvider>
          <SettingsView settings={settings} shifts={shifts} leaveTypes={types} holidays={hols} year={year} />
        </ConfirmProvider>
      </Toaster>
    </div>
  );
}

/**
 * Settings > Attendance: shifts, leave types, holidays, the office location and network, the biometric device (yes or no) and the rules.
 * Daily Attendance work stays under Attendance in the menu; people who run it as HR need attendance.admin.
 */
export default function AttendanceSetupPage({ searchParams }: { searchParams: Search }) {
  return (
    <AreaGate perm="attendance.admin" area="the Attendance set-up">
      <PageHeader title="Attendance set-up" description="Shifts, leave types, holidays, the office location, the biometric device and the rules." />
      <Setup searchParams={searchParams} />
    </AreaGate>
  );
}
