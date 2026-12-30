/**
 * Documents and NABL (Module 11), shared by the writers and the screens: the settings, History, notices, and who a person is here.
 *  - The Quality Manager is one person named in Settings > Documents; until then the Admin (documents.manage) does that work.
 *  - Staff see the documents of their own departments and the common ones.
 * Kept free of Next.js imports.
 */
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { reportActivity } from "../lib/auth/actor";
import { can, type Grants } from "../lib/auth/can";
import { DEFAULT_DOC_TYPES } from "../lib/documents/rules";
import { cleanReason } from "../lib/reason";
import type { DB, Tx } from "./client";
import { sendNotices } from "./notice-writer";
import { loadDirectory } from "./org-writer";
import { UserFacingError } from "./quote-writer";
import { appUsers, crmCertificates, crmNdas, files, rolePermissions, userRoles } from "./schema";
import { hrNotifications } from "./schema-attendance";
import { docHistory, docSettings, docTypes } from "./schema-documents";

export const DOC_AREA = "Documents & NABL";
export type DocEntity = "document" | "nabl" | "audit" | "finding" | "settings";
/** The part of the signed-in person this module needs. */
export interface DocUser {
  id: string;
  grants: Grants;
  allDepartments: boolean;
  departments: string[];
}

export async function getDocSettings(db: DB | Tx) {
  const [row] = await db.select().from(docSettings).where(eq(docSettings.id, 1));
  if (row) return row;
  await db.insert(docSettings).values({ id: 1 }).onConflictDoNothing();
  return (await db.select().from(docSettings).where(eq(docSettings.id, 1)))[0];
}

/** The document types; the usual ones are put in the first time. */
export async function docTypeList(db: DB | Tx) {
  const read = () => db.select().from(docTypes).orderBy(asc(docTypes.sortOrder), asc(docTypes.name));
  const have = await read();
  if (have.length) return have;
  await db.insert(docTypes).values(DEFAULT_DOC_TYPES.map((name, i) => ({ name, sortOrder: i + 1 }))).onConflictDoNothing();
  return read();
}

export async function docLog(tx: DB | Tx, entity: { kind: DocEntity; id: string }, action: string, detail: string, userId: string | null) {
  const [u] = userId ? await tx.select({ n: appUsers.fullName }).from(appUsers).where(eq(appUsers.id, userId)) : [];
  await tx.insert(docHistory).values({ entityKind: entity.kind, entityId: entity.id, action, detail: detail.slice(0, 1500), byUserId: userId, byName: u?.n ?? "System" });
  await reportActivity(tx, { area: DOC_AREA, action, summary: detail, entityType: `doc_${entity.kind}`, entityId: entity.id });
}

export function needReason(reason: string | null | undefined): string {
  const r = cleanReason(reason ?? "");
  if (!r.ok) throw new UserFacingError(r.message);
  return r.reason;
}

export function words(v: string, max: number, what: string, required = true): string {
  const s = v.replace(/\r\n/g, "\n").trim();
  if (required && !s) throw new UserFacingError(`Please write ${what}.`);
  if (s.length > max) throw new UserFacingError(`Please keep ${what} under ${max} characters.`);
  return s;
}

/** A file kept here was uploaded with the drag-and-drop box, and is never a company's NDA or certificate (the same rule as Maintenance and Lab work). */
export async function docFile(db: DB | Tx, id: string) {
  const [f] = await db.select().from(files).where(eq(files.id, id));
  const [cert] = await db.select({ id: crmCertificates.id }).from(crmCertificates).where(eq(crmCertificates.fileId, id)).limit(1);
  const [nda] = await db.select({ id: crmNdas.id }).from(crmNdas).where(eq(crmNdas.fileId, id)).limit(1);
  if (!f || f.kind !== "CRM" || cert || nda) throw new UserFacingError("That file could not be found. Please upload it again.");
  return f;
}

export interface DocPeople {
  /** The person named in Settings > Documents, when there is one who can still sign in. */
  qualityManagerId: string | null;
  admins: string[];
  heads: ReadonlyMap<string, readonly string[]>;
  assistants: ReadonlyMap<string, readonly string[]>;
  leaders: string[];
}

export async function docPeople(db: DB | Tx): Promise<DocPeople> {
  const s = await getDocSettings(db);
  const active = and(isNull(appUsers.deactivatedAt), eq(appUsers.canSignIn, true));
  const [qm] = s.qualityManagerId ? await db.select({ id: appUsers.id }).from(appUsers).where(and(eq(appUsers.id, s.qualityManagerId), active)) : [];
  const admins = await db
    .selectDistinct({ id: appUsers.id })
    .from(rolePermissions)
    .innerJoin(userRoles, eq(userRoles.roleId, rolePermissions.roleId))
    .innerJoin(appUsers, eq(appUsers.id, userRoles.userId))
    .where(and(eq(rolePermissions.permission, "documents.manage"), active));
  const dir = await loadDirectory(db);
  return { qualityManagerId: qm?.id ?? null, admins: admins.map((a) => a.id), heads: dir.heads, assistants: dir.assistants, leaders: [...dir.agm, ...dir.md] };
}

/** The Quality Manager, or the Admins until someone is named. */
export const qualityPeople = (p: DocPeople): string[] => (p.qualityManagerId ? [p.qualityManagerId] : p.admins);

/**
 * Who checks what this person wrote: the department's HOD; when the HOD wrote it (or none is named) an Assistant Manager; for a common document,
 * or a department with neither, the Quality Manager. Nobody checks their own work.
 */
export function checkersOf(p: DocPeople, deptCode: string | null, writtenBy: string | null): string[] {
  const but = (ids: readonly string[] | undefined) => (ids ?? []).filter((x) => x !== writtenBy);
  const steps = [...(deptCode ? [but(p.heads.get(deptCode)), but(p.assistants.get(deptCode))] : []), but(qualityPeople(p)), but(p.admins)];
  return steps.find((s) => s.length) ?? [];
}

/** Who approves: the Quality Manager; an Admin when the Quality Manager wrote it. Nobody approves their own work. */
export function approversOf(p: DocPeople, writtenBy: string | null): string[] {
  const own = qualityPeople(p).filter((x) => x !== writtenBy);
  return own.length ? own : p.admins.filter((x) => x !== writtenBy);
}

export const mayManage = (me: DocUser, p: DocPeople) => can(me, "documents.manage") || me.id === p.qualityManagerId;
export const headsOrAssists = (me: DocUser, p: DocPeople, deptCode: string | null) => !!deptCode && ((p.heads.get(deptCode) ?? []).includes(me.id) || (p.assistants.get(deptCode) ?? []).includes(me.id));
export const inDept = (me: DocUser, p: DocPeople, deptCode: string | null) => !deptCode || me.allDepartments || me.departments.includes(deptCode) || headsOrAssists(me, p, deptCode) || p.leaders.includes(me.id);

export async function needManage(db: DB | Tx, me: DocUser): Promise<DocPeople> {
  const p = await docPeople(db);
  if (!mayManage(me, p)) throw new UserFacingError("Only the Quality Manager and Admin can do this.");
  return p;
}

/** A notice to each person once (one per person and key). Gives back how many people it was new for. */
export async function tellDoc(db: DB | Tx, userIds: readonly string[], n: { title: string; body?: string; link: string; key: string }): Promise<number> {
  const people = [...new Set(userIds)];
  if (!people.length) return 0;
  const had = new Set((await db.select({ u: hrNotifications.userId }).from(hrNotifications).where(and(eq(hrNotifications.dedupeKey, `documents:${n.key}`), inArray(hrNotifications.userId, people)))).map((r) => r.u));
  const list = people.filter((u) => !had.has(u));
  await sendNotices(db, "documents", list.map((userId) => ({ userId, ...n })));
  return list.length;
}
