/**
 * The ERPOne onboarding import: reads the workbook made by make-template.ts (tabs and columns in sheets.ts), checks EVERY row
 * first, and only then (apply) writes, through the app's own writers:
 *
 *   1. Departments, branches, designations     db/list-writer.ts saveListItem (Settings > Lists)
 *   2. Staff (ERP users)                        db/user-writer.ts saveUser (Settings > Users): app user + team member + role + departments
 *   3. Payment Desk set-up                      db/payadv/org-writer.ts createOrganization (only when there is none), the shared-list
 *                                               sync (lib/shared-lists/sync.ts), then sign-in staff join it as Employees
 *                                               (db/payadv/enrol-writer.ts enrolErpUsers)
 *   4. Vendors                                  db/payadv/vendor-writer.ts saveVendor, then the sync makes each one an ERP supplier
 *   5. Recommending authorities                 db/payadv/staff-writer.ts saveAuthority / saveEmployee (who recommends for whom),
 *                                               db/payadv/members-writer.ts updateOrgMember (an authority who signs in is linked)
 *   6. Approval levels                          apr_approver_rules, one form at a time, with the same checks as Settings > Approvals
 *   7. Shared lists brought in line             syncPaymentDeskLists, syncApprovalsLists, HR Studio's syncErpDirectory
 *   8. HR-only employees                        HR Studio's own validateRecord + Store.save
 *
 * Idempotent: departments match by code, branches / designations / authorities by name, staff and HR-only employees by email,
 * vendors by GSTIN (else company name); a form's approval levels are replaced. A second run changes nothing.
 * Never prints or stores a password: sign-in staff get a random temporary password nobody sees (Settings > Users > Reset password).
 * Plain module (no Next.js), given a database handle and the file (a path or the uploaded bytes): used by import.ts (the terminal),
 * Settings > Users > Import from Excel (app/api/settings/onboarding-import), the meal app import (scripts/meals) and the tests.
 * importOnboardingRows takes the rows already read (by tab and column key) instead of a workbook, through the same checks and writers.
 */
import { randomInt } from "node:crypto";
import ExcelJS from "exceljs";
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import type { DB } from "../../db/client";
import { saveListItem } from "../../db/list-writer";
import { enrolErpUsers } from "../../db/payadv/enrol-writer";
import { updateOrgMember } from "../../db/payadv/members-writer";
import { cleanOrgInput, createOrganization, type OrgInput } from "../../db/payadv/org-writer";
import { getEmployeeAuthorities, saveAuthority, saveEmployee } from "../../db/payadv/staff-writer";
import { saveVendor } from "../../db/payadv/vendor-writer";
import { UserFacingError } from "../../db/quote-writer";
import { ensureDefaultRoles } from "../../db/role-writer";
import * as s from "../../db/schema";
import { aprApproverRules } from "../../db/schema-approvals";
import * as pa from "../../db/schema-payadv";
import { saveUser } from "../../db/user-writer";
import type { Auth } from "../../lib/auth/better-auth";
import { isDemoMode } from "../../lib/auth/demo-mode";
import { temporaryPassword } from "../../lib/auth/password-rules";
import { DEFAULT_ROLES } from "../../lib/auth/permissions";
import { syncErpDirectory, GENERAL_DEPARTMENT, type ErpDirectory } from "../../lib/hrstudio/erp-people";
import type { Actor, Store } from "../../lib/hrstudio/server/store";
import { validateRecord } from "../../lib/hrstudio/server/validation";
import { WORKSPACE_SLUG } from "../../lib/hrstudio/sso";
import { vendorSchema } from "../../lib/payadv/masters/validation";
import { syncApprovalsLists } from "../../lib/shared-lists/approvals-sync";
import { syncPaymentDeskLists } from "../../lib/shared-lists/sync";
import { DATE_HINT, EVERYONE, FIRST_DATA_ROW, TAB, TABS, headerKey, type TabDef } from "./sheets";

// ---------------------------------------------------------------------------------------------
// Report
// ---------------------------------------------------------------------------------------------

export interface Problem {
  tab: string;
  row: number | null;
  message: string;
}

export interface Tally {
  added: number;
  changed: number;
  unchanged: number;
}

export interface ImportReport {
  ok: boolean;
  applied: boolean;
  problems: Problem[];
  /** Plain lines for the terminal. */
  lines: string[];
  tallies: Record<string, Tally>;
  /** Staff who got a sign-in whose temporary password nobody has seen: Settings > Users > Reset password. */
  needsPassword: { name: string; email: string }[];
  /** What was left out, and why. */
  notImported: string[];
  /** Check only: what --apply would do, one line per tab (also in lines). */
  plan: { tab: string; text: string }[];
}

export interface ImportOptions {
  apply: boolean;
  /** Tests only: run although DEMO_MODE is true. */
  allowDemo?: boolean;
  /** HR Studio's store (null: not available; the reason goes in hrNote). */
  hrStore?: Store | null;
  hrNote?: string;
}

export const DEMO_REFUSAL = "Stopped: DEMO_MODE is true, so this is the demo site. The onboarding import is for a fresh, real copy of the ERP (demo mode off). Nothing was read or changed.";

const lower = (v: unknown) => String(v ?? "").trim().toLowerCase();
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MOBILE_RE = /^[6-9]\d{9}$/;
const tally = (): Tally => ({ added: 0, changed: 0, unchanged: 0 });
const sameSet = (a: readonly (string | number)[], b: readonly (string | number)[]) => [...a].map(String).sort().join("|") === [...b].map(String).sort().join("|");

// ---------------------------------------------------------------------------------------------
// Reading the workbook
// ---------------------------------------------------------------------------------------------

export type Plain = string | number | Date | null;

function plain(v: ExcelJS.CellValue | undefined): Plain {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return v;
  if (typeof v === "number") return v;
  if (typeof v === "boolean") return v ? "Yes" : "No";
  if (typeof v === "string") return v.trim() || null;
  if (typeof v === "object") {
    if ("richText" in v && Array.isArray(v.richText)) return v.richText.map((r) => r.text).join("").trim() || null;
    if ("result" in v) return plain(v.result as ExcelJS.CellValue);
    if ("text" in v) return plain(v.text as ExcelJS.CellValue);
    if ("error" in v) return null;
  }
  return String(v).trim() || null;
}

const isoDay = (d: Date) => d.toISOString().slice(0, 10);
function text(v: Plain): string {
  if (v === null) return "";
  if (v instanceof Date) return isoDay(v);
  if (typeof v === "number") return Number.isInteger(v) ? String(v) : String(v);
  return v.replace(/\s+/g, " ").trim();
}

export interface SheetRow {
  row: number;
  get: (key: string) => Plain;
  str: (key: string) => string;
}

interface ReadTab {
  def: TabDef;
  found: boolean;
  rows: SheetRow[];
}

function readTab(wb: ExcelJS.Workbook, def: TabDef, problems: Problem[]): ReadTab {
  const ws = wb.worksheets.find((w) => lower(w.name) === lower(def.name));
  if (!ws) return { def, found: false, rows: [] };
  // The heading row: the first row (of the first 10) with every required heading.
  const wanted = def.columns.filter((c) => c.required).map((c) => headerKey(c.header));
  let headerRow = 0;
  const colOf = new Map<string, number>();
  for (let r = 1; r <= Math.min(10, ws.rowCount) && !headerRow; r++) {
    const texts = new Map<string, number>();
    ws.getRow(r).eachCell((cell, col) => {
      const t = text(plain(cell.value));
      if (t) texts.set(headerKey(t), col);
    });
    if (wanted.every((w) => texts.has(w))) {
      headerRow = r;
      for (const c of def.columns) {
        const col = texts.get(headerKey(c.header));
        if (col) colOf.set(c.key, col);
      }
    }
  }
  if (!headerRow) {
    problems.push({ tab: def.name, row: null, message: `The column headings were not found. Expected: ${def.columns.filter((c) => c.required).map((c) => c.header).join(", ")}. Please use the template's headings.` });
    return { def, found: true, rows: [] };
  }
  const rows: SheetRow[] = [];
  for (let r = headerRow + 1; r <= ws.rowCount; r++) {
    const row = ws.getRow(r);
    const get = (key: string) => {
      const col = colOf.get(key);
      return col ? plain(row.getCell(col).value) : null;
    };
    const values = def.columns.map((c) => get(c.key));
    if (values.every((v) => v === null)) continue;
    // The skip rule: anything in the "Skip?" column (the example row says "Example").
    if (get("skip") !== null) continue;
    rows.push({ row: r, get, str: (key) => text(get(key)) });
  }
  return { def, found: true, rows };
}

/** Values by column key (as a tab's rows would hold them): one per row, numbered from the first data row. */
export type RowValues = Record<string, Plain>;

function recordsTab(def: TabDef, records: RowValues[]): ReadTab {
  const rows: SheetRow[] = [];
  records.forEach((rec, i) => {
    const get = (key: string): Plain => {
      const v = rec[key];
      if (v === undefined || v === null) return null;
      if (typeof v === "string") return v.trim() || null;
      return v;
    };
    if (def.columns.every((c) => get(c.key) === null)) return;
    if (get("skip") !== null) return;
    rows.push({ row: FIRST_DATA_ROW + i, get, str: (key) => text(get(key)) });
  });
  return { def, found: true, rows };
}

// ---------------------------------------------------------------------------------------------
// Checking every row
// ---------------------------------------------------------------------------------------------

class Checker {
  problems: Problem[] = [];
  constructor(private tab: string) {}
  add(row: number | null, message: string) {
    this.problems.push({ tab: this.tab, row, message });
  }
  yesNo(r: SheetRow, key: string, label: string, fallback: boolean | null): boolean {
    const v = lower(r.str(key));
    if (!v) {
      if (fallback === null) this.add(r.row, `${label}: please choose Yes or No.`);
      return fallback ?? false;
    }
    if (["yes", "y", "true", "1"].includes(v)) return true;
    if (["no", "n", "false", "0"].includes(v)) return false;
    this.add(r.row, `${label}: "${r.str(key)}" should be Yes or No.`);
    return false;
  }
  required(r: SheetRow, key: string, label: string, max = 200): string {
    const v = r.str(key);
    if (!v) this.add(r.row, `${label} is missing.`);
    else if (v.length > max) this.add(r.row, `${label} is too long (keep it under ${max} characters).`);
    return v;
  }
  email(r: SheetRow, key: string, label: string, required: boolean): string {
    const v = lower(r.str(key));
    if (!v) {
      if (required) this.add(r.row, `${label} is missing.`);
      return "";
    }
    if (!EMAIL_RE.test(v)) this.add(r.row, `${label} "${r.str(key)}" doesn't look right, e.g. name@company.com.`);
    return v;
  }
  wholeNumber(r: SheetRow, key: string, label: string, min: number, max: number): number | null {
    const raw = r.get(key);
    if (raw === null) return null;
    const n = typeof raw === "number" ? raw : Number(text(raw));
    if (!Number.isInteger(n) || n < min || n > max) {
      this.add(r.row, `${label}: "${text(raw)}" should be a whole number from ${min} to ${max}.`);
      return null;
    }
    return n;
  }
  rupees(r: SheetRow, key: string, label: string): number | null {
    const raw = r.get(key);
    if (raw === null) return null;
    const n = typeof raw === "number" ? raw : Number(text(raw).replace(/₹|rs\.?|inr|,|\s/gi, ""));
    if (!Number.isFinite(n) || n < 0 || n > 10_000_000_000) {
      this.add(r.row, `${label}: "${text(raw)}" should be an amount in rupees, e.g. 50000.`);
      return null;
    }
    return Math.round(n * 100);
  }
  date(r: SheetRow, key: string, label: string): string {
    const raw = r.get(key);
    if (raw === null) {
      this.add(r.row, `${label} is missing.`);
      return "";
    }
    if (raw instanceof Date) return isoDay(raw);
    // A date cell Excel kept as a plain number (days since 30-12-1899).
    if (typeof raw === "number" && Number.isInteger(raw) && raw > 1 && raw < 2958466) return isoDay(new Date(Date.UTC(1899, 11, 30) + raw * 86_400_000));
    const t = text(raw);
    let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t);
    let ymd: [number, number, number] | null = m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
    m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(t);
    if (m) ymd = [Number(m[3]), Number(m[2]), Number(m[1])];
    if (ymd) {
      const d = new Date(Date.UTC(ymd[0], ymd[1] - 1, ymd[2]));
      if (d.getUTCFullYear() === ymd[0] && d.getUTCMonth() === ymd[1] - 1 && d.getUTCDate() === ymd[2]) return isoDay(d);
    }
    this.add(r.row, `${label}: "${t}" is not a date. Write it as ${DATE_HINT}.`);
    return "";
  }
}

const splitList = (v: string) => v.split(/[,;\n]+/).map((x) => x.trim()).filter(Boolean);
const mobileOf = (v: string) => v.replace(/\D/g, "").replace(/^91(?=\d{10}$)/, "") || null;

interface OrgRow { row: number; input: OrgInput }
interface DeptRow { row: number; code: string; name: string; isLab: boolean; sortOrder: number | null }
interface ListRow { row: number; name: string; code: string | null }
interface StaffRow { row: number; name: string; email: string; mobile: string | null; allDepartments: boolean; deptCodes: string[]; role: string; branch: string | null; designation: string | null; canSignIn: boolean }
type Form = "hr" | "spending" | "budget";
interface LevelRow { row: number; form: Form; level: number; label: string; minPaise: number; maxPaise: number | null; approvers: string[] }
interface VendorRow { row: number; values: ReturnType<typeof vendorSchema.parse> }
interface AuthorityRow { row: number; name: string; email: string; isExecutive: boolean; everyone: boolean; emails: string[] }
interface HrRow { row: number; name: string; email: string; phone: string; department: string; designation: string; joiningDate: string }

const FORM_OF: Record<string, Form> = { hr: "hr", spending: "spending", budget: "budget" };
const RULE_TYPE = { hr: "hr", spending: "expenditure_large", budget: "budget" } as const;
const FORM_WORD: Record<Form, string> = { hr: "HR", spending: "Spending", budget: "Budget" };
const LEVEL_PERMISSIONS: Record<Form, readonly string[]> = {
  hr: ["approvals.hr_approve", "approvals.final"],
  spending: ["approvals.spend_approve", "approvals.final"],
  budget: ["approvals.spend_approve", "approvals.final"],
};

/** What the database already holds, for checking references (read once, before anything is written). */
async function loadExisting(db: DB) {
  const [departments, branches, designations, users, roles, rolePerms, userRoles, orgs] = await Promise.all([
    db.select().from(s.departments),
    db.select().from(s.branches),
    db.select().from(s.designations),
    db.select().from(s.appUsers),
    db.select().from(s.roles),
    db.select().from(s.rolePermissions),
    db.select().from(s.userRoles),
    db.select().from(pa.paOrganizations).where(eq(pa.paOrganizations.isActive, true)),
  ]);
  return { departments, branches, designations, users, roles, rolePerms, userRoles, orgs };
}
type Existing = Awaited<ReturnType<typeof loadExisting>>;

/** The permissions a role name carries: the saved role's, or (not created yet) the default role's. */
function permsOfRole(ex: Existing, roleName: string): string[] {
  const role = ex.roles.find((r) => lower(r.name) === lower(roleName));
  if (role) return ex.rolePerms.filter((p) => p.roleId === role.id).map((p) => p.permission);
  return [...(DEFAULT_ROLES.find((r) => lower(r.name) === lower(roleName))?.permissions ?? [])];
}

interface Person { name: string; canSignIn: boolean; perms: string[] }

interface Parsed {
  org: OrgRow | null;
  departments: DeptRow[];
  branches: ListRow[];
  designations: ListRow[];
  staff: StaffRow[];
  levels: LevelRow[];
  vendors: VendorRow[];
  authorities: AuthorityRow[];
  hrOnly: HrRow[];
  /** Everyone the sheet or the ERP knows by email: for approvers and authorities. */
  people: Map<string, Person>;
  orgToUse: { id: string; name: string; code: string } | null;
  missingTabs: string[];
}

async function check(db: DB, read: Record<string, ReadTab>, readProblems: Problem[], hrStore: Store | null | undefined): Promise<{ parsed: Parsed; problems: Problem[] }> {
  const problems: Problem[] = [...readProblems];
  const ex = await loadExisting(db);
  const missingTabs = TABS.filter((t) => !read[t.name].found).map((t) => t.name);
  const rowsOf = (tab: string) => read[tab].rows;

  // Organisation.
  const co = new Checker(TAB.organisation);
  let org: OrgRow | null = null;
  const orgRows = rowsOf(TAB.organisation);
  if (orgRows.length > 1) co.add(orgRows[1].row, "Please fill in only one organisation.");
  if (orgRows[0]) {
    const r = orgRows[0];
    const input: OrgInput = { name: r.str("name"), code: r.str("code"), address: r.str("address"), email: r.str("email") || null, phone: r.str("phone") || null, gstin: r.str("gstin") || null };
    try {
      cleanOrgInput(input);
      org = { row: r.row, input };
    } catch (e) {
      co.add(r.row, e instanceof Error ? e.message : String(e));
    }
  }
  let orgToUse: Parsed["orgToUse"] = null;
  if (ex.orgs.length === 1) orgToUse = ex.orgs[0];
  else if (ex.orgs.length > 1) {
    const hit = org && ex.orgs.find((o) => o.code === org!.input.code.trim().toUpperCase());
    if (hit) orgToUse = hit;
    else co.add(org?.row ?? null, `The ERP has ${ex.orgs.length} Payment Desk organisations (${ex.orgs.map((o) => o.code).join(", ")}). Put the short code of the one to use in this tab.`);
  }
  problems.push(...co.problems);

  // Departments.
  const cd = new Checker(TAB.departments);
  const departments: DeptRow[] = [];
  for (const r of rowsOf(TAB.departments)) {
    const code = r.str("code").toUpperCase();
    const name = cd.required(r, "name", "Name", 80);
    if (!code) cd.add(r.row, "Code is missing.");
    else if (!/^[A-Z][A-Z0-9]{1,9}$/.test(code)) cd.add(r.row, `Code "${code}": use 2 to 10 letters or digits, starting with a letter, e.g. HR.`);
    if (name && name.length < 2) cd.add(r.row, "Name is too short.");
    const isLab = cd.yesNo(r, "isLab", "Lab department", null);
    const sortOrder = cd.wholeNumber(r, "sortOrder", "Sort order", 1, 999);
    if (departments.some((d) => d.code === code)) cd.add(r.row, `The code ${code} is listed twice.`);
    if (name && departments.some((d) => lower(d.name) === lower(name))) cd.add(r.row, `The department "${name}" is listed twice.`);
    const clash = ex.departments.find((d) => lower(d.name) === lower(name) && d.code !== code);
    if (name && code && clash) cd.add(r.row, `The ERP already has a department called "${clash.name}", with the code ${clash.code}. Use that code, or another name.`);
    departments.push({ row: r.row, code, name, isLab, sortOrder });
  }
  problems.push(...cd.problems);
  const deptCodes = new Set([...ex.departments.map((d) => d.code), ...departments.map((d) => d.code)]);
  const deptNameOf = new Map<string, string>([...ex.departments.map((d) => [d.code, d.name] as const), ...departments.map((d) => [d.code, d.name] as const)]);

  // Branches and designations.
  const lists = (tab: string, withCode: boolean) => {
    const c = new Checker(tab);
    const out: ListRow[] = [];
    for (const r of rowsOf(tab)) {
      const name = c.required(r, "name", "Name", 80);
      if (name && name.length < 2) c.add(r.row, "Name is too short.");
      const code = withCode ? r.str("code").toUpperCase() || null : null;
      if (code && !/^[A-Z0-9-]{1,10}$/.test(code)) c.add(r.row, `Code "${code}": up to 10 letters, digits or dashes, e.g. PUNE.`);
      if (name && out.some((x) => lower(x.name) === lower(name))) c.add(r.row, `"${name}" is listed twice.`);
      out.push({ row: r.row, name, code });
    }
    problems.push(...c.problems);
    return out;
  };
  const branches = lists(TAB.branches, true);
  const designations = lists(TAB.designations, false);
  const branchNames = new Set([...ex.branches.map((b) => lower(b.name)), ...branches.map((b) => lower(b.name))]);
  const designationNames = new Set([...ex.designations.map((d) => lower(d.name)), ...designations.map((d) => lower(d.name))]);

  // Staff.
  const cs = new Checker(TAB.staff);
  const staff: StaffRow[] = [];
  const roleNames = new Set([...DEFAULT_ROLES.map((r) => lower(r.name)), ...ex.roles.map((r) => lower(r.name))]);
  for (const r of rowsOf(TAB.staff)) {
    const name = cs.required(r, "name", "Full name", 80);
    if (name && name.length < 2) cs.add(r.row, "Full name is too short.");
    const email = cs.email(r, "email", "Email", true);
    if (email && staff.some((x) => x.email === email)) cs.add(r.row, `The email ${email} is listed twice.`);
    const mobileText = r.str("mobile");
    const mobile = mobileText ? mobileOf(mobileText) : null;
    if (mobileText && (!mobile || !MOBILE_RE.test(mobile))) cs.add(r.row, `Mobile "${mobileText}": enter a 10-digit mobile number, e.g. 9822012345.`);
    const deptText = r.str("departments");
    const all = !deptText || lower(deptText) === "all" || lower(deptText) === "all departments";
    const codes = all ? [] : [...new Set(splitList(deptText).map((c) => c.toUpperCase()))];
    for (const c of codes) if (!deptCodes.has(c)) cs.add(r.row, `Department code "${c}" is not in the Departments tab or the ERP.`);
    const role = r.str("role");
    if (!role) cs.add(r.row, "Role is missing.");
    else if (!roleNames.has(lower(role))) cs.add(r.row, `Role "${role}" is not one of the ERP's roles (${DEFAULT_ROLES.map((x) => x.name).join(", ")}).`);
    const branch = r.str("branch") || null;
    if (branch && !branchNames.has(lower(branch))) cs.add(r.row, `Branch "${branch}" is not in the Branches tab or the ERP.`);
    const designation = r.str("designation") || null;
    if (designation && !designationNames.has(lower(designation))) cs.add(r.row, `Designation "${designation}" is not in the Designations tab or the ERP.`);
    const canSignIn = cs.yesNo(r, "canSignIn", "Can sign in", true);
    staff.push({ row: r.row, name, email, mobile, allDepartments: all, deptCodes: codes, role, branch, designation, canSignIn });
  }
  problems.push(...cs.problems);

  // Everyone by email: the ERP's people, then the sheet's (the sheet wins: it is what the ERP will hold).
  const people = new Map<string, Person>();
  for (const u of ex.users) {
    if (!u.email || u.deactivatedAt) continue;
    const roleIds = ex.userRoles.filter((x) => x.userId === u.id).map((x) => x.roleId);
    const perms = ex.rolePerms.filter((p) => roleIds.includes(p.roleId)).map((p) => p.permission);
    people.set(lower(u.email), { name: u.fullName, canSignIn: u.canSignIn && !!u.authUserId, perms });
  }
  for (const p of staff) if (p.email) people.set(p.email, { name: p.name, canSignIn: p.canSignIn, perms: permsOfRole(ex, p.role) });

  // Approval levels.
  const cl = new Checker(TAB.levels);
  const levels: LevelRow[] = [];
  for (const r of rowsOf(TAB.levels)) {
    const form = FORM_OF[lower(r.str("form"))];
    if (!form) cl.add(r.row, `Form "${r.str("form")}" should be HR, Spending or Budget.`);
    const level = cl.wholeNumber(r, "level", "Level number", 1, 7);
    if (r.get("level") === null) cl.add(r.row, "Level number is missing.");
    const label = cl.required(r, "label", "Level name", 60);
    const minPaise = cl.rupees(r, "from", "From amount") ?? 0;
    const maxPaise = cl.rupees(r, "below", "Below amount");
    if (maxPaise !== null && maxPaise <= minPaise) cl.add(r.row, `The "below" amount must be more than the "from" amount.`);
    const approvers = splitList(r.str("approvers")).map(lower);
    if (!approvers.length) cl.add(r.row, "Approver emails: name at least one person.");
    if (approvers.length > 10) cl.add(r.row, "Approver emails: at most 10 people per level.");
    if (new Set(approvers).size !== approvers.length) cl.add(r.row, "Approver emails: the same person is named twice.");
    for (const e of approvers) {
      const p = people.get(e);
      if (!EMAIL_RE.test(e)) cl.add(r.row, `Approver "${e}" is not an email address.`);
      else if (!p) cl.add(r.row, `Approver ${e} is not in the Staff tab or the ERP.`);
      else if (!p.canSignIn) cl.add(r.row, `Approver ${e} (${p.name}) can't sign in. Set "Can sign in" to Yes in the Staff tab.`);
      else if (form && !LEVEL_PERMISSIONS[form].some((x) => p.perms.includes(x)))
        cl.add(r.row, `Approver ${e} (${p.name}) needs the ${form === "hr" ? "HR approver" : "Spending approver"} or Final approver permission: give them a role that has it (e.g. Manager or Admin).`);
    }
    if (form && level !== null) levels.push({ row: r.row, form, level, label, minPaise, maxPaise, approvers });
  }
  for (const form of ["hr", "spending", "budget"] as Form[]) {
    const mine = levels.filter((l) => l.form === form).sort((a, b) => a.level - b.level);
    if (!mine.length) continue;
    const first = form === "budget" ? 2 : 1;
    if (mine.length > 6) cl.add(mine[6].row, `${FORM_WORD[form]}: a form can have up to 6 levels.`);
    mine.forEach((l, i) => {
      if (l.level !== first + i) cl.add(l.row, `${FORM_WORD[form]}: the levels must be numbered ${first}, ${first + 1}, ${first + 2}... without gaps or repeats${form === "budget" ? " (budget levels start at 2: level 1 is the approver the requester picks)" : ""}.`);
    });
  }
  problems.push(...cl.problems);

  // Vendors.
  const cv = new Checker(TAB.vendors);
  const vendors: VendorRow[] = [];
  for (const r of rowsOf(TAB.vendors)) {
    const isMsme = cv.yesNo(r, "isMsme", "MSME", false);
    const parsed = vendorSchema.safeParse({
      companyName: r.str("companyName"),
      contactPerson: r.str("contactPerson"),
      contactPhone: r.str("contactPhone").replace(/[\s-]/g, ""),
      email: r.str("email"),
      gstin: r.str("gstin").replace(/\s/g, ""),
      address: r.str("address"),
      udyamNumber: r.str("udyamNumber"),
      isMsme,
      isActive: true,
    });
    if (!parsed.success) {
      for (const issue of parsed.error.issues) cv.add(r.row, issue.message);
      continue;
    }
    const v = parsed.data;
    if (v.gstin && vendors.some((x) => x.values.gstin === v.gstin)) cv.add(r.row, `The GSTIN ${v.gstin} is listed twice.`);
    else if (vendors.some((x) => lower(x.values.companyName) === lower(v.companyName))) cv.add(r.row, `"${v.companyName}" is listed twice.`);
    vendors.push({ row: r.row, values: { ...v, companyName: v.companyName.replace(/\s+/g, " ") } });
  }
  problems.push(...cv.problems);

  // Recommending authorities.
  const ca = new Checker(TAB.authorities);
  const authorities: AuthorityRow[] = [];
  const perStaff = new Map<string, string[]>();
  for (const r of rowsOf(TAB.authorities)) {
    const name = ca.required(r, "name", "Authority name", 150);
    if (name && authorities.some((a) => lower(a.name) === lower(name))) ca.add(r.row, `The authority "${name}" is listed twice.`);
    const email = ca.email(r, "email", "Authority email", true);
    const isExecutive = ca.yesNo(r, "isExecutive", "Executive", false);
    const forText = r.str("recommendsFor");
    const everyone = lower(forText) === lower(EVERYONE);
    const emails = everyone ? [] : [...new Set(splitList(forText).map(lower))];
    if (!everyone && !emails.length) ca.add(r.row, `Recommends for: the staff emails, separated by commas, or ${EVERYONE}.`);
    for (const e of emails) {
      if (!EMAIL_RE.test(e)) ca.add(r.row, `Recommends for: "${e}" is not an email address.`);
      else if (!people.has(e)) ca.add(r.row, `Recommends for: ${e} is not in the Staff tab or the ERP.`);
    }
    const whom = everyone ? [...people.keys()].filter((e) => e !== email) : emails;
    for (const e of whom) {
      const list = perStaff.get(e) ?? [];
      if (list.length >= 2) ca.add(r.row, `${people.get(e)?.name ?? e} would have more than two Recommending Authorities (${[...list, name].join(", ")}). A person can have at most two.`);
      else perStaff.set(e, [...list, name]);
    }
    authorities.push({ row: r.row, name, email, isExecutive, everyone, emails });
  }
  problems.push(...ca.problems);

  // HR-only employees.
  const ch = new Checker(TAB.hrOnly);
  const hrOnly: HrRow[] = [];
  let hrDepartments: string[] = [];
  if (hrStore) {
    const ws = await hrStore.db.prepare("SELECT settings FROM organizations WHERE slug=?").get(WORKSPACE_SLUG);
    if (ws) hrDepartments = (JSON.parse(String(ws.settings)).departments as string[]) ?? [];
  }
  const erpDeptNames = [...deptNameOf.values()];
  for (const r of rowsOf(TAB.hrOnly)) {
    const name = ch.required(r, "name", "Full name", 200);
    const email = ch.email(r, "email", "Email", true);
    if (email && people.has(email)) ch.add(r.row, `${email} is a Staff (ERP) person: they get their HR Studio record automatically. Remove this row.`);
    if (email && hrOnly.some((x) => x.email === email)) ch.add(r.row, `The email ${email} is listed twice.`);
    const phone = ch.required(r, "phone", "Phone", 80);
    const deptText = ch.required(r, "department", "Department", 80);
    const department =
      deptNameOf.get(deptText.toUpperCase()) ??
      erpDeptNames.find((d) => lower(d) === lower(deptText)) ??
      (lower(deptText) === lower(GENERAL_DEPARTMENT) ? GENERAL_DEPARTMENT : undefined) ??
      hrDepartments.find((d) => lower(d) === lower(deptText));
    if (deptText && !department) ch.add(r.row, `Department "${deptText}" is not a department name or code in the Departments tab or the ERP (or General).`);
    const designation = ch.required(r, "designation", "Designation", 200);
    const joiningDate = ch.date(r, "joiningDate", "Joining date");
    hrOnly.push({ row: r.row, name, email, phone, department: department ?? deptText, designation, joiningDate });
  }
  problems.push(...ch.problems);

  if (!orgToUse && !org && (vendors.length || authorities.length)) {
    problems.push({ tab: TAB.organisation, row: null, message: "The ERP has no Payment Desk organisation yet: fill in the Organisation tab (needed for the vendors and Recommending authorities)." });
  }

  return { parsed: { org, departments, branches, designations, staff, levels, vendors, authorities, hrOnly, people, orgToUse, missingTabs }, problems };
}

// ---------------------------------------------------------------------------------------------
// The import
// ---------------------------------------------------------------------------------------------

const errorText = (e: unknown) => (e instanceof UserFacingError || e instanceof Error ? e.message : String(e));

/** The ERP's people and departments, as HR Studio's directory sync wants them (same as lib/hrstudio/erp-directory.ts, on this database). */
async function loadErpDirectory(db: DB): Promise<ErpDirectory> {
  const [people, depts, links, titles] = await Promise.all([
    db.select().from(s.appUsers),
    db.select({ code: s.departments.code, name: s.departments.name, isActive: s.departments.isActive }).from(s.departments).orderBy(asc(s.departments.sortOrder), asc(s.departments.name)),
    db.select().from(s.userDepartments),
    db.select({ id: s.designations.id, name: s.designations.name }).from(s.designations),
  ]);
  const titleOf = new Map(titles.map((t) => [t.id, t.name]));
  const nameOf = new Map(depts.map((d) => [d.code, d.name]));
  const order = new Map(depts.map((d, i) => [d.code, i]));
  return {
    departments: depts.filter((d) => d.isActive).map((d) => d.name),
    people: people.map((p) => {
      const mine = p.allDepartments ? [] : links.filter((l) => l.userId === p.id).sort((a, b) => (order.get(a.deptCode) ?? 0) - (order.get(b.deptCode) ?? 0));
      return {
        erpUserId: p.id,
        name: p.fullName,
        email: p.email,
        mobile: p.mobile,
        department: mine.length ? (nameOf.get(mine[0].deptCode) ?? null) : null,
        designation: p.designationId ? (titleOf.get(p.designationId) ?? null) : null,
        joined: p.createdAt.toISOString().slice(0, 10),
        active: !p.deactivatedAt,
        keepOutOfHr: p.keepOutOfHr,
      };
    }),
  };
}

const emptyReport = (): ImportReport => ({ ok: false, applied: false, problems: [], lines: [], tallies: {}, needsPassword: [], notImported: [], plan: [] });

/** The words for a file that is not a readable .xlsx workbook. */
export const NOT_A_WORKBOOK = "This file could not be read as an Excel workbook (.xlsx). Please download the template again, fill it in and save it as .xlsx.";

/** The workbook (a path, or the uploaded bytes): checked, then imported with apply. */
export async function importOnboarding(db: DB, auth: Auth, source: string | Buffer | ArrayBuffer | Uint8Array, opts: ImportOptions): Promise<ImportReport> {
  if (isDemoMode() && !opts.allowDemo) return refused();
  const wb = new ExcelJS.Workbook();
  try {
    if (typeof source === "string") await wb.xlsx.readFile(source);
    else await wb.xlsx.load(source as ArrayBuffer);
  } catch {
    const report = emptyReport();
    report.problems.push({ tab: "File", row: null, message: NOT_A_WORKBOOK });
    report.lines.push(NOT_A_WORKBOOK);
    return report;
  }
  const problems: Problem[] = [];
  const read = Object.fromEntries(TABS.map((t) => [t.name, readTab(wb, t, problems)])) as Record<string, ReadTab>;
  return runImport(db, auth, read, problems, opts);
}

/**
 * The same import from rows already read: values by column key, per tab name (tabs not given are empty, not "missing").
 * Used by the meal app import (scripts/meals), which adds people through the Staff tab's path.
 */
export async function importOnboardingRows(db: DB, auth: Auth, tabs: Partial<Record<string, RowValues[]>>, opts: ImportOptions): Promise<ImportReport> {
  if (isDemoMode() && !opts.allowDemo) return refused();
  const read = Object.fromEntries(TABS.map((t) => [t.name, recordsTab(t, tabs[t.name] ?? [])])) as Record<string, ReadTab>;
  return runImport(db, auth, read, [], opts);
}

function refused(): ImportReport {
  const report = emptyReport();
  report.lines.push(DEMO_REFUSAL);
  return report;
}

async function runImport(db: DB, auth: Auth, read: Record<string, ReadTab>, readProblems: Problem[], opts: ImportOptions): Promise<ImportReport> {
  const report = emptyReport();
  const say = (line: string) => report.lines.push(line);
  const hrStore = opts.hrStore ?? null;
  const { parsed: p, problems } = await check(db, read, readProblems, hrStore);
  report.problems.push(...problems);
  for (const t of p.missingTabs) say(`Tab "${t}" not found in the file: nothing to import from it.`);
  const counts: [string, number][] = [
    [TAB.departments, p.departments.length],
    [TAB.branches, p.branches.length],
    [TAB.designations, p.designations.length],
    [TAB.staff, p.staff.length],
    [TAB.levels, p.levels.length],
    [TAB.vendors, p.vendors.length],
    [TAB.authorities, p.authorities.length],
    [TAB.hrOnly, p.hrOnly.length],
  ];
  say(`Rows read (example and Skip rows left out): ${counts.map(([t, n]) => `${t} ${n}`).join(", ")}.`);

  if (report.problems.length) {
    say(`${report.problems.length} problem${report.problems.length === 1 ? "" : "s"} found. Nothing was written. Fix them in the file and run the import again.`);
    return report;
  }
  if (!opts.apply) {
    await dryRunSummary(db, p, hrStore, (tab, text) => {
      report.plan.push({ tab, text });
      say(`${tab}: ${text}`);
    }, opts.hrNote);
    report.ok = true;
    say("Check only: every row is fine and NOTHING was written. Run again with --apply to import.");
    return report;
  }

  await applyAll(db, auth, p, hrStore, opts.hrNote, report);
  report.applied = true;
  report.ok = report.problems.length === 0;
  return report;
}

/** What --apply would do, by matching only (no field-by-field comparison). */
async function dryRunSummary(db: DB, p: Parsed, hrStore: Store | null, plan: (tab: string, text: string) => void, hrNote: string | undefined) {
  const ex = await loadExisting(db);
  const split = <T>(rows: T[], has: (r: T) => boolean) => {
    if (!rows.length) return "nothing to import";
    const there = rows.filter(has).length;
    return `${rows.length - there} new, ${there} already in the ERP (updated where different)`;
  };
  plan(TAB.organisation, p.orgToUse ? `uses the existing ${p.orgToUse.name} (${p.orgToUse.code})` : p.org ? `will create ${p.org.input.name} (${p.org.input.code.toUpperCase()})` : "none (no vendors or authorities to import)");
  plan(TAB.departments, split(p.departments, (d) => ex.departments.some((x) => x.code === d.code)));
  plan(TAB.branches, split(p.branches, (b) => ex.branches.some((x) => lower(x.name) === lower(b.name))));
  plan(TAB.designations, split(p.designations, (b) => ex.designations.some((x) => lower(x.name) === lower(b.name))));
  plan(TAB.staff, p.staff.length ? `${split(p.staff, (u) => ex.users.some((x) => lower(x.email) === u.email))}; ${p.staff.filter((u) => u.canSignIn).length} can sign in` : "nothing to import");
  const vendors = p.orgToUse ? await db.select().from(pa.paVendors).where(eq(pa.paVendors.orgId, p.orgToUse.id)) : [];
  plan(TAB.vendors, split(p.vendors, (v) => vendors.some((x) => (v.values.gstin && x.gstin === v.values.gstin) || lower(x.companyName) === lower(v.values.companyName))));
  const auths = p.orgToUse ? await db.select().from(pa.paAuthorities).where(eq(pa.paAuthorities.orgId, p.orgToUse.id)) : [];
  plan(TAB.authorities, split(p.authorities, (a) => auths.some((x) => lower(x.name) === lower(a.name))));
  const forms = [...new Set(p.levels.map((l) => l.form))];
  plan(TAB.levels, forms.length ? forms.map((f) => `${FORM_WORD[f]} (${p.levels.filter((l) => l.form === f).length} levels, replacing what is saved)`).join(", ") : "nothing to import");
  if (!p.hrOnly.length) plan(TAB.hrOnly, "nothing to import");
  else if (!hrStore) plan(TAB.hrOnly, `${p.hrOnly.length} rows checked, but HR Studio is not available here${hrNote ? ` (${hrNote})` : ""}, so they would be left out`);
  else {
    const ws = await hrStore.db.prepare("SELECT id FROM organizations WHERE slug=?").get(WORKSPACE_SLUG);
    if (!ws) plan(TAB.hrOnly, `${p.hrOnly.length} rows checked, but HR Studio has not been opened yet (no company workspace), so they would be left out. Open HR Studio once as an Admin first`);
    else {
      const list = await hrStore.list(String(ws.id), "employees");
      plan(TAB.hrOnly, split(p.hrOnly, (h) => list.some((e) => lower(e.email) === h.email)));
    }
  }
}

async function applyAll(db: DB, auth: Auth, p: Parsed, hrStore: Store | null, hrNote: string | undefined, report: ImportReport) {
  const say = (line: string) => report.lines.push(line);
  const problem = (tab: string, row: number | null, e: unknown) => report.problems.push({ tab, row, message: errorText(e) });
  const T = (name: string) => (report.tallies[name] ??= tally());

  // 1. Departments, branches, designations (Settings > Lists).
  {
    const t = T(TAB.departments);
    for (const d of p.departments) {
      try {
        const [cur] = await db.select().from(s.departments).where(eq(s.departments.code, d.code));
        let changed = false;
        if (!cur) {
          await saveListItem(db, "department", null, { code: d.code, name: d.name, isLab: d.isLab });
          t.added++;
        } else if (cur.name !== d.name || cur.isLab !== d.isLab) {
          await saveListItem(db, "department", d.code, { name: d.name, isLab: d.isLab });
          changed = true;
        }
        if (d.sortOrder !== null) {
          const [now] = await db.select({ sortOrder: s.departments.sortOrder }).from(s.departments).where(eq(s.departments.code, d.code));
          if (now.sortOrder !== d.sortOrder) {
            await db.update(s.departments).set({ sortOrder: d.sortOrder }).where(eq(s.departments.code, d.code));
            if (cur) changed = true;
          }
        }
        if (cur) {
          if (changed) t.changed++;
          else t.unchanged++;
        }
      } catch (e) {
        problem(TAB.departments, d.row, e);
      }
    }
    for (const [tab, kind, table] of [
      [TAB.branches, "branch", s.branches],
      [TAB.designations, "designation", s.designations],
    ] as const) {
      const tt = T(tab);
      const rows = tab === TAB.branches ? p.branches : p.designations;
      for (const b of rows) {
        try {
          const all = (await db.select().from(table)) as { id: string; name: string; code?: string | null }[];
          const cur = all.find((x) => lower(x.name) === lower(b.name));
          if (!cur) {
            await saveListItem(db, kind, null, { name: b.name, code: b.code });
            tt.added++;
          } else if (cur.name !== b.name || (kind === "branch" && b.code && cur.code !== b.code)) {
            await saveListItem(db, kind, cur.id, { name: b.name, code: kind === "branch" ? (b.code ?? cur.code ?? null) : undefined });
            tt.changed++;
          } else tt.unchanged++;
        } catch (e) {
          problem(tab, b.row, e);
        }
      }
    }
  }

  // 2. Staff (Settings > Users).
  {
    const t = T(TAB.staff);
    const roleIds = await ensureDefaultRoles(db);
    const roleIdOf = (name: string) => Object.entries(roleIds).find(([n]) => lower(n) === lower(name))?.[1];
    const [branches, designations] = await Promise.all([db.select().from(s.branches), db.select().from(s.designations)]);
    const makeTempPassword = () => temporaryPassword((n) => randomInt(n));
    for (const u of p.staff) {
      try {
        const roleId = roleIdOf(u.role);
        if (!roleId) throw new UserFacingError(`The role "${u.role}" could not be found.`);
        const input = {
          name: u.name,
          canSignIn: u.canSignIn,
          email: u.email,
          mobile: u.mobile,
          roleIds: [roleId],
          allDepartments: u.allDepartments,
          deptCodes: u.deptCodes,
          branchId: u.branch ? (branches.find((b) => lower(b.name) === lower(u.branch))?.id ?? null) : null,
          designationId: u.designation ? (designations.find((d) => lower(d.name) === lower(u.designation))?.id ?? null) : null,
        };
        const [cur] = await db.select().from(s.appUsers).where(eq(s.appUsers.email, u.email));
        if (!cur) {
          const r = await saveUser(db, auth, null, input, makeTempPassword);
          if (r.tempPassword) report.needsPassword.push({ name: u.name, email: u.email });
          t.added++;
          continue;
        }
        const [roles, depts] = await Promise.all([
          db.select({ roleId: s.userRoles.roleId }).from(s.userRoles).where(eq(s.userRoles.userId, cur.id)),
          db.select({ code: s.userDepartments.deptCode }).from(s.userDepartments).where(eq(s.userDepartments.userId, cur.id)),
        ]);
        const same =
          cur.fullName === u.name.replace(/\s+/g, " ") &&
          (cur.mobile ?? null) === (u.mobile ?? null) &&
          cur.canSignIn === u.canSignIn &&
          cur.allDepartments === u.allDepartments &&
          (u.allDepartments || sameSet(depts.map((d) => d.code), u.deptCodes)) &&
          sameSet(roles.map((r) => r.roleId), [roleId]) &&
          (cur.branchId ?? null) === input.branchId &&
          (cur.designationId ?? null) === input.designationId;
        if (same) {
          t.unchanged++;
          continue;
        }
        const r = await saveUser(db, auth, cur.id, input, makeTempPassword);
        if (r.tempPassword) report.needsPassword.push({ name: u.name, email: u.email });
        t.changed++;
      } catch (e) {
        problem(TAB.staff, u.row, e);
      }
    }
  }

  // 3. Payment Desk set-up: the organisation, its lists from the ERP's, and sign-in staff as members.
  let orgId = p.orgToUse?.id ?? null;
  if (!orgId && p.org) {
    try {
      const org = await createOrganization(db, p.org.input);
      orgId = org.id;
      say(`Payment Desk: created the organisation ${org.name} (${org.code}).`);
    } catch (e) {
      problem(TAB.organisation, p.org.row, e);
    }
  } else if (p.orgToUse) say(`Payment Desk: using the existing organisation ${p.orgToUse.name} (${p.orgToUse.code})${p.org ? "; the Organisation tab was not needed" : ""}.`);
  await syncPaymentDeskLists(db);
  if (orgId) {
    const [employeeRole] = await db.select().from(pa.paRoles).where(and(eq(pa.paRoles.orgId, orgId), eq(pa.paRoles.key, "EMPLOYEE")));
    const members = await db.select().from(pa.paOrgMembers).where(eq(pa.paOrgMembers.orgId, orgId));
    const users = await db.select().from(s.appUsers);
    const join = p.staff
      .map((u) => users.find((x) => lower(x.email) === u.email))
      .filter((x): x is (typeof users)[number] => !!x && x.canSignIn && !!x.authUserId && !x.deactivatedAt && !members.some((m) => m.appUserId === x.id && m.isActive));
    if (join.length && employeeRole) {
      try {
        const r = await enrolErpUsers(db, orgId, { appUserIds: join.map((x) => x.id), roleId: employeeRole.id }, { name: "Onboarding import", userId: null });
        say(`Payment Desk: ${r.enrolled} sign-in staff joined the organisation as ${r.role.name}${r.skipped.length ? ` (${r.skipped.length} left out: ${r.skipped.map((x) => `${x.name} ${x.reason}`).join("; ")})` : ""}.`);
      } catch (e) {
        problem("Payment Desk", null, e);
      }
    }
  }

  // 4. Vendors (the sync then makes each one an ERP supplier).
  if (orgId) {
    const t = T(TAB.vendors);
    for (const v of p.vendors) {
      try {
        const all = await db.select().from(pa.paVendors).where(eq(pa.paVendors.orgId, orgId));
        const cur = (v.values.gstin ? all.find((x) => x.gstin === v.values.gstin) : undefined) ?? all.find((x) => lower(x.companyName) === lower(v.values.companyName));
        if (!cur) {
          await saveVendor(db, orgId, null, v.values);
          t.added++;
          continue;
        }
        const keys = ["companyName", "contactPerson", "contactPhone", "email", "gstin", "address", "udyamNumber", "isMsme"] as const;
        if (keys.every((k) => (cur[k] ?? null) === (v.values[k] ?? null))) {
          t.unchanged++;
          continue;
        }
        await saveVendor(db, orgId, cur.id, { ...v.values, isActive: cur.isActive });
        t.changed++;
      } catch (e) {
        problem(TAB.vendors, v.row, e);
      }
    }
    await syncPaymentDeskLists(db);
  }

  // 5. Recommending authorities, who recommends for whom, and the authority's own sign-in.
  if (orgId && p.authorities.length) {
    const t = T(TAB.authorities);
    const emps = await db.select().from(pa.paEmployees).where(eq(pa.paEmployees.orgId, orgId));
    const empOf = (email: string) => emps.find((e) => lower(e.email) === email && e.isActive) ?? emps.find((e) => lower(e.email) === email);
    const idOfName = new Map<string, string>();
    for (const a of p.authorities) {
      try {
        const all = await db.select().from(pa.paAuthorities).where(eq(pa.paAuthorities.orgId, orgId));
        const cur = all.find((x) => lower(x.name) === lower(a.name));
        const want = { name: a.name, email: a.email, employeeId: empOf(a.email)?.id ?? null, isExecutive: a.isExecutive };
        if (!cur) {
          idOfName.set(lower(a.name), (await saveAuthority(db, orgId, null, want)).id);
          t.added++;
        } else {
          idOfName.set(lower(a.name), cur.id);
          if (cur.name === want.name && lower(cur.email) === want.email && cur.employeeId === want.employeeId && cur.isExecutive === want.isExecutive) t.unchanged++;
          else {
            await saveAuthority(db, orgId, cur.id, { ...want, isActive: cur.isActive });
            t.changed++;
          }
        }
      } catch (e) {
        problem(TAB.authorities, a.row, e);
      }
    }
    // Who recommends for whom: each person's authorities in sheet order (at most two, checked above).
    const wanted = new Map<string, string[]>();
    for (const a of p.authorities) {
      const id = idOfName.get(lower(a.name));
      if (!id) continue;
      const whom = a.everyone ? [...p.people.keys()].filter((e) => e !== a.email) : a.emails;
      for (const e of whom) wanted.set(e, [...(wanted.get(e) ?? []), id]);
    }
    let links = 0;
    for (const [email, ids] of wanted) {
      const emp = empOf(email);
      if (!emp) {
        report.notImported.push(`Recommending authorities: ${email} has no Payment Desk staff entry, so their authorities were not set.`);
        continue;
      }
      try {
        const have = (await getEmployeeAuthorities(db, orgId, emp.id)).map((x) => x.authorityId);
        if (have.join("|") === ids.join("|")) continue;
        await saveEmployee(db, orgId, emp.id, {
          fullName: emp.fullName,
          email: emp.email,
          departmentId: emp.departmentId,
          branchId: emp.branchId,
          designationId: emp.designationId,
          reportingManagerId: emp.reportingManagerId,
          isActive: emp.isActive,
          firstAuthorityId: ids[0] ?? null,
          secondAuthorityId: ids[1] ?? null,
        });
        links++;
      } catch (e) {
        problem(TAB.authorities, null, `${email}: ${errorText(e)}`);
      }
    }
    if (links) say(`Recommending authorities: set for ${links} staff member${links === 1 ? "" : "s"}.`);
    // An authority who is a sign-in member of the organisation recommends from inside the ERP too.
    const [authorityRole] = await db.select().from(pa.paRoles).where(and(eq(pa.paRoles.orgId, orgId), eq(pa.paRoles.key, "AUTHORITY")));
    for (const a of p.authorities) {
      const authorityId = idOfName.get(lower(a.name));
      if (!authorityId) continue;
      const [user] = await db.select().from(s.appUsers).where(eq(s.appUsers.email, a.email));
      const [member] = user ? await db.select().from(pa.paOrgMembers).where(and(eq(pa.paOrgMembers.orgId, orgId), eq(pa.paOrgMembers.appUserId, user.id), eq(pa.paOrgMembers.isActive, true))) : [];
      if (!member) {
        report.notImported.push(`Recommending authorities: ${a.name} (${a.email}) has no ERP sign-in, so they recommend only through the emailed link.`);
        continue;
      }
      if (member.authorityId === authorityId) continue;
      try {
        const current = await db.select({ roleId: pa.paMemberRoles.roleId, scopeValue: pa.paMemberRoles.scopeValue }).from(pa.paMemberRoles).where(eq(pa.paMemberRoles.memberId, member.id));
        const roleIds = [...new Set([...current.map((c) => c.roleId), ...(authorityRole ? [authorityRole.id] : [])])];
        const scopes = Object.fromEntries(current.filter((c) => c.scopeValue).map((c) => [c.roleId, c.scopeValue!]));
        await updateOrgMember(db, orgId, member.id, { roleIds, employeeId: member.employeeId, authorityId, scopes });
      } catch (e) {
        problem(TAB.authorities, a.row, e);
      }
    }
  }

  // 6. Approval levels: a form in the sheet has all its levels replaced (same checks as Settings > Approvals > Approval levels).
  {
    const t = T(TAB.levels);
    for (const form of ["hr", "spending", "budget"] as Form[]) {
      const mine = p.levels.filter((l) => l.form === form).sort((a, b) => a.level - b.level);
      if (!mine.length) continue;
      try {
        // Who may be named (as Settings > Approvals checks it): sign-in people holding the form's approver or the final permission.
        const holders = await db
          .selectDistinct({ id: s.appUsers.id, email: s.appUsers.email })
          .from(s.appUsers)
          .innerJoin(s.userRoles, eq(s.userRoles.userId, s.appUsers.id))
          .innerJoin(s.rolePermissions, eq(s.rolePermissions.roleId, s.userRoles.roleId))
          .where(and(eq(s.appUsers.canSignIn, true), isNull(s.appUsers.deactivatedAt), inArray(s.rolePermissions.permission, [...LEVEL_PERMISSIONS[form]])));
        const rows = mine.map((l, i) => {
          const ids = l.approvers.map((e) => {
            const h = holders.find((x) => lower(x.email) === e);
            if (!h) throw new UserFacingError(`Level ${l.level}: ${e} can't approve ${FORM_WORD[form]} requests (no sign-in, or no approver permission).`);
            return h.id;
          });
          return { stepNo: i + 1, stepLabel: l.label, minAmountPaise: l.minPaise, maxAmountPaise: l.maxPaise, approverUserIds: ids, active: true };
        });
        const requestType = RULE_TYPE[form];
        const saved = await db.select().from(aprApproverRules).where(eq(aprApproverRules.requestType, requestType)).orderBy(asc(aprApproverRules.stepNo));
        const key = (r: { stepNo: number; stepLabel: string; minAmountPaise: number; maxAmountPaise: number | null; approverUserIds: string[]; active: boolean }) =>
          JSON.stringify([r.stepNo, r.stepLabel, Number(r.minAmountPaise), r.maxAmountPaise === null ? null : Number(r.maxAmountPaise), r.approverUserIds, r.active]);
        if (saved.length === rows.length && saved.every((r, i) => key(r) === key(rows[i]))) {
          t.unchanged += rows.length;
          continue;
        }
        await db.transaction(async (tx) => {
          await tx.delete(aprApproverRules).where(eq(aprApproverRules.requestType, requestType));
          await tx.insert(aprApproverRules).values(rows.map((r) => ({ ...r, requestType })));
        });
        if (saved.length) t.changed += rows.length;
        else t.added += rows.length;
      } catch (e) {
        problem(TAB.levels, mine[0].row, e);
      }
    }
  }

  // 7. Every module's lists in line with the ERP's.
  await syncPaymentDeskLists(db);
  await syncApprovalsLists(db);
  let hrOrgId: string | null = null;
  if (hrStore) {
    const hr = await syncErpDirectory(hrStore, await loadErpDirectory(db));
    if (hr) {
      const ws = await hrStore.db.prepare("SELECT id FROM organizations WHERE slug=?").get(WORKSPACE_SLUG);
      hrOrgId = ws ? String(ws.id) : null;
      say(`HR Studio: directory brought in line with the ERP (${hr.created} added, ${hr.updated} updated).`);
    } else say("HR Studio: not opened yet (no company workspace), so its directory was not brought in line. It catches up by itself when HR Studio is first opened.");
  } else say(`HR Studio: not available here${hrNote ? ` (${hrNote})` : ""}; its directory catches up by itself the next time HR Studio is opened.`);
  say("Payment Desk and Approvals lists: brought in line with the ERP's departments, branches, designations, staff and suppliers.");

  // 8. HR-only employees, through HR Studio's own checks and store.
  if (p.hrOnly.length) {
    if (!hrStore || !hrOrgId) {
      report.notImported.push(`HR-only employees: ${p.hrOnly.length} not imported, because HR Studio ${hrStore ? "has not been opened yet (open it once as an Admin)" : `is not available here${hrNote ? ` (${hrNote})` : ""}`}. Run the import again afterwards.`);
    } else {
      const t = T(TAB.hrOnly);
      const actor: Actor = { id: "onboarding-import", orgId: hrOrgId, name: "Onboarding import", email: "", accessRole: "owner", employeeId: null, mustChangePassword: false };
      for (const h of p.hrOnly) {
        try {
          const cur = (await hrStore.list(hrOrgId, "employees")).find((e) => lower(e.email) === h.email);
          const fields = { name: h.name, email: h.email, role: h.designation, department: h.department, contact: h.phone, hireDate: h.joiningDate };
          if (!cur) {
            const body = { ...fields, avatar: "", salary: { basic: 0, hra: 0, allowances: 0, deductions: 0 }, status: "Active" };
            await hrStore.save(actor, "employees", await validateRecord(hrStore, actor, "employees", body));
            t.added++;
          } else if (cur.erpUserId) {
            throw new UserFacingError(`${h.email} is an ERP user's HR record: change them in the Staff tab instead.`);
          } else if ((Object.keys(fields) as (keyof typeof fields)[]).every((k) => String(cur[k] ?? "") === String(fields[k]))) {
            t.unchanged++;
          } else {
            // As HR Studio's own PATCH /api/records/employees/:id does.
            await hrStore.save(actor, "employees", await validateRecord(hrStore, actor, "employees", { ...cur, ...fields }, cur), String(cur.id), Number(cur.version));
            t.changed++;
          }
        } catch (e) {
          problem(TAB.hrOnly, h.row, e);
        }
      }
    }
  }

  // The summary.
  for (const [tab, x] of Object.entries(report.tallies)) say(`${tab}: ${x.added} added, ${x.changed} changed, ${x.unchanged} already up to date.`);
  report.notImported.push(
    "Vendor bank details: not in the sheet. The Payment Desk has no writer for typing them in; it remembers a vendor's bank account from its first paid bank-transfer Payment Advice.",
    "Approval levels: written straight to the saved levels (the same table and checks as Settings > Approvals), so the Approvals audit log has no entry for them.",
  );
}

/** The report as plain text for the terminal (never contains a password). */
export function formatReport(r: ImportReport): string {
  const out = [...r.lines];
  if (r.problems.length) {
    out.push("", "Problems:");
    for (const x of r.problems) out.push(`  ${x.tab}${x.row ? ` row ${x.row}` : ""}: ${x.message}`);
  }
  if (r.needsPassword.length) {
    out.push("", `Sign-in: ${r.needsPassword.length} ${r.needsPassword.length === 1 ? "person has" : "people have"} a sign-in with a temporary password nobody has seen. Open Settings > Users, choose each person and use "Reset password": it shows a temporary password once, to give to them (they choose their own at first sign-in):`);
    for (const x of r.needsPassword) out.push(`  ${x.name} <${x.email}>`);
  }
  if (r.applied && r.notImported.length) {
    out.push("", "Not imported, and why:");
    for (const x of r.notImported) out.push(`  - ${x}`);
  }
  return out.join("\n");
}
