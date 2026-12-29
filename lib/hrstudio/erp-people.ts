/**
 * ERPOne: the ERP's people and departments are the single source for HR Studio's directory.
 *
 *  - Every ERP user gets an HR employee record (matched by email; an existing record with that email is adopted, not duplicated),
 *    except a person marked "Not an employee" in Settings > Users (a system sign-in such as the Admin): they have no employee record in
 *    HR's lists (Issue #90, Pratik's decision of 29 Dec 2026). A record they already have is
 *      - deleted when it has no history: nothing but the sync's own notes refers to it;
 *      - otherwise archived: it leaves HR's lists as it is and everything that refers to it stays (payroll, leave, attendance, documents,
 *        approvals, changes HR made). History is never deleted.
 *    When the switch goes off, the archived record comes back (or a new one is made), so there is always one record, never two. Their HR
 *    sign-in account still follows the ERP (on/off), so a deactivated ERP person cannot keep HR access.
 *  - The ERP-managed fields (name, email, department, designation when the ERP has one) follow the ERP; HR keeps everything else
 *    (salary, documents, manager, onboarding...).
 *  - A person deactivated in ERPOne has their HR Studio account switched off. Their employee record stays for HR to off-board.
 *  - HR's department list is the ERP's departments, plus any HR-only department still used by an employee HR added themselves.
 *  - HR can still add employees who don't use the ERP; those records are never touched here.
 *
 * Runs against the company workspace (slug WORKSPACE_SLUG) only, and only once it exists.
 */
import "server-only";
import type { Actor, Store } from "./server/store";
import { WORKSPACE_SLUG } from "./sso";

export interface ErpPerson {
  erpUserId: string;
  name: string;
  email: string | null;
  mobile: string | null;
  /** The person's first ERP department name; null when they work across all departments. */
  department: string | null;
  designation: string | null;
  /** yyyy-mm-dd: when they were added to the ERP (the hire date of a new record). */
  joined: string;
  active: boolean;
  /** "Not an employee" (Settings > Users): an ERP sign-in that is not a member of staff gets no employee record. */
  keepOutOfHr?: boolean;
}

export interface ErpDirectory {
  people: ErpPerson[];
  departments: string[];
}

/** The department of someone who works across all departments. */
export const GENERAL_DEPARTMENT = "General";

const lower = (v: unknown) => String(v ?? "").trim().toLowerCase();

export interface SyncResult {
  created: number;
  updated: number;
  switchedOff: number;
  /** HR accounts switched back on because the ERP reactivated the person. */
  switchedOn: number;
  /** "Not an employee": records without history that were deleted. */
  removed: number;
  /** "Not an employee": records with history that were archived. */
  archived: number;
  /** Archived records brought back because the switch went off. */
  restored: number;
}

const SYNC_NAME = "ERPOne";

/**
 * Does anything but the sync's own notes refer to this employee record? Every HR record that names it counts, whatever its kind (leave,
 * attendance, documents, payroll lines, approvals, assets, being somebody's manager...), and so does a change of the profile made by a
 * person in HR. Record ids are random, so finding the id anywhere in another record's data means that record refers to it.
 */
async function hasHistory(store: Store, orgId: string, id: string): Promise<boolean> {
  const others = await store.db.prepare("SELECT kind,data FROM records WHERE org_id=? AND id<>? AND (employee_id=? OR data LIKE ?)").all(orgId, id, id, `%${id}%`);
  return others.some((r) => r.kind !== "employeeHistory" || JSON.parse(String(r.data)).changedBy !== SYNC_NAME);
}

/** "Not an employee": takes one employee record out of HR's lists. Deleted without history, archived with it. */
async function takeOut(store: Store, actor: Actor, id: string): Promise<"removed" | "archived"> {
  return store.transaction(async () => {
    // The sign-in account stays as it is; only its link to the record goes (HR allows one account per record).
    await store.db.prepare("UPDATE users SET employee_id=NULL WHERE org_id=? AND employee_id=?").run(actor.orgId, id);
    if (await hasHistory(store, actor.orgId, id)) {
      await store.db.prepare("UPDATE records SET kind='archivedEmployees',version=version+1 WHERE org_id=? AND id=? AND kind='employees'").run(actor.orgId, id);
      await store.audit(actor, "Archived employees (not an employee)", id);
      return "archived";
    }
    await store.db.prepare("DELETE FROM records WHERE org_id=? AND kind='employeeHistory' AND employee_id=?").run(actor.orgId, id);
    await store.db.prepare("DELETE FROM records WHERE org_id=? AND kind='employees' AND id=?").run(actor.orgId, id);
    await store.audit(actor, "Deleted employees (not an employee, no history)", id);
    return "removed";
  });
}

export async function syncErpDirectory(store: Store, directory: ErpDirectory): Promise<SyncResult | null> {
  const org = await store.db.prepare("SELECT id,settings FROM organizations WHERE slug=?").get(WORKSPACE_SLUG);
  if (!org) return null;
  const orgId = String(org.id);
  const actor: Actor = { id: "erpone", orgId, name: SYNC_NAME, email: "", accessRole: "owner", employeeId: null, mustChangePassword: false };
  const result: SyncResult = { created: 0, updated: 0, switchedOff: 0, switchedOn: 0, removed: 0, archived: 0, restored: 0 };

  // 1. Departments: the ERP's list first, then HR-only ones that an employee still uses.
  const employees = await store.list(orgId, "employees");
  const settings = JSON.parse(String(org.settings));
  const inUse = new Set(employees.filter((e) => !e.erpUserId).map((e) => String(e.department)));
  const departments = [...new Set([...directory.departments, GENERAL_DEPARTMENT, ...((settings.departments as string[]) ?? []).filter((d) => inUse.has(d))])];
  if (JSON.stringify(departments) !== JSON.stringify(settings.departments)) {
    await store.db.prepare("UPDATE organizations SET settings=?,version=version+1 WHERE id=?").run(JSON.stringify({ ...settings, departments }), orgId);
  }

  // 2. One employee record per ERP person.
  const byErpId = new Map(employees.filter((e) => e.erpUserId).map((e) => [String(e.erpUserId), e]));
  const byEmail = new Map(employees.filter((e) => lower(e.email)).map((e) => [lower(e.email), e]));
  const archive = await store.list(orgId, "archivedEmployees");
  for (const person of directory.people) {
    const email = lower(person.email);
    let existing = byErpId.get(person.erpUserId) ?? (email ? byEmail.get(email) : undefined);
    if (person.keepOutOfHr) {
      // Every record that is theirs: by the ERP link and by the email (the two can be different records).
      const theirs = [...new Set([existing, email ? byEmail.get(email) : undefined])].filter((e) => !!e && (!e.erpUserId || String(e.erpUserId) === person.erpUserId));
      for (const record of theirs) result[await takeOut(store, actor, String(record.id))] += 1;
    } else {
      const old = archive.find((e) => String(e.erpUserId ?? "") === person.erpUserId) ?? (email ? archive.find((e) => !e.erpUserId && lower(e.email) === email) : undefined);
      // Back in HR: the archived record returns. A record made in the meantime gives way when it has no history of its own (never two).
      if (old && (!existing || !(await hasHistory(store, orgId, String(existing.id))))) {
        await store.transaction(async () => {
          if (existing) await takeOut(store, actor, String(existing.id));
          await store.db.prepare("UPDATE records SET kind='employees',version=version+1 WHERE org_id=? AND id=? AND kind='archivedEmployees'").run(orgId, old.id);
          await store.audit(actor, "Restored employees (an employee again)", String(old.id));
        });
        existing = await store.get(orgId, "employees", String(old.id));
        result.restored += 1;
      }
    }
    if (!email) continue;
    const department = person.department && departments.includes(person.department) ? person.department : GENERAL_DEPARTMENT;
    if (!person.active) {
      const off = await store.db.prepare("UPDATE users SET active=0 WHERE org_id=? AND lower(email)=? AND active=1").run(orgId, email);
      if (Number(off.changes) > 0) result.switchedOff += 1;
      continue;
    }
    // Reactivated in the ERP: their HR account comes back on too (the ERP decides whether an ERP person may sign in).
    const on = await store.db.prepare("UPDATE users SET active=1 WHERE org_id=? AND lower(email)=? AND active=0").run(orgId, email);
    if (Number(on.changes) > 0) result.switchedOn += 1;
    // Kept out of HR ("Not an employee" in Settings > Users): no record is made for them.
    if (person.keepOutOfHr) continue;
    if (!existing) {
      await store.save(actor, "employees", {
        name: person.name,
        email,
        role: person.designation || "Staff",
        department,
        contact: person.mobile || "",
        hireDate: person.joined,
        avatar: "",
        salary: { basic: 0, hra: 0, allowances: 0, deductions: 0 },
        status: "Active",
        erpUserId: person.erpUserId,
      });
      result.created += 1;
      continue;
    }
    const next = {
      ...existing,
      erpUserId: person.erpUserId,
      name: person.name,
      email,
      department,
      ...(person.designation ? { role: person.designation } : {}),
      ...(person.mobile && !existing.contact ? { contact: person.mobile } : {}),
    };
    const changed = ["erpUserId", "name", "email", "department", "role", "contact"].some((k) => String(next[k] ?? "") !== String(existing[k] ?? ""));
    if (changed) {
      await store.save(actor, "employees", next, String(existing.id), Number(existing.version));
      result.updated += 1;
    }
  }

  // 3. Link each HR Studio account that has no employee record yet to the record with its email.
  const records = await store.list(orgId, "employees");
  const taken = new Set((await store.db.prepare("SELECT employee_id FROM users WHERE org_id=? AND employee_id IS NOT NULL").all(orgId)).map((r) => String(r.employee_id)));
  for (const account of await store.db.prepare("SELECT id,email FROM users WHERE org_id=? AND employee_id IS NULL").all(orgId)) {
    const record = records.find((e) => lower(e.email) === lower(account.email) && !taken.has(String(e.id)));
    if (!record) continue;
    await store.db.prepare("UPDATE users SET employee_id=? WHERE id=? AND employee_id IS NULL").run(record.id, account.id);
    taken.add(String(record.id));
  }
  return result;
}
