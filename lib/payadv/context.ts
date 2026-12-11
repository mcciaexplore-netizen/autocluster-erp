/**
 * Who is asking, and for which organisation (the Data Access Layer of the Payment Desk).
 *
 * ERP1 decides who is signed in (Better Auth, lib/auth/*). This file adds the organisation: the
 * person's membership, their roles inside it, and what those roles allow. Every page loader,
 * server action and route handler of the module goes through needPa / allowPa / routeAllowPa, and
 * every query then filters on `ctx.org.id`. Nothing else decides which organisation's data is read.
 */
import { syncSharedListsSoon } from "@/lib/shared-lists/after-change";
import "server-only";
import { and, eq } from "drizzle-orm";
import { cookies } from "next/headers";
import { forbidden, redirect } from "next/navigation";
import { cache } from "react";
import { db } from "@/db";
import { paMemberRoles, paOrgMembers, paOrganizations, paRoles, type PaOrganization, type PaOrgMember } from "@/db/schema-payadv";
import { SIGNED_OUT_MESSAGE } from "@/lib/auth-messages";
import { can } from "@/lib/auth/can";
import { getCurrentUser, type CurrentUser } from "@/lib/auth/current-user";
import { allow, routeAllow } from "@/lib/auth/guard";
import { readOrgSettings, type OrgSettings } from "./org-settings";
import { ERP_PA_GRANTS, PA_PERMISSIONS, hasPaPermission, type PaPermission } from "./permissions";

export const ORG_COOKIE = "pa_org";

export interface PaContext {
  user: CurrentUser;
  org: PaOrganization;
  settings: OrgSettings;
  member: PaOrgMember;
  perms: ReadonlySet<string>;
  roles: { id: string; key: string | null; name: string; dashboardScope: string | null; scopeValue: string | null }[];
  /** Branch / department names the person's scoped roles are limited to. */
  scopes: { branches: string[]; departments: string[] };
  /** Other organisations the same sign-in belongs to (the person may switch). */
  otherOrgs: { id: string; name: string }[];
}

export const NO_ORG_MESSAGE = "Your sign-in is not part of a Payment Desk organisation yet. Ask your organisation administrator.";

const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
export const denyPaMessage = (perm: PaPermission | PaPermission[]) => {
  const first = Array.isArray(perm) ? perm[0] : perm;
  return `You don't have permission to ${lower(PA_PERMISSIONS[first].label)}. Ask your organisation administrator if you need it.`;
};

/** The person's organisation context, read once per request. null when signed out, without Payment Desk access, or in no organisation. */
export const getPaContext = cache(async (): Promise<PaContext | null> => {
  const user = await getCurrentUser();
  if (!user || user.mustChangePassword || !can(user, "payadv.access")) return null;
  // ERPOne shared lists: keep this desk's lists in step with the ERP's (at most once a minute; after the response).
  syncSharedListsSoon();
  const memberships = await db
    .select({ member: paOrgMembers, org: paOrganizations })
    .from(paOrgMembers)
    .innerJoin(paOrganizations, eq(paOrganizations.id, paOrgMembers.orgId))
    .where(and(eq(paOrgMembers.appUserId, user.id), eq(paOrgMembers.isActive, true), eq(paOrganizations.isActive, true)))
    .orderBy(paOrganizations.name);
  if (!memberships.length) return null;
  const wanted = (await cookies()).get(ORG_COOKIE)?.value;
  const chosen = memberships.find((m) => m.org.id === wanted) ?? memberships[0];
  const rows = await db
    .select({ id: paRoles.id, key: paRoles.key, name: paRoles.name, permissions: paRoles.permissions, dashboardScope: paRoles.dashboardScope, scopeValue: paMemberRoles.scopeValue })
    .from(paMemberRoles)
    .innerJoin(paRoles, eq(paRoles.id, paMemberRoles.roleId))
    .where(and(eq(paMemberRoles.memberId, chosen.member.id), eq(paRoles.orgId, chosen.org.id)));
  // The organisation's own roles, plus what the person's ERP roles give (Settings > Roles; ERP_PA_GRANTS).
  const fromErp = (Object.keys(ERP_PA_GRANTS) as (keyof typeof ERP_PA_GRANTS)[]).filter((p) => can(user, p)).flatMap((p) => ERP_PA_GRANTS[p]);
  const perms = new Set<string>([...rows.flatMap((r) => r.permissions), ...fromErp]);
  const scopes = {
    branches: rows.filter((r) => r.dashboardScope === "branch" && r.scopeValue).map((r) => r.scopeValue!),
    departments: rows.filter((r) => r.dashboardScope === "department" && r.scopeValue).map((r) => r.scopeValue!),
  };
  return {
    user,
    org: chosen.org,
    settings: readOrgSettings(chosen.org.settings),
    member: chosen.member,
    perms,
    roles: rows.map((r) => ({ id: r.id, key: r.key, name: r.name, dashboardScope: r.dashboardScope, scopeValue: r.scopeValue })),
    scopes,
    otherOrgs: memberships.filter((m) => m.org.id !== chosen.org.id).map((m) => ({ id: m.org.id, name: m.org.name })),
  };
});

export const paCan = (ctx: Pick<PaContext, "perms">, perm: PaPermission | PaPermission[]) => hasPaPermission(ctx.perms, perm);

/** Page data loaders: the person in their organisation, or the sign-in / no-access page. */
export async function needPa(perm: PaPermission | PaPermission[] = []): Promise<PaContext> {
  const user = await getCurrentUser();
  if (user?.mustChangePassword) redirect("/change-password");
  if (!user) redirect("/sign-in");
  if (!can(user, "payadv.access")) forbidden();
  const ctx = await getPaContext();
  if (!ctx) forbidden();
  const perms = Array.isArray(perm) ? perm : [perm];
  if (perms.length && !paCan(ctx, perms)) forbidden();
  return ctx;
}

/** Summaries and optional UI: the context if the person may see this, otherwise null. */
export async function mayPa(perm: PaPermission | PaPermission[]): Promise<PaContext | null> {
  const ctx = await getPaContext();
  const perms = Array.isArray(perm) ? perm : [perm];
  return ctx && paCan(ctx, perms) ? ctx : null;
}

export type AllowedPa = { ok: true; ctx: PaContext } | { ok: false; message: string };

/** Server actions: { ok: true, ctx } or { ok: false, message } to show as it is. */
export async function allowPa(perm: PaPermission | PaPermission[]): Promise<AllowedPa> {
  const base = await allow("payadv.access");
  if (!base.ok) return { ok: false, message: base.message };
  const ctx = await getPaContext();
  if (!ctx) return { ok: false, message: NO_ORG_MESSAGE };
  if (!paCan(ctx, perm)) return { ok: false, message: denyPaMessage(perm) };
  return { ok: true, ctx };
}

/** Route handlers: the context, or a Response to return as it is (401 signed out, 403 not allowed, 404 no organisation). */
export async function routeAllowPa(perm: PaPermission | PaPermission[]): Promise<{ ctx: PaContext; denied?: undefined } | { ctx?: undefined; denied: Response }> {
  const base = await routeAllow("payadv.access");
  if (base.denied) return { denied: base.denied };
  const ctx = await getPaContext();
  if (!ctx) return { denied: Response.json({ error: NO_ORG_MESSAGE }, { status: 404 }) };
  if (!paCan(ctx, perm)) return { denied: Response.json({ error: denyPaMessage(perm) }, { status: 403 }) };
  return { ctx };
}

/** Platform administration (creating organisations): ERP1's own permission, no organisation needed. */
export async function allowPlatform() {
  return allow("payadv.platform");
}

export { SIGNED_OUT_MESSAGE };
