import type { SkipReason } from "./rules";

export type SyncState = "created" | "updated" | "removed" | "unchanged" | "skipped" | "not-complete" | "not-approved";

export interface Outcome {
  kind: "attendance" | "leave";
  /** att_attendance.id or att_leave_requests.id */
  sourceId: string;
  personId: string;
  personName: string;
  /** The day, or the first day of the leave. */
  date: string;
  state: SyncState;
  reason?: SkipReason;
  detail?: string;
  /** The HR Studio record that was written (or found). */
  hrRecordId?: string;
}

export interface PushOptions {
  /** Write the Activity log line for each skipped item (default true). The script writes one summary line instead. */
  trace?: boolean;
  /** Do every check but save nothing. */
  dryRun?: boolean;
}

/** Which ERP1 modules HR Studio may draw a tab for (lib/hr-link/access.ts decides; the tab bar only asks). */
export interface ErpLinks {
  attendanceAdmin: boolean;
  /** The "ERP modules" tab (the overview of what every module knows about HR Studio's people): the same door as Attendance Admin (HR and the ERP Admin). */
  hub: boolean;
  /** The Recruitment tab (HR > Recruitment, /hr/recruitment): the people who may see job applications (careers.applications: HR and Admin). Issue #92. */
  recruitment: boolean;
  /** For HR Studio's Overview card "Open positions": open job openings (null for people without the Recruitment tab). */
  openPositions: number | null;
}
