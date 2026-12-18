/** Platform pages (organisations): ERP1's `payadv.platform` permission, never an organisation role. Counts only, never an organisation's business data. */
import "server-only";
import { eq } from "drizzle-orm";
import { connection } from "next/server";
import { db } from "@/db";
import { enrolRoleChoices, listEnrollableErpUsers, listPlatformMembers } from "@/db/payadv/enrol-writer";
import { adminPlatformAccessMissing, getOrganizationSummary, listOrganizations, rolesLackingPaymentDeskAccess } from "@/db/payadv/platform-writer";
import { paOrganizations } from "@/db/schema-payadv";
import { need } from "@/lib/auth/guard";
import { ENROL_MEMBER_LIST_LIMIT, ENROL_PICKER_LIMIT, type EnrolFilters } from "@/lib/payadv/admin/enrol";
import { isUuid } from "@/lib/payadv/admin/member-filters";

/** The list of organisations, whether the ERP1 Admin role still lacks Payment Desk access, and which ERP roles can't open the Payment Desk. */
export async function getPlatformHome() {
  await connection();
  await need("payadv.platform");
  const [orgs, adminAccessMissing, rolesLackingAccess] = await Promise.all([listOrganizations(db), adminPlatformAccessMissing(db), rolesLackingPaymentDeskAccess(db)]);
  return { orgs, adminAccessMissing, rolesLackingAccess };
}

/** Checks access for the "new organisation" page. */
export async function getPlatformNewOrganization() {
  await connection();
  await need("payadv.platform");
  return { allowed: true as const };
}

/** One organisation: details, its administrators, and counts. null when it does not exist. */
export async function getPlatformOrganization(orgId: string) {
  await connection();
  await need("payadv.platform");
  if (!isUuid(orgId)) return null;
  return getOrganizationSummary(db, orgId);
}

/**
 * "ERP users in this organisation": who is a member (with their ERP roles and organisation roles),
 * the ERP sign-ins that could still be added (searchable), and the organisation roles that can be
 * given from here. Only the platform administrator sees the list of ERP sign-ins. null when the
 * organisation does not exist.
 */
export async function getPlatformEnrolment(orgId: string, filters: EnrolFilters = {}) {
  await connection();
  await need("payadv.platform");
  if (!isUuid(orgId)) return null;
  const [org] = await db.select({ id: paOrganizations.id, name: paOrganizations.name }).from(paOrganizations).where(eq(paOrganizations.id, orgId));
  if (!org) return null;
  const [members, picker, choices] = await Promise.all([
    listPlatformMembers(db, org.id, ENROL_MEMBER_LIST_LIMIT),
    listEnrollableErpUsers(db, org.id, { q: filters.q, limit: ENROL_PICKER_LIMIT }),
    enrolRoleChoices(db, org.id),
  ]);
  return { orgId: org.id, orgName: org.name, members: members.members, membersTotal: members.total, picker, roles: choices.roles, defaultRoleId: choices.defaultRoleId, q: filters.q ?? "" };
}
export type PlatformEnrolment = NonNullable<Awaited<ReturnType<typeof getPlatformEnrolment>>>;
