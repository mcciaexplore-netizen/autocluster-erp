/**
 * Back-office pages of an organisation. Every loader checks the person's organisation permission
 * first (needPa) and then only reads rows of `ctx.org`; an id from the address bar that belongs to
 * another organisation simply is not found.
 */
import "server-only";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { connection } from "next/server";
import { db } from "@/db";
import { listDocumentRules, listOptions, listRequestTypes, knownListKeys } from "@/db/payadv/config-writer";
import { getOrgMember, listOrgMembers, memberFormOptions } from "@/db/payadv/members-writer";
import { getOrgRole, listOrgRoles } from "@/db/payadv/roles-writer";
import { paAuditLog, paRefundRequests, paRequests } from "@/db/schema-payadv";
import { AUDIT_PAGE_SIZE, likeEscape, type AuditFilters } from "@/lib/payadv/admin/audit-filters";
import { filterMembers, isUuid, type MemberFilters } from "@/lib/payadv/admin/member-filters";
import { istFinancialYear } from "@/lib/payadv/admin/request-types";
import { sectionsFor } from "@/lib/payadv/admin/sections";
import { settingsToForm } from "@/lib/payadv/admin/settings-fields";
import { humanizeListKey } from "@/lib/payadv/admin/option-lists";
import { needPa, paCan } from "@/lib/payadv/context";
import { MSME_DOCUMENT_KINDS, MSME_DOCUMENTS, readMsmeDocuments } from "@/lib/payadv/msme-documents";
import { readOrgSettings } from "@/lib/payadv/org-settings";

/** The MSME email documents for the Organisation page: what is uploaded, and what each one is. */
function msmeDocumentsForSettings(settings: unknown) {
  const docs = readMsmeDocuments(settings);
  return MSME_DOCUMENT_KINDS.map((kind) => {
    const d = MSME_DOCUMENTS[kind];
    const doc = docs[kind];
    return { kind, label: d.label, help: d.help, accept: d.accept, uploaded: doc ? { fileName: doc.fileName, size: doc.size, uploadedAt: doc.uploadedAt } : null };
  });
}

/** The hub: the sections this person may open. */
export async function getAdminHub() {
  await connection();
  const ctx = await needPa(["org.settings", "org.users", "org.workflows", "org.audit"]);
  return { orgName: ctx.org.name, sections: sectionsFor((p) => paCan(ctx, p)) };
}

/** Organisation page: the profile and the numeric settings, as text for the form. */
export async function getOrganisationPage() {
  await connection();
  const ctx = await needPa("org.settings");
  const o = ctx.org;
  return {
    code: o.code,
    profile: {
      name: o.name,
      address: o.address,
      email: o.email ?? "",
      phone: o.phone ?? "",
      gstin: o.gstin ?? "",
      letterheadTitle: o.letterheadTitle ?? "",
      formNumber: o.formNumber ?? "",
      logoUrl: o.logoUrl ?? "",
    },
    settings: settingsToForm(readOrgSettings(o.settings)),
    msmeDocuments: msmeDocumentsForSettings(o.settings),
  };
}

/** Request types page: the four types with their prefixes, and the data for the live preview. */
export async function getRequestTypesPage() {
  await connection();
  const ctx = await needPa("org.settings");
  const rows = await listRequestTypes(db, ctx.org.id);
  return {
    orgCode: ctx.org.code,
    financialYear: istFinancialYear(new Date()),
    types: rows.map((r) => ({ type: r.type, label: r.label, enabled: r.enabled, serialPrefix: r.serialPrefix })),
  };
}

/** Documents page: the rules of each request type. */
export async function getDocumentRulesPage() {
  await connection();
  const ctx = await needPa("org.settings");
  const [types, rules] = await Promise.all([listRequestTypes(db, ctx.org.id), listDocumentRules(db, ctx.org.id)]);
  return {
    groups: types.map((t) => ({
      type: t.type,
      label: t.label,
      rules: rules.filter((r) => r.requestType === t.type).map((r) => ({ id: r.id, docType: r.docType, label: r.label, minCount: r.minCount, maxCount: r.maxCount })),
    })),
  };
}

/** Lists page: every dropdown list of the organisation with its choices in order. */
export async function getListsPage() {
  await connection();
  const ctx = await needPa("org.settings");
  const options = await listOptions(db, ctx.org.id);
  return {
    lists: knownListKeys(options.map((o) => o.listKey)).map((l) => ({
      listKey: l.listKey,
      title: l.title ?? humanizeListKey(l.listKey),
      options: options.filter((o) => o.listKey === l.listKey).map((o) => ({ id: o.id, label: o.label, value: o.value, isActive: o.isActive })),
    })),
  };
}

/** People page: this organisation's people with filters. */
export async function getMembersPage(filters: MemberFilters) {
  await connection();
  const ctx = await needPa("org.users");
  const [all, roles] = await Promise.all([listOrgMembers(db, ctx.org.id), listOrgRoles(db, ctx.org.id)]);
  return { members: filterMembers(all, filters), total: all.length, roles: roles.map((r) => ({ id: r.id, name: r.name })), selfMemberId: ctx.member.id };
}

/** Add person page: what the form can choose from. */
export async function getMemberFormPage() {
  await connection();
  const ctx = await needPa("org.users");
  return { options: await memberFormOptions(db, ctx.org.id), orgName: ctx.org.name };
}

/** One person of this organisation (null for anyone else, even with a real id). */
export async function getMemberPage(memberId: string) {
  await connection();
  const ctx = await needPa("org.users");
  if (!isUuid(memberId)) return null;
  const [member, options] = await Promise.all([getOrgMember(db, ctx.org.id, memberId), memberFormOptions(db, ctx.org.id)]);
  if (!member) return null;
  return { member, options, isSelf: member.memberId === ctx.member.id };
}

/** Roles page. */
export async function getRolesPage() {
  await connection();
  const ctx = await needPa("org.users");
  return { roles: await listOrgRoles(db, ctx.org.id) };
}

/** New role page: access check only. */
export async function getRoleNewPage() {
  await connection();
  await needPa("org.users");
  return { allowed: true as const };
}

/** One role of this organisation (null for another organisation's role). */
export async function getRolePage(roleId: string) {
  await connection();
  const ctx = await needPa("org.users");
  if (!isUuid(roleId)) return null;
  return getOrgRole(db, ctx.org.id, roleId);
}

/** Audit page: one page of this organisation's audit log, newest first. */
export async function getAuditPage(f: AuditFilters) {
  await connection();
  const ctx = await needPa("org.audit");
  const orgId = ctx.org.id;
  const where = [eq(paAuditLog.orgId, orgId)];
  if (f.from) where.push(sql`${paAuditLog.createdAt} >= (${f.from}::date::timestamp at time zone 'Asia/Kolkata')`);
  if (f.to) where.push(sql`${paAuditLog.createdAt} < ((${f.to}::date + 1)::timestamp at time zone 'Asia/Kolkata')`);
  if (f.action) where.push(eq(paAuditLog.action, f.action));
  if (f.actor) where.push(sql`${paAuditLog.actor} ilike ${`%${likeEscape(f.actor)}%`}`);
  if (f.serial) {
    const pattern = `%${likeEscape(f.serial)}%`;
    where.push(
      sql`(${paAuditLog.requestId} in (select ${paRequests.id} from ${paRequests} where ${paRequests.orgId} = ${orgId} and ${paRequests.serialNo} ilike ${pattern})
        or ${paAuditLog.refundId} in (select ${paRefundRequests.id} from ${paRefundRequests} where ${paRefundRequests.orgId} = ${orgId} and ${paRefundRequests.serialNo} ilike ${pattern}))`,
    );
  }
  const [{ total }] = await db.select({ total: sql<number>`count(*)::int` }).from(paAuditLog).where(and(...where));
  const pages = Math.max(1, Math.ceil(total / AUDIT_PAGE_SIZE));
  const page = Math.min(f.page, pages);
  const [rows, actions] = await Promise.all([
    db
      .select({
        id: paAuditLog.id,
        at: paAuditLog.createdAt,
        action: paAuditLog.action,
        actor: paAuditLog.actor,
        details: paAuditLog.details,
        ip: paAuditLog.ipAddress,
        requestId: paAuditLog.requestId,
        refundId: paAuditLog.refundId,
        requestSerial: paRequests.serialNo,
        refundSerial: paRefundRequests.serialNo,
      })
      .from(paAuditLog)
      .leftJoin(paRequests, and(eq(paRequests.id, paAuditLog.requestId), eq(paRequests.orgId, orgId)))
      .leftJoin(paRefundRequests, and(eq(paRefundRequests.id, paAuditLog.refundId), eq(paRefundRequests.orgId, orgId)))
      .where(and(...where))
      .orderBy(desc(paAuditLog.createdAt), desc(paAuditLog.id))
      .limit(AUDIT_PAGE_SIZE)
      .offset((page - 1) * AUDIT_PAGE_SIZE),
    db.selectDistinct({ action: paAuditLog.action }).from(paAuditLog).where(eq(paAuditLog.orgId, orgId)).orderBy(asc(paAuditLog.action)).limit(300),
  ]);
  return {
    rows: rows.map((r) => ({ id: r.id, at: r.at.toISOString(), action: r.action, actor: r.actor, details: r.details, ip: r.ip, serial: r.requestSerial ?? r.refundSerial ?? null, requestId: r.requestId, refundId: r.refundId })),
    total,
    page,
    pages,
    actions: actions.map((a) => a.action),
  };
}
