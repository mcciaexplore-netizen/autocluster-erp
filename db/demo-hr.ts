/**
 * Demo data for the Attendance and Recruitment modules (and so for the link to HR Studio), for db:reset and db:seed in demo mode only.
 * Called from setUpDemoUsers (db/demo-users.ts) once the demo people exist. It touches ONLY the modules' own tables, and only the
 * rows about people and the recruitment pipeline: never the module settings, shifts, leave types or holidays, never anything real.
 *
 * What it puts in (so the demo is not empty and the link to HR Studio has something to show):
 *   - Attendance People: reporting managers. Sunita Joshi (the Manager role) manages the staff; the Admin is HR; the Board Member and
 *     Sunita report to HR. Designations and joining dates, so the Today board, People and the org chart read properly.
 *   - Attendance: the last five working days for everyone who can sign in (in the office, a late day here and there), a few check-ins
 *     today (when it is past mid-morning, India time), one approved leave (Amit, next week) and one pending leave (Neha, for Sunita to approve).
 *   - Recruitment: the department "Production", one open job "Production Engineer" with its application form (public token
 *     localdemo-production-engineer-form) and three candidates (new 78, shortlisted 86, screening 41).
 * Skipped quietly when the module tables are not in the database yet (the module's SQL has not been run).
 */
import { eq, inArray, sql } from "drizzle-orm";
import { addDays, istDay, istMinutes, istMoment, round2, weekday } from "../lib/attendance/time";
import type { DB } from "./client";
import * as A from "./schema-attendance";
import * as R from "./schema-recruitment";
import type { RecFormField } from "./schema-recruitment";

export const DEMO_APPLY_TOKEN = "localdemo-production-engineer-form";

/** Who reports to whom in the demo, and what they are called on the Today board. */
const PEOPLE: { name: string; designation: string; manager: string | null }[] = [
  { name: "Demo Admin", designation: "HR and Administration", manager: null },
  { name: "Sunita Joshi", designation: "Operations Manager", manager: null },
  { name: "Neha Kulkarni", designation: "Sales Executive", manager: "Sunita Joshi" },
  { name: "Vikram Shah", designation: "Accounts Executive", manager: "Sunita Joshi" },
  { name: "Meera Iyer", designation: "Production Planner", manager: "Sunita Joshi" },
  { name: "Amit Patil", designation: "Machine Operator", manager: "Sunita Joshi" },
  { name: "Rohan Deshpande", designation: "Machine Operator", manager: "Sunita Joshi" },
  { name: "Priya Shah", designation: "Test Operator", manager: "Sunita Joshi" },
  { name: "Sanjay More", designation: "Store Keeper", manager: "Sunita Joshi" },
  { name: "Board Member", designation: "Board Member", manager: null },
];

/** The last `n` Monday-to-Friday days before `today`, oldest first. (Holidays are HR's to set in Attendance; none are assumed.) */
export function lastWorkingDays(today: string, n: number): string[] {
  const out: string[] = [];
  for (let d = addDays(today, -1); out.length < n; d = addDays(d, -1)) if (weekday(d) >= 1 && weekday(d) <= 5) out.unshift(d);
  return out;
}
/** The first Monday-to-Friday day on or after `from`. */
export const workingDayOnOrAfter = (from: string) => {
  let d = from;
  while (weekday(d) === 0 || weekday(d) === 6) d = addDays(d, 1);
  return d;
};

export async function setUpDemoHr(db: DB, ids: Record<string, { id: string }>, opts: { now: Date; log?: (m: string) => void }) {
  const log = opts.log ?? (() => {});
  const present = (await db.execute<{ a: boolean; r: boolean }>(sql`select to_regclass('att_attendance') is not null as a, to_regclass('rec_jobs') is not null as r`)).rows[0];
  if (present?.a) await setUpDemoAttendance(db, ids, opts.now, log);
  else log("Attendance tables are not in this database yet: no Attendance demo data.");
  if (present?.r) await setUpDemoRecruitment(db, log);
  else log("Recruitment tables are not in this database yet: no Recruitment demo data.");
}

async function setUpDemoAttendance(db: DB, ids: Record<string, { id: string }>, now: Date, log: (m: string) => void) {
  // The old people-rows go (ids change on every reset); settings, shifts, leave types and holidays stay.
  for (const t of [A.attendance, A.leaveRequests, A.leaveBalances, A.leaveAdjustments, A.wfhRequests, A.earlyDepartures, A.regularizationRequests, A.compoffRequests, A.timeLogs, A.timesheets, A.wishes, A.pushSubscriptions, A.announcements, A.userProfiles]) {
    await db.delete(t);
  }
  await db.delete(A.hrNotifications);

  const today = istDay(now);
  const [shift] = await db.select().from(A.shifts).where(eq(A.shifts.isDefault, true));
  const types = await db.select().from(A.leaveTypes).where(inArray(A.leaveTypes.name, ["Casual Leave", "Sick Leave"]));
  const typeId = (name: string) => types.find((t) => t.name === name)?.id;
  const id = (name: string) => ids[name]?.id;
  const joined = `${Number(today.slice(0, 4)) - 1}-04-01`;

  await db.insert(A.userProfiles).values(
    PEOPLE.filter((p) => id(p.name)).map((p) => ({ userId: id(p.name), employmentType: "staff" as const, dateOfJoining: joined, designation: p.designation, reportingManagerId: p.manager ? id(p.manager) : null })),
  );

  // Leave first: a day someone is on approved leave has no punches.
  const monday = workingDayOnOrAfter(addDays(today, 7 - ((weekday(today) + 6) % 7))); // next Monday
  const amitLeave = { start: addDays(monday, 1), end: addDays(monday, 2) }; // Tue-Wed next week
  const nehaLeave = workingDayOnOrAfter(addDays(today, 3));
  const casual = typeId("Casual Leave");
  const sick = typeId("Sick Leave");
  const sunita = id("Sunita Joshi");
  if (casual && sick && sunita) {
    await db.insert(A.leaveRequests).values([
      { userId: id("Amit Patil"), leaveTypeId: casual, startDate: amitLeave.start, endDate: amitLeave.end, halfDay: "none", daysCount: 2, reason: "Family function out of town.", status: "approved", approverId: sunita, decidedBy: sunita, approvedAt: now, approverRemark: "Approved. Enjoy the break." },
      { userId: id("Neha Kulkarni"), leaveTypeId: sick, startDate: nehaLeave, endDate: nehaLeave, halfDay: "none", daysCount: 1, reason: "Dental appointment.", status: "pending", approverId: sunita },
    ]);
  }

  // The last five working days: in the office, in at about 10 (the General shift's grace is 45 minutes), out at about 17:30 to 18:15.
  const people = PEOPLE.filter((p) => id(p.name));
  const days = lastWorkingDays(today, 5);
  const rows: (typeof A.attendance.$inferInsert)[] = [];
  const shiftStartMin = 10 * 60;
  const punch = (userId: string, date: string, inMin: number, outMin: number | null, open = false) => {
    const checkIn = istMoment(date, inMin);
    const checkOut = outMin == null ? null : istMoment(date, outMin);
    const hours = checkOut ? round2((+checkOut - +checkIn) / 3_600_000) : null;
    const late = inMin > shiftStartMin + (shift?.graceMinutes ?? 45);
    rows.push({
      userId,
      date,
      shiftId: shift?.id,
      checkInTime: checkIn,
      checkOutTime: checkOut,
      checkInMethod: "ip",
      checkOutMethod: open ? null : "ip",
      checkInIp: "203.0.113.20",
      checkInPlace: "in_office",
      checkOutIp: open ? null : "203.0.113.20",
      checkOutPlace: open ? null : "in_office",
      isLate: late,
      isEarlyOut: false,
      hoursWorked: hours,
      deficitHours: hours != null && hours < 7.5 ? round2(7.5 - hours) : hours != null ? 0 : null,
      excessHours: hours != null && hours > 7.5 ? round2(hours - 7.5) : hours != null ? 0 : null,
      status: "present",
    });
  };
  people.forEach((p, i) => {
    const userId = id(p.name)!;
    days.forEach((date, d) => {
      const inMin = 9 * 60 + 50 + ((i * 7 + d * 11) % 25); // 09:50 to 10:14
      const lateDay = (i + d) % 9 === 4; // now and then, a late one
      const checkIn = lateDay ? 10 * 60 + 52 + ((i + d) % 6) : inMin;
      const checkOut = Math.max(checkIn + 7 * 60 + 35, 17 * 60 + 35 + ((i * 5 + d * 3) % 40)); // at least 7h35 later, 17:35 to 18:15
      punch(userId, date, checkIn, checkOut);
    });
  });
  // Today (only once it is past mid-morning in India, so the times are in the past): a few people are in and not out yet. The rest are left
  // for whoever tries the demo, who can check in themselves.
  const nowMin = istMinutes(now);
  if (weekday(today) >= 1 && weekday(today) <= 5 && nowMin >= 10 * 60 + 15) {
    ["Neha Kulkarni", "Vikram Shah", "Sanjay More"].forEach((name, k) => {
      const userId = id(name);
      if (userId) punch(userId, today, Math.min(9 * 60 + 52 + k * 4, nowMin - 5), null, true);
    });
  }
  await db.insert(A.attendance).values(rows);
  log(`Added Attendance demo data: ${people.length} people with managers, ${rows.length} days of punches, one approved and one pending leave.`);
}

async function setUpDemoRecruitment(db: DB, log: (m: string) => void) {
  // The demo's own hiring data: replaced, so a reset always gives the same three candidates (and none are left pointing at old people).
  await db.delete(R.recActivity);
  await db.delete(R.recOffers);
  await db.delete(R.recInterviews);
  await db.delete(R.recCandidates);
  await db.delete(R.recForms);
  await db.delete(R.recJobs);
  await db.delete(R.recDeptAdmins);
  await db.delete(R.recDepartments);
  await db.execute(sql`delete from hr_notifications where kind = 'recruitment'`);

  const [dept] = await db.insert(R.recDepartments).values({ name: "Production", description: "Plant and production lines" }).returning({ id: R.recDepartments.id });
  const [job] = await db
    .insert(R.recJobs)
    .values({ title: "Production Engineer", departmentId: dept.id, description: "Plan and run production lines.", requirements: "3+ years in manufacturing.", vacancies: 2, jobType: "full_time", status: "open", interviewRounds: 2, roundNames: ["HR round", "Technical round"] })
    .returning({ id: R.recJobs.id });
  const fields: RecFormField[] = [
    { id: "q1notice", type: "dropdown", label: "Notice period", options: ["Immediate", "30 days", "60 days", "90 days"], required: true },
    { id: "q2why", type: "long_text", label: "Why do you want to join us?", required: false },
  ];
  const [form] = await db.insert(R.recForms).values({ name: "Production Engineer application", jobId: job.id, fields, isActive: true, publicToken: DEMO_APPLY_TOKEN }).returning({ id: R.recForms.id });
  const people = [
    { name: "Aarav Joshi", email: "aarav@example.com", phone: "+91 98220 11111", years: 4, company: "Bharat Forge", score: 78, summary: "Relevant line-production experience.", rec: "Shortlist", status: "new" as const },
    { name: "Neha Rane", email: "neha@example.com", phone: "+91 98220 22222", years: 6, company: "Tata Motors", score: 86, summary: "Strong plant background.", rec: "Interview", status: "shortlisted" as const },
    { name: "Vikram Shah", email: "vikram@example.com", phone: "+91 98220 33333", years: 1, company: "Fresher", score: 41, summary: "Limited experience for the role.", rec: "Hold", status: "screening" as const },
  ];
  await db.insert(R.recCandidates).values(
    people.map((p) => ({ name: p.name, email: p.email, phone: p.phone, experienceYears: p.years, currentCompany: p.company, formId: form.id, jobId: job.id, departmentId: dept.id, aiScore: p.score, aiSummary: p.summary, aiRecommendation: p.rec, status: p.status })),
  );
  log("Added Recruitment demo data: the Production Engineer job, its form and three candidates.");
}
