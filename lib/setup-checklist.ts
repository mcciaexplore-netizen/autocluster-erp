/**
 * Home's "Set-up checklist" for admins (settings.edit): what a new copy of the ERP still needs, each item ticking itself from
 * the data. Only cheap counts. Items for modules that are switched off are left out (their permissions are gone from the
 * admin's access, lib/auth/access.ts). The card disappears once every item shown is done.
 *
 * Done when:
 *  - Departments      at least one department that is not one of the demo data's departments
 *  - Staff            more than one active person (someone besides the first Admin)
 *  - Approval levels  levels saved for the HR form and the Spending form (Budget can rightly have none: its level 1 is the requester's pick)
 *  - Payment Desk     an active organisation with at least one vendor or Recommending authority (its standard workflows exist from the start)
 *  - HR employees     HR Studio holds more than one employee (the first Admin is always there once HR Studio is opened)
 *  - Meal app link    Settings > Meals has the meal app's admin address
 */
import "server-only";
import { and, count, eq, inArray, isNull, notInArray, sql } from "drizzle-orm";
import { connection } from "next/server";
import { db } from "@/db";
import { appUsers, departments, settings } from "@/db/schema";
import { aprApproverRules } from "@/db/schema-approvals";
import { paAuthorities, paOrganizations, paVendors } from "@/db/schema-payadv";
import { can } from "@/lib/auth/can";
import { signedInUser } from "@/lib/auth/guard";

/**
 * The demo data's lab department codes (scripts/demo-data.ts DEPARTMENTS): a copy holding only these has not been set up yet.
 * The demo's office codes (ADM, FIN, HRD in scripts/demo-modules.ts) are left out: a real company may well use them.
 */
const DEMO_DEPARTMENT_CODES = ["RPT", "PPF", "ENV", "RPL", "MET", "EV"];

export interface ChecklistItem {
  key: string;
  label: string;
  hint: string;
  href: string;
  action: string;
  done: boolean;
}

const n = (rows: { n: number }[]) => Number(rows[0]?.n ?? 0);

async function hrEmployeeCount(): Promise<number> {
  // A local SQLite HR Studio (DATABASE_PATH) can't be counted from here: treated as not known (not done).
  if (process.env.DATABASE_PATH) return 0;
  const reg = await db.execute<{ t: string | null }>(sql`select to_regclass('hrstudio.records')::text as t`);
  if (!reg.rows[0]?.t) return 0;
  const r = await db.execute<{ n: number }>(sql`select count(*)::int as n from hrstudio.records where kind = 'employees'`);
  return Number(r.rows[0]?.n ?? 0);
}

/** null: not for this person (not an admin) or nothing left to do. */
export async function getSetupChecklist(): Promise<ChecklistItem[] | null> {
  await connection();
  const me = await signedInUser();
  if (!me || !can(me, "settings.edit")) return null;
  const on = { approvals: can(me, "approvals.use"), paydesk: can(me, "payadv.access"), hr: can(me, "hr.use"), meals: can(me, "meals.open") };

  const [depts, people, levels, paydesk, hr, meals] = await Promise.all([
    db.select({ n: count() }).from(departments).where(notInArray(departments.code, DEMO_DEPARTMENT_CODES)),
    db.select({ n: count() }).from(appUsers).where(and(isNull(appUsers.deactivatedAt), eq(appUsers.isDemo, false))),
    on.approvals
      ? db.selectDistinct({ t: aprApproverRules.requestType }).from(aprApproverRules).where(and(eq(aprApproverRules.active, true), inArray(aprApproverRules.requestType, ["hr", "expenditure_large"])))
      : Promise.resolve([]),
    on.paydesk
      ? db.execute<{ n: number }>(sql`select count(*)::int as n from ${paOrganizations} o where o.is_active and (exists (select 1 from ${paVendors} v where v.org_id = o.id) or exists (select 1 from ${paAuthorities} a where a.org_id = o.id))`)
      : Promise.resolve(null),
    on.hr ? hrEmployeeCount().catch(() => 0) : Promise.resolve(0),
    on.meals ? db.select({ url: settings.mealsAdminUrl }).from(settings).where(eq(settings.id, 1)) : Promise.resolve([]),
  ]);

  const items: ChecklistItem[] = [
    { key: "departments", label: "Departments", hint: "Add your own departments (tick Lab department for the labs).", href: "/settings/lists", action: "Open Lists", done: n(depts) > 0 },
    { key: "staff", label: "Staff", hint: "Add the people who work here, or import them from Excel.", href: "/settings/users", action: "Open Users", done: n(people) > 1 },
  ];
  if (on.approvals) items.push({ key: "levels", label: "Approval levels", hint: "Choose who approves HR and Spending requests.", href: "/settings/approvals/levels", action: "Open Approval levels", done: levels.length >= 2 });
  if (on.paydesk) items.push({ key: "paydesk", label: "Payment Desk set-up", hint: "Add vendors and Recommending authorities.", href: "/settings/payment-desk", action: "Open Payment Desk settings", done: Number(paydesk?.rows[0]?.n ?? 0) > 0 });
  if (on.hr) items.push({ key: "hr", label: "HR employees", hint: "Open HR Studio once; staff appear there by themselves.", href: "/hr", action: "Open HR Studio", done: hr > 1 });
  if (on.meals) items.push({ key: "meals", label: "Meal app link", hint: "Paste the meal app's addresses.", href: "/settings/meals", action: "Open Meals settings", done: !!meals[0]?.url });

  return items.every((i) => i.done) ? null : items;
}
