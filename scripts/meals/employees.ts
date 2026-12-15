/**
 * Employees from the meal app, added to the ERP as people WITHOUT sign-in (so they become HR Studio employees through the
 * directory sync, and an admin can give them a sign-in later in Settings > Users). The ERP never connects to the meal app's
 * database: the meal app's server runs scripts/meals/export-employees.sql (read-only, its existing login) into a JSON-lines
 * file, which parseMealExport reads here (scripts/meals/import-employees.ts fetches it from a path or s3://).
 *
 * It writes nothing itself: people go through the onboarding import's Staff path (Can sign in = No) and new departments
 * through its Departments path (scripts/onboarding/importer.ts importOnboardingRows), with the same checks and writers.
 *
 *  - Left out: employees removed in the meal app (employee_archives) or not active.
 *  - Matched by email (case-insensitive). No email, an email that doesn't look right, or the same email on several active
 *    employees: reported, not imported. Someone whose email is already in the ERP is left exactly as they are (never
 *    downgraded to "no sign-in"), so running it twice changes nothing.
 *  - Departments matched by name (case and spaces ignored) against the ERP's; a missing one is created as an OFFICE department
 *    (not a lab) with a short code made from its name, unique in the ERP.
 *  - Role: Operator, the default role with the fewest permissions (and they can't sign in anyway).
 * Plain module (no Next.js).
 */
import type { DB } from "../../db/client";
import * as s from "../../db/schema";
import type { Auth } from "../../lib/auth/better-auth";
import { isDemoMode } from "../../lib/auth/demo-mode";
import type { Store } from "../../lib/hrstudio/server/store";
import { DEMO_REFUSAL, importOnboardingRows, type ImportReport, type RowValues } from "../onboarding/importer";
import { FIRST_DATA_ROW, TAB } from "../onboarding/sheets";

export const MEALS_ROLE = "Operator";

export interface MealDepartment {
  id: number | string;
  name: string;
  isActive: boolean;
}

export interface MealEmployee {
  id: number | string;
  employeeCode: string;
  fullName: string;
  email: string | null;
  phone: string | null;
  departmentId: number | string | null;
  isActive: boolean;
  /** Removed in the meal app (a row in employee_archives). */
  archived: boolean;
}

export interface MealImportOptions {
  apply: boolean;
  allowDemo?: boolean;
  hrStore?: Store | null;
  hrNote?: string;
}

export interface MealImportReport {
  ok: boolean;
  applied: boolean;
  lines: string[];
  toAdd: { name: string; email: string; department: string | null }[];
  newDepartments: { code: string; name: string }[];
  notImported: string[];
  /** The onboarding import's own report (null when there was nothing to add, or it refused). */
  onboarding: ImportReport | null;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MOBILE_RE = /^[6-9]\d{9}$/;
const squash = (v: string) => v.replace(/\s+/g, " ").trim();
const nameKey = (v: string) => squash(v).toLowerCase();

/** A department code from its name: initials for several words (Human Resources: HR), else the first letters (Admin: ADM). */
export function departmentCode(name: string, taken: Set<string>): string {
  const words = squash(name).toUpperCase().replace(/[^A-Z0-9 ]/g, " ").split(" ").filter(Boolean);
  let base = words.length > 1 ? words.map((w) => w[0]).join("") : (words[0] ?? "").slice(0, 3);
  if (base.length < 2) base = (words.join("") + "XX").slice(0, Math.max(2, base.length));
  if (!/^[A-Z]/.test(base)) base = `D${base}`;
  base = base.slice(0, 8);
  let code = base;
  for (let i = 2; taken.has(code); i++) code = `${base}${i}`.slice(0, 10);
  taken.add(code);
  return code;
}

/** Biggest export file accepted (a few thousand employees are well under 1 MB). */
export const MAX_EXPORT_BYTES = 20 * 1024 * 1024;

/**
 * The export file (one JSON object per line: code, name, email, phone, company, department). Every line is checked; any bad line
 * is a problem and nothing is imported. Only active, non-removed employees are in the file, so everyone here is current.
 * Departments are the names found in the file.
 */
export function parseMealExport(text: string): { departments: MealDepartment[]; employees: MealEmployee[]; problems: string[] } {
  const problems: string[] = [];
  const employees: MealEmployee[] = [];
  const deptNames = new Map<string, string>();
  const codes = new Set<string>();
  const str = (v: unknown) => (typeof v === "string" ? v : v === null || v === undefined ? null : typeof v === "number" ? String(v) : undefined);
  text
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)
    .forEach((line, i) => {
      const n = i + 1;
      if (!line.trim()) return;
      let o: unknown;
      try {
        o = JSON.parse(line);
      } catch {
        problems.push(`Line ${n}: not a JSON object. Make the file with export-employees.sql and the -r option.`);
        return;
      }
      if (!o || typeof o !== "object" || Array.isArray(o)) {
        problems.push(`Line ${n}: not a JSON object.`);
        return;
      }
      const r = o as Record<string, unknown>;
      const code = str(r.code), name = str(r.name), email = str(r.email), phone = str(r.phone), department = str(r.department);
      if (code === undefined || name === undefined || email === undefined || phone === undefined || department === undefined || str(r.company) === undefined) {
        problems.push(`Line ${n}: a value has the wrong type (expected text or null).`);
        return;
      }
      if (!code?.trim()) problems.push(`Line ${n}: the employee code is missing.`);
      else if (codes.has(code.trim())) problems.push(`Line ${n}: the employee code ${code.trim()} is in the file twice.`);
      if (!name?.trim()) problems.push(`Line ${n}: the name is missing.`);
      if (!code?.trim() || !name?.trim()) return;
      codes.add(code.trim());
      const dept = department && squash(department) ? squash(department) : null;
      if (dept && !deptNames.has(nameKey(dept))) deptNames.set(nameKey(dept), dept);
      employees.push({ id: code.trim(), employeeCode: code.trim(), fullName: name, email, phone, departmentId: dept ? nameKey(dept) : null, isActive: true, archived: false });
    });
  if (!problems.length && !employees.length) problems.push("The file has no employees in it.");
  return { departments: [...deptNames].map(([id, name]) => ({ id, name, isActive: true })), employees, problems };
}

export async function importMealEmployees(db: DB, auth: Auth, data: { departments: MealDepartment[]; employees: MealEmployee[] }, opts: MealImportOptions): Promise<MealImportReport> {
  const report: MealImportReport = { ok: false, applied: false, lines: [], toAdd: [], newDepartments: [], notImported: [], onboarding: null };
  const say = (l: string) => report.lines.push(l);
  if (isDemoMode() && !opts.allowDemo) {
    say(DEMO_REFUSAL.replace("The onboarding import", "The meal app import"));
    return report;
  }

  const [erpDepts, erpUsers] = await Promise.all([db.select().from(s.departments), db.select({ email: s.appUsers.email }).from(s.appUsers)]);
  const inErp = new Set(erpUsers.map((u) => (u.email ?? "").trim().toLowerCase()).filter(Boolean));

  // Who is still working there.
  const current = data.employees.filter((e) => e.isActive && !e.archived);
  const gone = data.employees.length - current.length;
  if (gone) report.notImported.push(`${gone} removed or inactive in the meal app: left out.`);

  // Emails: missing, not right, or on several people.
  const emailOf = (e: MealEmployee) => (e.email ?? "").trim().toLowerCase();
  const seen = new Map<string, number>();
  for (const e of current) if (emailOf(e)) seen.set(emailOf(e), (seen.get(emailOf(e)) ?? 0) + 1);
  const who = (e: MealEmployee) => `${squash(e.fullName) || "(no name)"} (code ${e.employeeCode})`;
  const candidates: MealEmployee[] = [];
  let already = 0;
  for (const e of current) {
    const email = emailOf(e);
    const name = squash(e.fullName ?? "");
    if (!email) report.notImported.push(`${who(e)}: no email in the meal app. Add one there, then run this again.`);
    else if (!EMAIL_RE.test(email)) report.notImported.push(`${who(e)}: the email "${e.email}" doesn't look right.`);
    else if ((seen.get(email) ?? 0) > 1) report.notImported.push(`${who(e)}: the email ${email} belongs to more than one employee in the meal app.`);
    else if (name.length < 2 || name.length > 80) report.notImported.push(`${who(e)}: the name must be 2 to 80 characters.`);
    else if (inErp.has(email)) already++;
    else candidates.push(e);
  }

  // Departments by name; missing ones become office departments.
  const mealDeptName = new Map(data.departments.map((d) => [String(d.id), squash(d.name)]));
  const erpByName = new Map(erpDepts.map((d) => [nameKey(d.name), d.code]));
  const taken = new Set(erpDepts.map((d) => d.code));
  const wanted = new Set<string>([...data.departments.filter((d) => d.isActive).map((d) => squash(d.name)), ...candidates.map((e) => (e.departmentId == null ? "" : (mealDeptName.get(String(e.departmentId)) ?? ""))).filter(Boolean)]);
  const codeOf = new Map<string, string>();
  for (const name of wanted) {
    const key = nameKey(name);
    if (!key || codeOf.has(key)) continue;
    const existing = erpByName.get(key);
    if (existing) codeOf.set(key, existing);
    else {
      const code = departmentCode(name, taken);
      codeOf.set(key, code);
      report.newDepartments.push({ code, name });
    }
  }

  const staff: RowValues[] = candidates.map((e) => {
    const dept = e.departmentId == null ? null : (mealDeptName.get(String(e.departmentId)) ?? null);
    const mobile = (e.phone ?? "").replace(/\D/g, "").replace(/^91(?=\d{10}$)/, "");
    if (e.phone && !MOBILE_RE.test(mobile)) report.notImported.push(`${who(e)}: phone "${e.phone}" is not a 10-digit mobile number, so it was left out (they are added without it).`);
    report.toAdd.push({ name: squash(e.fullName), email: emailOf(e), department: dept });
    return { name: squash(e.fullName), email: emailOf(e), mobile: MOBILE_RE.test(mobile) ? mobile : null, departments: dept ? codeOf.get(nameKey(dept)) ?? null : null, role: MEALS_ROLE, canSignIn: "No" };
  });

  say(gone ? `Meal app: ${data.employees.length} employees read, ${current.length} still working there.` : `Meal app: ${data.employees.length} employees (active, not removed).`);
  say(`Already in the ERP (matched by email, left as they are): ${already}.`);
  say(`To add as people without sign-in (role ${MEALS_ROLE}): ${report.toAdd.length}.`);
  say(`New office departments: ${report.newDepartments.length ? report.newDepartments.map((d) => `${d.name} (${d.code})`).join(", ") : "none"}.`);

  if (!report.toAdd.length && !report.newDepartments.length) {
    report.ok = true;
    say("Nothing to add: the ERP already has everyone.");
    return report;
  }

  const r = await importOnboardingRows(
    db,
    auth,
    { [TAB.departments]: report.newDepartments.map((d) => ({ code: d.code, name: d.name, isLab: "No" })), [TAB.staff]: staff },
    { apply: opts.apply, allowDemo: true, hrStore: opts.hrStore, hrNote: opts.hrNote },
  );
  report.onboarding = r;
  report.applied = r.applied;
  report.ok = r.ok;
  if (r.problems.length) say(`${r.problems.length} problem${r.problems.length === 1 ? "" : "s"} found by the import's checks; nothing was written.`);
  else if (!opts.apply) say("Check only: NOTHING was written. Run again with --apply to add them.");
  else {
    const t = (tab: string) => r.tallies[tab] ?? { added: 0, changed: 0, unchanged: 0 };
    const people = t(TAB.staff).added, depts = t(TAB.departments).added;
    say(`Added: ${people} ${people === 1 ? "person" : "people"}, ${depts} ${depts === 1 ? "department" : "departments"}.`);
    for (const l of r.lines) if (/^(HR Studio|Payment Desk and Approvals)/.test(l)) say(l);
  }
  return report;
}

/** The report as plain text for the terminal. */
export function formatMealReport(r: MealImportReport): string {
  const out = [...r.lines];
  if (r.toAdd.length) {
    out.push("", r.applied ? "Added:" : "Would add:");
    for (const p of r.toAdd) out.push(`  ${p.name} <${p.email}>${p.department ? `, ${p.department}` : ""}`);
  }
  if (r.onboarding?.problems.length) {
    out.push("", "Problems:");
    // Rows are numbered as the import numbers them (from row 4): name the person or department instead.
    const whose = (tab: string, row: number | null) => {
      if (row === null) return tab;
      const i = row - FIRST_DATA_ROW;
      if (tab === TAB.staff && r.toAdd[i]) return `${r.toAdd[i].name} <${r.toAdd[i].email}>`;
      if (tab === TAB.departments && r.newDepartments[i]) return `Department ${r.newDepartments[i].name}`;
      return `${tab} row ${row}`;
    };
    for (const x of r.onboarding.problems) out.push(`  ${whose(x.tab, x.row)}: ${x.message}`);
  }
  if (r.notImported.length) {
    out.push("", "Not imported, and why:");
    for (const x of r.notImported) out.push(`  - ${x}`);
  }
  return out.join("\n");
}
