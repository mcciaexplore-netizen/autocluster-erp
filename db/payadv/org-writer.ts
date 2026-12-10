/**
 * Organisations of the Payment Desk: creating one (with everything it starts with), and adding
 * people to it. Writers take `DB | Tx`, never import Next.js, and throw UserFacingError for
 * anything a person can fix.
 */
import { and, eq } from "drizzle-orm";
import type { DB, Tx } from "../client";
import { UserFacingError } from "../quote-writer";
import { ensureDefaultRoles, setUserRoles } from "../role-writer";
import { rolePermissions, roles, teamMembers } from "../schema";
import { createSignInUser } from "../user-writer";
import { paDocumentRules, paMemberRoles, paOptions, paOrgMembers, paOrganizations, paRequestTypes, paRoles, paWorkflowStages, paWorkflows, type PaOrganization } from "../schema-payadv";
import type { Auth } from "../../lib/auth/better-auth";
import { DEFAULT_DOCUMENT_RULES, DEFAULT_OPTION_LISTS, DEFAULT_STAGES } from "../../lib/payadv/defaults";
import { DEFAULT_PA_ROLES, DEFAULT_REQUEST_TYPE_LABELS, DEFAULT_SERIAL_PREFIX, PA_REQUEST_TYPES, PAYDESK_ERP_ROLE } from "../../lib/payadv/permissions";

export const ORG_CODE_RE = /^[A-Z0-9]{2,12}$/;

export interface OrgInput {
  name: string;
  code: string;
  address?: string;
  email?: string | null;
  phone?: string | null;
  gstin?: string | null;
  letterheadTitle?: string | null;
  formNumber?: string | null;
}

const clean = (v: string | null | undefined) => v?.trim() || null;

export function cleanOrgInput(v: OrgInput) {
  const name = v.name.trim().replace(/\s+/g, " ");
  if (name.length < 2) throw new UserFacingError("Please enter the organisation's name.");
  if (name.length > 120) throw new UserFacingError("Keep the organisation's name under 120 characters.");
  const code = v.code.trim().toUpperCase();
  if (!ORG_CODE_RE.test(code)) throw new UserFacingError("The short code must be 2 to 12 letters or digits, e.g. ACME. It becomes part of every number.");
  const email = clean(v.email);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new UserFacingError("The organisation's email doesn't look right.");
  const gstin = clean(v.gstin)?.toUpperCase() ?? null;
  if (gstin && !/^[0-9A-Z]{15}$/.test(gstin)) throw new UserFacingError("GSTIN must be 15 letters and digits.");
  return { name, code, address: (v.address ?? "").trim(), email, phone: clean(v.phone), gstin, letterheadTitle: clean(v.letterheadTitle), formNumber: clean(v.formNumber) };
}

/** Everything a new organisation starts with: roles, request types, document rules, lists and the default approval workflows. */
export async function seedOrgDefaults(db: DB | Tx, org: { id: string; code: string }): Promise<void> {
  await db.insert(paRoles).values(
    DEFAULT_PA_ROLES.map((r) => ({ orgId: org.id, key: r.key, name: r.name, description: r.description, permissions: r.permissions, dashboardScope: r.dashboardScope, isSystem: r.key === "ORG_ADMIN" })),
  );
  await db.insert(paRequestTypes).values(
    PA_REQUEST_TYPES.map((type, i) => ({ orgId: org.id, type, label: DEFAULT_REQUEST_TYPE_LABELS[type], enabled: true, serialPrefix: DEFAULT_SERIAL_PREFIX[type].replace("{org}", org.code), sortOrder: i + 1 })),
  );
  await db.insert(paDocumentRules).values(DEFAULT_DOCUMENT_RULES.map((r, i) => ({ orgId: org.id, requestType: r.requestType, docType: r.docType, label: r.label, minCount: r.minCount, maxCount: r.maxCount, sortOrder: i + 1 })));
  await db.insert(paOptions).values(DEFAULT_OPTION_LISTS.flatMap((l) => l.values.map((value, i) => ({ orgId: org.id, listKey: l.listKey, label: value, value, sortOrder: i + 1 }))));
  for (const type of PA_REQUEST_TYPES) {
    const [wf] = await db.insert(paWorkflows).values({ orgId: org.id, name: `${DEFAULT_REQUEST_TYPE_LABELS[type]} (standard)`, requestType: type }).returning();
    await db.insert(paWorkflowStages).values(DEFAULT_STAGES[type].map((s, i) => ({ orgId: org.id, workflowId: wf.id, position: i + 1, kind: s.kind, name: s.name })));
  }
}

/** Creates an organisation with its defaults, in one transaction. */
export async function createOrganization(db: DB, input: OrgInput): Promise<PaOrganization> {
  const v = cleanOrgInput(input);
  return db.transaction(async (tx) => {
    const [clash] = await tx.select({ id: paOrganizations.id }).from(paOrganizations).where(eq(paOrganizations.code, v.code));
    if (clash) throw new UserFacingError(`The code ${v.code} is already used by another organisation.`);
    const [org] = await tx.insert(paOrganizations).values(v).returning();
    await seedOrgDefaults(tx, org);
    return org;
  });
}

export async function updateOrganization(db: DB, orgId: string, input: Omit<OrgInput, "code"> & { code?: string }): Promise<PaOrganization> {
  const [current] = await db.select().from(paOrganizations).where(eq(paOrganizations.id, orgId));
  if (!current) throw new UserFacingError("This organisation could not be found. Please refresh the page.");
  // The code is part of every number already issued, so it is fixed once the organisation exists.
  const v = cleanOrgInput({ ...input, code: current.code });
  const { code: _code, ...rest } = v;
  void _code;
  const [row] = await db.update(paOrganizations).set(rest).where(eq(paOrganizations.id, orgId)).returning();
  return row;
}

/** The ERP1 role every Payment Desk person has: it carries only `payadv.access`. Created on first use. */
export async function ensurePayDeskRole(db: DB | Tx): Promise<number> {
  await ensureDefaultRoles(db);
  const [existing] = await db.select({ id: roles.id }).from(roles).where(eq(roles.name, PAYDESK_ERP_ROLE));
  if (existing) {
    const [has] = await db.select().from(rolePermissions).where(and(eq(rolePermissions.roleId, existing.id), eq(rolePermissions.permission, "payadv.access")));
    if (!has) await db.insert(rolePermissions).values({ roleId: existing.id, permission: "payadv.access" });
    return existing.id;
  }
  const [row] = await db.insert(roles).values({ name: PAYDESK_ERP_ROLE, description: "Can use the Payment Desk of their own organisation. Nothing else in the ERP.", isSystem: false, scopeOwnDepartments: false, sortOrder: 100 }).returning();
  await db.insert(rolePermissions).values({ roleId: row.id, permission: "payadv.access" });
  return row.id;
}

export interface MemberInput {
  name: string;
  email: string;
  mobile?: string | null;
  roleIds: string[];
  employeeId?: string | null;
  authorityId?: string | null;
  /** roleId -> exact branch / department name for roles whose dashboard scope is branch / department. */
  scopes?: Record<string, string>;
}

/**
 * Adds a person to an organisation: an ERP1 sign-in (temporary password, must change it) that only
 * carries the Payment Desk access role, and the membership with the organisation's roles.
 * Their team-member row is switched off so they never appear in the ERP's own assignee lists.
 */
export async function addOrgMember(db: DB, auth: Auth, orgId: string, input: MemberInput, makeTempPassword: () => string): Promise<{ memberId: string; appUserId: string; tempPassword: string }> {
  const tempPassword = makeTempPassword();
  const payDeskRoleId = await ensurePayDeskRole(db);
  const user = await createSignInUser(db, auth, { name: input.name, email: input.email, password: tempPassword, mobile: input.mobile ?? null, mustChangePassword: true });
  await setUserRoles(db, user.id, [payDeskRoleId]);
  await db.update(teamMembers).set({ isActive: false }).where(eq(teamMembers.id, user.teamMemberId));
  const memberId = await attachMember(db, orgId, user.id, input);
  return { memberId, appUserId: user.id, tempPassword };
}

/** Gives an existing sign-in a membership in the organisation (used for the platform administrator's own account, and by tests). */
export async function attachMember(db: DB | Tx, orgId: string, appUserId: string, input: Pick<MemberInput, "roleIds" | "employeeId" | "authorityId" | "scopes">): Promise<string> {
  const orgRoles = await db.select().from(paRoles).where(eq(paRoles.orgId, orgId));
  const chosen = orgRoles.filter((r) => input.roleIds.includes(r.id));
  if (!chosen.length) throw new UserFacingError("Please choose at least one role.");
  for (const r of chosen) {
    if (r.dashboardScope && !input.scopes?.[r.id]?.trim()) throw new UserFacingError(`Please choose the ${r.dashboardScope} for the role "${r.name}".`);
    // The Organisation Administrator holds every permission, but is not an approver by being the administrator.
    if (r.key !== "ORG_ADMIN" && r.permissions.includes("authority.act") && !input.authorityId) throw new UserFacingError(`The role "${r.name}" needs the person to be linked to a Recommending Authority.`);
  }
  const [member] = await db
    .insert(paOrgMembers)
    .values({ orgId, appUserId, employeeId: input.employeeId ?? null, authorityId: input.authorityId ?? null })
    .onConflictDoUpdate({ target: [paOrgMembers.orgId, paOrgMembers.appUserId], set: { isActive: true, employeeId: input.employeeId ?? null, authorityId: input.authorityId ?? null } })
    .returning();
  await db.delete(paMemberRoles).where(eq(paMemberRoles.memberId, member.id));
  await db.insert(paMemberRoles).values(chosen.map((r) => ({ orgId, memberId: member.id, roleId: r.id, scopeValue: r.dashboardScope ? input.scopes![r.id].trim() : null })));
  return member.id;
}
