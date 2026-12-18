/**
 * Importing the staff roster from Excel / CSV: the columns, and checking each row in plain words.
 * Pure (no database, no Excel library), so it can be tested and reused.
 *
 * Departments, branches, designations and Recommending Authorities must match names that already
 * exist in the organisation: an unknown name is reported as a problem and is NEVER created. The
 * save is all-or-nothing: if any row has a problem, nothing is imported.
 *
 * A person who is already on the roster (same email, or the same name when there is no email) is
 * updated with the cells that are filled in; blank cells leave what is stored untouched.
 */
import { nameKey } from "../masters/validation";
import type { ImportColumn, RawRow } from "./table";

export const STAFF_COLUMNS = [
  { key: "fullName", header: "Full name", required: true, width: 28, example: "Example Person", aliases: ["name", "staffname", "employeename", "employee", "staffmember"] },
  { key: "email", header: "Email", required: false, width: 30, example: "example.person@example.org", aliases: ["emailid", "emailaddress", "mail"] },
  { key: "department", header: "Department", required: false, width: 22, example: "Accounts", aliases: ["dept"] },
  { key: "branch", header: "Branch", required: false, width: 20, example: "Head Office", aliases: ["location", "office"] },
  { key: "designation", header: "Designation", required: false, width: 24, example: "Executive", aliases: ["title", "position", "post"] },
  { key: "reportingManager", header: "Reporting manager", required: false, width: 26, example: "", aliases: ["manager", "reportsto", "reportingto", "supervisor"] },
  { key: "firstAuthority", header: "First recommending authority", required: false, width: 28, example: "", aliases: ["recommendedby", "recommendingauthority", "firstauthority", "authority", "authority1", "recommender"] },
  { key: "secondAuthority", header: "Second recommending authority", required: false, width: 28, example: "", aliases: ["secondauthority", "authority2", "secondrecommender"] },
  { key: "active", header: "Active (Yes/No)", required: false, width: 14, example: "Yes", aliases: ["isactive", "status"] },
] as const satisfies readonly ImportColumn[];

export type StaffKey = (typeof STAFF_COLUMNS)[number]["key"];
export type StaffRawRow = RawRow<StaffKey>;
export const MAX_STAFF_IMPORT_ROWS = 1000;

export interface StaffImportLists {
  departments: { id: string; name: string; code: string | null; isActive: boolean }[];
  branches: { id: string; name: string; code: string | null; isActive: boolean }[];
  designations: { id: string; name: string; isActive: boolean }[];
  authorities: { id: string; name: string; email: string | null; isActive: boolean }[];
  /** The roster as it is now. */
  employees: { id: string; fullName: string; email: string | null; isActive: boolean; reportingManagerId: string | null }[];
}

/** What the writer needs for one row. `undefined` = leave as it is (a new person gets the default). */
export interface StaffImportInput {
  rowNo: number;
  existingId: string | null;
  fullName: string;
  email?: string | null;
  departmentId?: string | null;
  branchId?: string | null;
  designationId?: string | null;
  /** An existing employee, or another row of the same file (by its row number). */
  manager?: { employeeId: string } | { rowNo: number };
  /** The authorities in order (one or two). undefined = leave the person's authorities as they are. */
  authorityIds?: string[];
  isActive?: boolean;
}

export interface CheckedStaffRow {
  rowNo: number;
  raw: StaffRawRow;
  input: StaffImportInput | null;
  /** "add" a new person, "update" someone already on the roster. */
  action: "add" | "update" | null;
  problems: string[];
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const clean = (v: string | undefined) => {
  const t = (v ?? "").trim().replace(/\s+/g, " ");
  return t || null;
};
const names = (items: string[], max = 12) => (items.length > max ? `${items.slice(0, max).join(", ")} and ${items.length - max} more` : items.join(", "));

/** "Yes", "no", "Active", "inactive", "true", "1"... -> true / false; null when it isn't one of those. */
export function parseYesNo(v: string | null): boolean | null {
  if (v == null) return null;
  const t = v.trim().toLowerCase();
  if (["yes", "y", "true", "1", "active"].includes(t)) return true;
  if (["no", "n", "false", "0", "inactive", "not active"].includes(t)) return false;
  return null;
}

/** A row the template's example came from, left in by mistake: skipped. */
export function isStaffExampleRow(raw: StaffRawRow): boolean {
  return (raw.fullName ?? "").trim() === STAFF_COLUMNS[0].example && (raw.email ?? "").trim().toLowerCase() === STAFF_COLUMNS[1].example;
}

type Person = { key: string; name: string; email: string | null; active: boolean; managerKey: string | null };

/** Checks every row of the file against the organisation's lists. Every problem is a full sentence starting "Row N:". */
export function checkStaffRows(rows: { rowNo: number; raw: StaffRawRow }[], lists: StaffImportLists): CheckedStaffRow[] {
  const byEmail = new Map<string, StaffImportLists["employees"]>();
  const byName = new Map<string, StaffImportLists["employees"]>();
  for (const e of lists.employees) {
    if (e.email) byEmail.set(e.email.toLowerCase(), [...(byEmail.get(e.email.toLowerCase()) ?? []), e]);
    byName.set(nameKey(e.fullName), [...(byName.get(nameKey(e.fullName)) ?? []), e]);
  }

  const problems = new Map<number, string[]>(rows.map((r) => [r.rowNo, []]));
  const bad = (rowNo: number, msg: string) => problems.get(rowNo)!.push(`Row ${rowNo}: ${msg}`);

  // Pass 1: who is each row (new, or someone already on the roster)?
  interface Step {
    rowNo: number;
    raw: StaffRawRow;
    name: string | null;
    email: string | null;
    existing: StaffImportLists["employees"][number] | null;
    key: string;
  }
  const steps: Step[] = rows.map(({ rowNo, raw }) => {
    const name = clean(raw.fullName);
    if (!name) bad(rowNo, "the full name is missing.");
    else if (name.length > 150) bad(rowNo, "the full name is too long (keep it under 150 characters).");
    const emailText = clean(raw.email);
    const email = emailText?.toLowerCase() ?? null;
    if (email && !EMAIL_RE.test(email)) bad(rowNo, `email “${email}” doesn't look right, e.g. name@company.com.`);
    let existing: Step["existing"] = null;
    if (name) {
      if (email) {
        const hit = byEmail.get(email) ?? [];
        if (hit.length === 1) existing = hit[0];
        else if (hit.length > 1) bad(rowNo, `more than one person on the roster has the email ${email}. Fix that in Staff first.`);
        else {
          const sameName = (byName.get(nameKey(name)) ?? []).filter((e) => !e.email);
          if (sameName.length === 1) existing = sameName[0];
          else if (sameName.length > 1) bad(rowNo, `${sameName.length} people on the roster are called “${name}” and none has an email, so this row can't tell which one it is.`);
        }
      } else {
        const sameName = byName.get(nameKey(name)) ?? [];
        if (sameName.length === 1) existing = sameName[0];
        else if (sameName.length > 1) bad(rowNo, `${sameName.length} people on the roster are called “${name}”. Add the person's email to this row so it can tell which one it is.`);
      }
    }
    const key = existing ? existing.id : email ? `email:${email}` : `name:${nameKey(name ?? "")}`;
    return { rowNo, raw, name, email, existing, key };
  });

  // The same person twice in the file.
  const firstSeen = new Map<string, number>();
  for (const s of steps) {
    if (!s.name) continue;
    const seen = firstSeen.get(s.key);
    if (seen !== undefined) bad(s.rowNo, `“${s.name}” is already on row ${seen}. Each person should appear once.`);
    else firstSeen.set(s.key, s.rowNo);
  }

  // Everyone the file or the roster mentions, for reporting-manager lookups and the loop check.
  const people = new Map<string, Person>();
  for (const e of lists.employees) people.set(e.id, { key: e.id, name: e.fullName, email: e.email?.toLowerCase() ?? null, active: e.isActive, managerKey: e.reportingManagerId });
  for (const s of steps) {
    if (!s.name || s.existing) continue;
    const key = `row:${s.rowNo}`;
    const active = parseYesNo(clean(s.raw.active)) ?? true;
    people.set(key, { key, name: s.name, email: s.email, active, managerKey: null });
  }
  const personKeyOfRow = (s: Step) => (s.existing ? s.existing.id : `row:${s.rowNo}`);

  const drafts: { step: Step; departmentId: string | null | undefined; branchId: string | null | undefined; designationId: string | null | undefined; authorityIds: string[] | undefined; active: boolean | null }[] = [];
  const managerOf = new Map<string, string | null>(); // final reporting manager per file row's person
  const resolved = new Map<number, StaffImportInput["manager"]>();

  for (const s of steps) {
    const { rowNo, raw } = s;
    const v = (k: StaffKey) => clean(raw[k]);

    const pick = <T extends { id: string; name: string; isActive: boolean; code?: string | null }>(label: string, text: string | null, items: T[], where: string): string | null | undefined => {
      if (!text) return undefined;
      const hit = items.find((x) => nameKey(x.name) === nameKey(text) || (x.code && nameKey(x.code) === nameKey(text)));
      if (!hit) {
        const active = items.filter((x) => x.isActive).map((x) => x.name);
        bad(rowNo, `${label} “${text}” isn't set up. ${active.length ? `Use one of: ${names(active)}. ` : ""}Add it in ${where} first, or leave it empty.`);
        return undefined;
      }
      if (!hit.isActive) {
        bad(rowNo, `${label} “${hit.name}” is switched off. Switch it on in ${where} first, or choose another one.`);
        return undefined;
      }
      return hit.id;
    };

    const departmentId = pick("department", v("department"), lists.departments, "Back office > Departments");
    const branchId = pick("branch", v("branch"), lists.branches, "Back office > Branches");
    const designationId = pick("designation", v("designation"), lists.designations, "Back office > Designations");

    // Authorities.
    const firstText = v("firstAuthority");
    const secondText = v("secondAuthority");
    const findAuthority = (text: string) => lists.authorities.find((a) => nameKey(a.name) === nameKey(text) || (a.email && a.email.toLowerCase() === text.toLowerCase()));
    let authorityIds: string[] | undefined;
    if (secondText && !firstText) bad(rowNo, "a second recommending authority needs a first one too.");
    else if (firstText) {
      const ids: string[] = [];
      for (const [label, text] of [["recommending authority", firstText], ...(secondText ? [["second recommending authority", secondText]] : [])] as [string, string][]) {
        const a = findAuthority(text);
        if (!a) {
          const active = lists.authorities.filter((x) => x.isActive).map((x) => x.name);
          bad(rowNo, `${label} “${text}” isn't set up. ${active.length ? `Use one of: ${names(active)}. ` : ""}Add it under Recommending Authorities in Staff first, or leave it empty.`);
        } else if (!a.isActive) bad(rowNo, `${label} “${a.name}” is switched off. Switch it on first, or choose another one.`);
        else ids.push(a.id);
      }
      if (ids.length === 2 && ids[0] === ids[1]) bad(rowNo, "the second recommending authority must be different from the first.");
      if (ids.length === (secondText ? 2 : 1) && ids[0] !== ids[1]) authorityIds = ids;
    }

    // Active.
    const activeText = v("active");
    const active = parseYesNo(activeText);
    if (activeText && active === null) bad(rowNo, `Active should be Yes or No (it says “${activeText}”).`);

    // Reporting manager: by name or email, among the roster and this file.
    const managerText = v("reportingManager");
    if (managerText) {
      const lower = managerText.toLowerCase();
      const found = [...people.values()].filter((p) => (p.email && p.email === lower) || nameKey(p.name) === nameKey(managerText));
      // A person of this file who is already on the roster appears once (as the roster entry).
      const keys = [...new Set(found.map((p) => p.key))];
      const me = personKeyOfRow(s);
      if (!keys.length) bad(rowNo, `reporting manager “${managerText}” isn't on the roster or in this file. Add them first, or leave it empty.`);
      else if (keys.length > 1) bad(rowNo, `more than one person is called “${managerText}”. Use their email address in the Reporting manager column.`);
      else if (keys[0] === me) bad(rowNo, "a person can't be their own reporting manager.");
      else {
        const m = people.get(keys[0])!;
        if (!m.active) bad(rowNo, `reporting manager “${m.name}” is not active.`);
        else {
          resolved.set(rowNo, keys[0].startsWith("row:") ? { rowNo: Number(keys[0].slice(4)) } : { employeeId: keys[0] });
          managerOf.set(me, keys[0]);
        }
      }
    }

    drafts.push({ step: s, departmentId, branchId, designationId, authorityIds, active });
  }

  // Loops: A reports to B and B reports to A (through the roster and this file).
  const finalManager = (key: string): string | null => (managerOf.has(key) ? managerOf.get(key)! : (people.get(key)?.managerKey ?? null));
  for (const s of steps) {
    if (!s.name || !managerOf.has(personKeyOfRow(s))) continue;
    const me = personKeyOfRow(s);
    const seen = new Set<string>([me]);
    for (let at = finalManager(me); at; at = finalManager(at)) {
      if (at === me) {
        bad(s.rowNo, "this reporting manager already reports (directly or through others) to this person, so they would report to each other.");
        break;
      }
      if (seen.has(at)) break;
      seen.add(at);
    }
  }

  // Build the final rows.
  return drafts.map(({ step: s, departmentId, branchId, designationId, authorityIds, active }) => {
    const p = problems.get(s.rowNo)!;
    const manager = resolved.get(s.rowNo);
    const input: StaffImportInput | null =
      p.length || !s.name
        ? null
        : {
            rowNo: s.rowNo,
            existingId: s.existing?.id ?? null,
            fullName: s.name,
            ...(s.email ? { email: s.email } : {}),
            ...(departmentId ? { departmentId } : {}),
            ...(branchId ? { branchId } : {}),
            ...(designationId ? { designationId } : {}),
            ...(manager ? { manager } : {}),
            ...(authorityIds ? { authorityIds } : {}),
            ...(active !== null ? { isActive: active } : {}),
          };
    return { rowNo: s.rowNo, raw: s.raw, input, action: s.existing ? ("update" as const) : ("add" as const), problems: p };
  });
}
