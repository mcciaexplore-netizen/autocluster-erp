/**
 * Website routing (Settings > Website): each website topic → a department, a default person and
 * an optional team inbox. Starts as the website's own map (WEBSITE-BACKOFFICE-MAP.md section 3),
 * with EV for battery testing and people picked by role for topics without a department.
 * Plain Node: used by the website API, the scheduled job, scripts and tests.
 */
import { and, asc, eq, isNull, ne, sql } from "drizzle-orm";
import type { DB } from "../../db/client";
import { appUsers, departments, roles, teamMembers, userRoles, websiteRoutes } from "../../db/schema";
import { CAREERS_SERVICE_ID } from "../careers/applications";
import { WEBSITE_SERVICES } from "../website-import";

/** Who gets a topic that has no department (decision 4). */
export const DEFAULT_ROUTE_ROLE: Record<string, string> = {
  "venue-hire": "Venue manager",
  training: "Training coordinator",
  careers: "HR",
  tenders: "Marketing",
  "incubation-centre": "Marketing",
  "design-centre": "Marketing",
  general: "Marketing",
};

export interface WebsiteRoute {
  serviceId: string;
  label: string;
  deptCode: string | null;
  assigneeId: string | null;
  notifyEmail: string | null;
}

/** The first active person holding this role (by the team's order), or null. */
async function firstWithRole(db: DB, roleName: string): Promise<string | null> {
  const [r] = await db
    .select({ id: teamMembers.id })
    .from(teamMembers)
    .innerJoin(appUsers, and(eq(appUsers.teamMemberId, teamMembers.id), isNull(appUsers.deactivatedAt)))
    .innerJoin(userRoles, eq(userRoles.userId, appUsers.id))
    .innerJoin(roles, eq(roles.id, userRoles.roleId))
    .where(and(eq(teamMembers.isActive, true), eq(roles.name, roleName)))
    .orderBy(asc(teamMembers.sortOrder), asc(teamMembers.name))
    .limit(1);
  return r?.id ?? null;
}

/** Adds any website topic missing from the map, with its default department and person. Never changes saved rows. */
export async function ensureWebsiteRoutes(db: DB): Promise<void> {
  const have = new Set((await db.select({ id: websiteRoutes.serviceId }).from(websiteRoutes)).map((r) => r.id));
  const missing = Object.entries(WEBSITE_SERVICES).filter(([id]) => !have.has(id));
  if (!missing.length) return;
  const depts = new Set((await db.select({ code: departments.code }).from(departments).where(and(eq(departments.isLab, true), eq(departments.isActive, true)))).map((d) => d.code));
  const order = Object.keys(WEBSITE_SERVICES);
  for (const [serviceId, s] of missing) {
    const role = DEFAULT_ROUTE_ROLE[serviceId];
    await db
      .insert(websiteRoutes)
      .values({
        serviceId,
        label: s.label,
        deptCode: s.dept && depts.has(s.dept) ? s.dept : null,
        assigneeId: role ? await firstWithRole(db, role) : null,
        notifyEmail: null,
        sortOrder: order.indexOf(serviceId) + 1,
      })
      .onConflictDoNothing();
  }
}

/** Every enquiry topic's route. Not careers: job applications go to HR's Job applications list, never into the CRM. */
export async function listWebsiteRoutes(db: DB): Promise<WebsiteRoute[]> {
  await ensureWebsiteRoutes(db);
  return db
    .select({ serviceId: websiteRoutes.serviceId, label: websiteRoutes.label, deptCode: websiteRoutes.deptCode, assigneeId: websiteRoutes.assigneeId, notifyEmail: websiteRoutes.notifyEmail })
    .from(websiteRoutes)
    .where(ne(websiteRoutes.serviceId, CAREERS_SERVICE_ID))
    .orderBy(asc(websiteRoutes.sortOrder), asc(websiteRoutes.serviceId));
}

/** Where an enquiry about this topic goes. An unknown topic goes where "general" goes. */
export async function routeFor(db: DB, serviceId: string): Promise<WebsiteRoute> {
  await ensureWebsiteRoutes(db);
  const [r] = await db
    .select({ serviceId: websiteRoutes.serviceId, label: websiteRoutes.label, deptCode: websiteRoutes.deptCode, assigneeId: websiteRoutes.assigneeId, notifyEmail: websiteRoutes.notifyEmail })
    .from(websiteRoutes)
    .where(sql`${websiteRoutes.serviceId} in (${serviceId}, 'general')`)
    .orderBy(sql`${websiteRoutes.serviceId} = 'general'`);
  return r ?? { serviceId, label: WEBSITE_SERVICES[serviceId]?.label ?? "Website enquiry", deptCode: null, assigneeId: null, notifyEmail: null };
}
