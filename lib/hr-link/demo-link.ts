import "server-only";
import { and, eq, isNotNull } from "drizzle-orm";
import { db } from "@/db";
import { appUsers } from "@/db/schema";
import { userProfiles } from "@/db/schema-attendance";
import { actorFrom } from "@/lib/hrstudio/server/auth";
import { updateCompanySettings } from "@/lib/hrstudio/server/company-settings";
import { DEMO_SLUG } from "@/lib/hrstudio/server/demo-access";
import type { Store } from "@/lib/hrstudio/server/store";
import { validateRecord } from "@/lib/hrstudio/server/validation";
import { normEmail } from "./rules";

/**
 * Demo only: makes the HR Studio SAMPLE workspace (mccia-demo) know the people of the ERP1 demo, so that the link has someone to match.
 * Run by hand after the two demo setups (npm run db:reset, npm run hrstudio:demo-create, npm run hrstudio:demo-populate):
 *
 *   npm run hrstudio:demo-link
 *
 * It ADDS one sample employee for each ERP1 demo person who can sign in (same email, so the match by email works), named "<Name> (Demo)" like
 * HR Studio's own samples, through HR Studio's own validation (validateRecord) and store. It also adds the leave types "Casual Leave" and
 * "Sick Leave" to the sample workspace (the same names Attendance uses; the link matches leave types by name), with the same yearly days.
 * Nothing existing is changed or removed: an employee whose email is already there is left alone, and running it again adds nothing.
 * It never runs on a real company's workspace: it needs the sample workspace and its demo access list, and the ERP1 demo people.
 */
const DEPARTMENT_OF: Record<string, string> = {
  "Demo Admin": "HR",
  "Sunita Joshi": "Operations",
  "Neha Kulkarni": "Member Services",
  "Vikram Shah": "Finance",
  "Board Member": "Management",
};
/** The visible name of the sample company. (It used to be named after a third party; no such name is shown any more.) */
const SAMPLE_COMPANY_NAME = "Demo \u2014 Fictional Company";
const LEAVE_TYPES: { leaveType: string; annualDays: number }[] = [
  { leaveType: "Casual Leave", annualDays: 12 },
  { leaveType: "Sick Leave", annualDays: 8 },
];

export interface DemoLinkResult {
  added: string[];
  alreadyThere: string[];
  leaveTypesAdded: string[];
  /** True when an older sample company name that mentioned a third party ("MCCIA Demo ...") was changed to the generic one. */
  renamed?: boolean;
}

export async function linkDemoWorkspace(store: Store): Promise<DemoLinkResult> {
  const org = await store.db.prepare("SELECT id FROM organizations WHERE slug=?").get(DEMO_SLUG);
  if (!org) throw new Error("HR Studio has no sample workspace here. Run npm run hrstudio:demo-create and npm run hrstudio:demo-populate first.");
  const orgId = String(org.id);
  if (!(await store.db.prepare("SELECT 1 FROM demo_access WHERE org_id=? LIMIT 1").get(orgId))) throw new Error("This is not the HR Studio sample workspace (it has no demo access list). Nothing was changed.");
  const ownerRow = await store.db.prepare("SELECT * FROM users WHERE org_id=? AND role='owner' AND active=1 ORDER BY rowid LIMIT 1").get(orgId);
  if (!ownerRow) throw new Error("The sample workspace has no owner account.");
  const owner = actorFrom(ownerRow);

  // The ERP1 demo people who can sign in, and when they joined (Attendance People), so the sample employee has a sensible joining date.
  const people = await db
    .select({ id: appUsers.id, name: appUsers.fullName, email: appUsers.email, joined: userProfiles.dateOfJoining })
    .from(appUsers)
    .leftJoin(userProfiles, eq(userProfiles.userId, appUsers.id))
    .where(and(eq(appUsers.isDemo, true), eq(appUsers.canSignIn, true), isNotNull(appUsers.email)));
  const result: DemoLinkResult = { added: [], alreadyThere: [], leaveTypesAdded: [] };

  await store.transaction(async () => {
    // An older sample company still carries its old visible name: renamed once, through HR Studio's own company-settings path.
    const named = await store.company(orgId);
    if (/^MCCIA\b/i.test(String(named.name))) {
      await updateCompanySettings(store, owner, { version: named.version, name: SAMPLE_COMPANY_NAME, timezone: named.timezone, departments: named.departments, leaveTypes: named.leaveTypes });
      result.renamed = true;
    }
    // Leave types and their yearly days (HR Studio's own validateConfig builds the policy list; the settings row is updated the way its
    // /api/company route and its demo builder do it).
    const company = await store.company(orgId);
    const missing = LEAVE_TYPES.filter((t) => !company.leaveTypes.includes(t.leaveType));
    if (missing.length) {
      const { validateConfig, config } = await import("@/lib/hrstudio/server/suite-domain");
      const update = (settings: unknown) => store.db.prepare("UPDATE organizations SET settings=?,version=version+1 WHERE id=?").run(JSON.stringify(settings), orgId);
      // The types first (a policy can only name a type the company has), then the policies through HR Studio's own validation.
      const withTypes = { ...company, leaveTypes: [...company.leaveTypes, ...missing.map((t) => t.leaveType)] };
      await update(withTypes);
      const current = await config(store, orgId);
      const policies = [...current.leavePolicies, ...missing.map((t) => ({ leaveType: t.leaveType, annualDays: t.annualDays, accrual: "Annual", excludeNonWorking: true, paid: true, carryForward: 0 }))];
      await update({ ...withTypes, suite: await validateConfig({ leavePolicies: policies }, store, owner) });
      result.leaveTypesAdded.push(...missing.map((t) => t.leaveType));
    }

    const have = new Set((await store.list(orgId, "employees")).map((e) => normEmail(e.email)).filter(Boolean));
    for (const p of people) {
      const email = normEmail(p.email);
      if (!email) continue;
      if (have.has(email)) {
        result.alreadyThere.push(p.name);
        continue;
      }
      const sample = await validateRecord(store, owner, "employees", {
        name: `${p.name} (Demo)`,
        email,
        role: "Fictional demo role",
        department: DEPARTMENT_OF[p.name] ?? "Operations",
        contact: "Fictional demo — no phone",
        hireDate: p.joined ?? "2025-04-01",
        status: "Active",
        avatar: "",
        salary: { basic: 20000, hra: 8000, allowances: 2000, deductions: 0 },
      });
      await store.save(owner, "employees", sample);
      result.added.push(p.name);
    }
  });
  return result;
}

