/**
 * Puts a Who's Who plan (whos-who-plan.ts) into one HR Studio workspace, through HR Studio's own code only:
 *  - departments: updateCompanySettings (the body of PATCH /api/company: its validation, version check, "department in use" guard, audit);
 *  - the "Notes" field: updateSuiteConfig (the body of PATCH /api/suite/config), HR Studio's own custom-field mechanism;
 *  - employees: validateRecord + store.save, the path of POST /api/records/employees, so HR Studio's rules decide what is valid and its
 *    own history ("Employee created") is written. Nothing here writes SQL into HR Studio's tables.
 *
 * Everything happens in ONE transaction. A dry run does exactly the same work and then rolls the transaction back, so what it reports
 * is what an --apply would do, and it leaves nothing behind (not even audit lines).
 *
 * Re-running is safe: people are matched by email (only when the person has one), else by exact name; the second run finds everything
 * in place and writes nothing. What HR changed after the import is never overwritten: an employee whose history holds anything but this
 * import's own lines is only compared and reported.
 *
 * An employee's email is optional in HR Studio. A person the website gives only a shared mailbox is created with an EMPTY email (the
 * mailbox is in their note); two such people never match each other (no email is never a match). When a personal address is supplied
 * later (options.emails) and the matched employee's email is empty, ONLY the email is filled in: that is done even for an employee HR has
 * edited (it changes nothing else), and an existing non-empty email is never replaced.
 */
import { HttpError, type Actor, type Store } from "@/lib/hrstudio/server/store";
import { validateRecord } from "@/lib/hrstudio/server/validation";
import { config, today } from "@/lib/hrstudio/server/suite-domain";
import { updateCompanySettings, updateSuiteConfig } from "@/lib/hrstudio/server/company-settings";
import { DEMO_SLUG, isDemoWorkspace } from "@/lib/hrstudio/server/demo-access";
import { noteText, normalName, planWhosWho, applyEmailOverrides, type PlannedPerson, type Plan, type WhosWhoFile } from "./whos-who-plan";

/** The name HR Studio's history and audit show for this import. */
export const IMPORT_ACTOR_NAME = "Who's Who import";
const IMPORT_ACTOR_ID = "whos-who-import";
export const NOTES_KEY = "notes";

export const importActor = (orgId: string): Actor => ({
  id: IMPORT_ACTOR_ID,
  orgId,
  name: IMPORT_ACTOR_NAME,
  email: "",
  accessRole: "owner",
  employeeId: null,
  mustChangePassword: false,
});

export interface RunOptions {
  /** false: do everything, then roll back (the default of the command). */
  apply: boolean;
  /** Keep HR Studio's other departments that nobody uses (default: they are dropped, so the workspace shows the 15 of the website). */
  keepOtherDepartments?: boolean;
  /** Create and fill HR Studio's "Notes" custom field (default true). */
  withNotes?: boolean;
  /** Real personal addresses to fill in for people the website gives only a shared mailbox: { "Name": "address" } (only an empty email is filled). */
  emails?: Record<string, string>;
}

export type PersonAction = "create" | "update" | "unchanged" | "exists-edited" | "error";
export interface PersonResult {
  name: string;
  department: string;
  /** The person's email as the plan has it (null: none, the employee has an empty email). */
  email: string | null;
  action: PersonAction;
  /** Why (for error), or what was changed / what differs (for update and exists-edited). */
  details: string[];
  matchedBy?: "email" | "name";
}
export interface RunReport {
  workspaceSlug: string;
  company: string;
  applied: boolean;
  warnings: string[];
  departments: { before: string[]; after: string[]; added: string[]; removed: string[]; keptInUse: string[] };
  notesField: "created" | "exists" | "not requested" | "unusable";
  people: PersonResult[];
  /** Per home department: people the plan has, and how many of them are in the workspace after the run. */
  perDepartment: { department: string; asListed: number; people: number; inWorkspace: number }[];
  plan: Plan;
  joiningDate: string;
}

class DryRun extends Error {
  constructor(readonly report: RunReport) {
    super("dry run");
  }
}

const lower = (v: unknown) => String(v ?? "").trim().toLowerCase();

/** Employee ids whose whole history is this import's own, and ids this import created (for --list). */
async function importHistory(store: Store, orgId: string) {
  const events = await store.list(orgId, "employeeHistory");
  const by = new Map<string, Record<string, unknown>[]>();
  for (const e of events) by.set(e.employeeId, [...(by.get(e.employeeId) ?? []), e]);
  const owned = new Set<string>();
  const created = new Set<string>();
  for (const [id, list] of by) {
    if (list.some((e) => e.action === "Employee created" && e.changedBy === IMPORT_ACTOR_NAME)) created.add(id);
    if (list.length && list.every((e) => e.changedBy === IMPORT_ACTOR_NAME)) owned.add(id);
  }
  return { owned, created };
}

/** The employees this import created (--list): who, where, and whether HR has changed them since. */
export async function listImported(store: Store, orgId: string) {
  const { owned, created } = await importHistory(store, orgId);
  return (await store.list(orgId, "employees"))
    .filter((e) => created.has(e.id))
    .map((e) => ({ id: String(e.id), name: String(e.name), email: String(e.email ?? ""), department: String(e.department), status: String(e.status), version: Number(e.version), editedSince: !owned.has(e.id) }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export async function findWorkspace(store: Store, slug: string): Promise<{ id: string; slug: string } | null> {
  const row = await store.db.prepare("SELECT id,slug FROM organizations WHERE slug=?").get(slug);
  return row ? { id: String(row.id), slug: String(row.slug) } : null;
}

/** Refuses the sample workspace, by slug and by its sample-account allowlist. */
export async function assertCompanyWorkspace(store: Store, ws: { id: string; slug: string }) {
  if (ws.slug === DEMO_SLUG || (await isDemoWorkspace(store, ws.id)))
    throw new Error("This is the sample (demo) workspace. The Who's Who import never touches it.");
}

const same = (a: string, b: string) => a === b;

export async function runImport(store: Store, ws: { id: string; slug: string }, file: WhosWhoFile, options: RunOptions): Promise<RunReport> {
  await assertCompanyWorkspace(store, ws);
  const orgId = ws.id;
  const actor = importActor(orgId);
  let plan = planWhosWho(file);
  const warnings: string[] = [];
  if (options.emails) {
    const r = applyEmailOverrides(plan, options.emails);
    plan = r.plan;
    warnings.push(...r.warnings);
  }
  const withNotes = options.withNotes !== false;

  const run = async (): Promise<RunReport> => {
    const company0 = await store.company(orgId);
    const joiningDate = await today(store, orgId);
    const employees0 = await store.list(orgId, "employees");
    const jobs0 = await store.list(orgId, "jobs");

    // 1. Departments: the website's, in page order, then (only) the others that people or jobs still use. No rename, no delete in use.
    const before: string[] = company0.departments ?? [];
    const inUse = new Set([...employees0, ...jobs0].map((r) => String(r.department)));
    const site = file.departmentsInPageOrder;
    const siteLower = new Map(site.map((d) => [d.toLowerCase(), d]));
    const keptInUse: string[] = [];
    const desired: string[] = [];
    for (const d of site) {
      // A department that people use under the same name in other letters keeps its spelling (renaming one in use is not allowed).
      const clash = before.find((b) => b.toLowerCase() === d.toLowerCase() && b !== d && inUse.has(b));
      desired.push(clash ?? d);
      if (clash) warnings.push(`Department "${clash}" is in use and kept as spelled; the website says "${d}".`);
    }
    for (const b of before) {
      if (desired.includes(b) || siteLower.has(b.toLowerCase())) continue;
      if (inUse.has(b) || options.keepOtherDepartments) {
        desired.push(b);
        if (inUse.has(b)) keptInUse.push(b);
      }
    }
    const added = desired.filter((d) => !before.includes(d));
    const removed = before.filter((d) => !desired.includes(d));
    if (desired.join("\u0000") !== before.join("\u0000"))
      await updateCompanySettings(store, actor, {
        version: company0.version,
        name: company0.name,
        timezone: company0.timezone,
        leaveTypes: company0.leaveTypes,
        departments: desired,
      });

    // 2. HR Studio's own custom field "Notes" (text, optional), for the notes of section 3 of ACDRI-PEOPLE-IMPORT.md.
    let notesField: RunReport["notesField"] = "not requested";
    if (withNotes) {
      const suite = await config(store, orgId);
      const fields = suite.customFields as { key: string; type: string }[];
      const have = fields.find((f) => f.key === NOTES_KEY);
      if (have && have.type !== "text") {
        notesField = "unusable";
        warnings.push(`A custom field with the key "${NOTES_KEY}" exists but is not a text field: the notes are only in the report.`);
      } else if (have) notesField = "exists";
      else if (fields.length >= 30) {
        notesField = "unusable";
        warnings.push("HR Studio allows 30 custom fields and all are used: the notes are only in the report.");
      } else {
        const company = await store.company(orgId);
        await updateSuiteConfig(store, actor, {
          version: company.version,
          settings: { customFields: [...suite.customFields, { key: NOTES_KEY, label: "Notes", type: "text", required: false, options: [] }] },
        });
        notesField = "created";
      }
    }
    const writeNotes = notesField === "created" || notesField === "exists";

    // 3. People.
    const { owned } = await importHistory(store, orgId);
    const results: PersonResult[] = [];
    const inWorkspace = new Set<string>();
    const present = await store.list(orgId, "employees");
    const find = (p: PlannedPerson) => {
      // No email is never a match: only a person who has an address is matched by it, everyone else by exact name.
      const byEmail = p.email ? present.find((e) => !!lower(e.email) && lower(e.email) === lower(p.email)) : undefined;
      if (byEmail) return { e: byEmail, by: "email" as const };
      const byName = present.find((e) => normalName(String(e.name)) === p.key);
      return byName ? { e: byName, by: "name" as const } : null;
    };
    const noteOf = (p: PlannedPerson, joining: string) => noteText(p, file, joining);

    for (const p of plan.people) {
      const base = { name: p.name, department: p.homeDepartment, email: p.email };
      const hit = find(p);
      if (!hit) {
        try {
          const record = await validateRecord(store, actor, "employees", {
            name: p.name,
            email: p.email ?? "",
            role: p.designation,
            department: p.homeDepartment,
            contact: p.phone,
            hireDate: joiningDate,
            status: "Active",
            avatar: "",
            salary: { basic: 0, hra: 0, allowances: 0, deductions: 0 },
            customFields: writeNotes ? { [NOTES_KEY]: noteOf(p, joiningDate) } : {},
          });
          const saved = await store.save(actor, "employees", record);
          present.push(saved);
          inWorkspace.add(p.key);
          results.push({ ...base, action: "create", details: [] });
        } catch (error) {
          if (!(error instanceof HttpError) || error.status >= 500) throw error;
          results.push({ ...base, action: "error", details: [error.message] });
        }
        continue;
      }

      inWorkspace.add(p.key);
      const e = hit.e;
      const mine = owned.has(String(e.id));
      const wantJoining = String(e.hireDate);
      const want = {
        role: p.designation,
        department: p.homeDepartment,
        contact: p.phone,
        notes: noteOf(p, wantJoining),
      };
      // The email: only an EMPTY email is ever filled (from the website or the --emails file); an existing one is never replaced.
      const haveEmail = !!lower(e.email);
      const fill = !!p.email && !haveEmail;
      const emailClash = fill ? present.find((o) => o !== e && lower(o.email) === lower(p.email)) : undefined;
      const emailDiffers = !!p.email && haveEmail && lower(e.email) !== lower(p.email);
      // Everything else is the import's to keep in line only while HR has not touched the employee.
      const differences: string[] = [];
      if (!same(String(e.role), want.role)) differences.push(`designation "${e.role}" -> "${want.role}"`);
      if (!same(String(e.department), want.department)) differences.push(`department "${e.department}" -> "${want.department}"`);
      if (!same(String(e.contact), want.contact)) differences.push(`phone "${e.contact}" -> "${want.contact}"`);
      if (writeNotes && String(e.customFields?.[NOTES_KEY] ?? "") !== want.notes) differences.push("notes");
      const edits = mine ? [...differences] : [];
      // Never written, only shown: an existing email is not replaced, and a person matched by email must be the same person.
      if (emailDiffers) differences.push(`email "${e.email}" differs from "${p.email}" (an existing email is never replaced)`);
      if (hit.by === "email" && normalName(String(e.name)) !== p.key) differences.push(`the name here is "${e.name}", the website says "${p.name}" (matched by the email address)`);
      const fills = fill ? [`email "" -> "${p.email}"`] : [];
      if (!differences.length && !fills.length) {
        results.push({ ...base, action: "unchanged", details: [], matchedBy: hit.by });
        continue;
      }
      if (!fills.length && !edits.length) {
        // Not the import's own, or changed by HR since: never overwritten, only reported.
        results.push({ ...base, action: "exists-edited", details: differences, matchedBy: hit.by });
        continue;
      }
      if (emailClash) {
        results.push({ ...base, action: "error", details: [`${p.email} already belongs to ${emailClash.name}: the email of ${p.name} was left empty.`] });
        continue;
      }
      try {
        const record = await validateRecord(
          store,
          actor,
          "employees",
          {
            ...e,
            ...(edits.length ? { role: want.role, department: want.department, contact: want.contact } : {}),
            email: fill ? p.email : String(e.email ?? ""),
            customFields: edits.length && writeNotes ? { ...(e.customFields ?? {}), [NOTES_KEY]: want.notes } : (e.customFields ?? {}),
          },
          e,
        );
        const saved = await store.save(actor, "employees", record, String(e.id), Number(e.version));
        present.splice(present.indexOf(e), 1, saved);
        const left = differences.filter((d) => !edits.includes(d)).map((d) => `not changed: ${d}`);
        results.push({ ...base, action: "update", details: [...fills, ...edits, ...left], matchedBy: hit.by });
      } catch (error) {
        if (!(error instanceof HttpError) || error.status >= 500) throw error;
        results.push({ ...base, action: "error", details: [error.message] });
      }
    }

    const perDepartment = site.map((department) => ({
      department,
      asListed: plan.countsAsListed[department] ?? 0,
      people: plan.countsByHome[department] ?? 0,
      inWorkspace: plan.people.filter((p) => p.homeDepartment === department && inWorkspace.has(p.key)).length,
    }));
    const company = await store.company(orgId);
    return {
      workspaceSlug: ws.slug,
      company: String(company.name),
      applied: options.apply,
      warnings,
      departments: { before, after: company.departments, added, removed, keptInUse },
      notesField,
      people: results,
      perDepartment,
      plan,
      joiningDate,
    };
  };

  try {
    return await store.transaction(async () => {
      const report = await run();
      if (!options.apply) throw new DryRun(report);
      return report;
    });
  } catch (error) {
    if (error instanceof DryRun) return error.report;
    throw error;
  }
}
