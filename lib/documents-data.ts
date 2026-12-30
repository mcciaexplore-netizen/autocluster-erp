/** What the Documents and NABL screens read (Module 11). The signed-in person is checked first; then each loader gives only what this person may see. */
import "server-only";
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { forbidden, notFound } from "next/navigation";
import { connection } from "next/server";
import { db } from "@/db";
import { findingNo } from "@/db/documents-audit-writer";
import { approversOf, checkersOf, docPeople, docTypeList, getDocSettings, headsOrAssists, inDept, mayManage, qualityPeople } from "@/db/documents-common";
import { usageBetween } from "@/db/documents-usage";
import { waitingFor } from "@/db/documents-writer";
import { appUsers, departments, files } from "@/db/schema";
import { docAudits, docDocuments, docFindings, docHistory, docNablCertificates, docNablTests, docTypes, docVersions } from "@/db/schema-documents";
import { need } from "@/lib/auth/guard";
import { blobEnv } from "@/lib/blob";
import { daysBetween, reminderDays, type VersionStatus } from "@/lib/documents/rules";
import { addDays, todayInIndia } from "@/lib/tickets";

const isUuid = (v: string | null | undefined): v is string => !!v && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const OPEN = ["DRAFT", "CHECKING", "APPROVING"];

async function who() {
  await connection();
  const me = await need("documents.view");
  const p = await docPeople(db);
  return { me, p, manage: mayManage(me, p) };
}
const deptOptions = () => db.select({ code: departments.code, name: departments.name, isLab: departments.isLab }).from(departments).where(eq(departments.isActive, true)).orderBy(asc(departments.sortOrder), asc(departments.name));
const peopleOptions = () => db.select({ id: appUsers.id, name: appUsers.fullName }).from(appUsers).where(and(isNull(appUsers.deactivatedAt), eq(appUsers.canSignIn, true))).orderBy(asc(appUsers.fullName));

/** Whether the tabs of the Quality Manager are shown. */
export async function getDocTabs() {
  const { manage } = await who();
  return { manage };
}

export async function getDocumentList() {
  const { me, p, manage } = await who();
  const today = todayInIndia();
  const [rows, versions, types, depts, people, waiting] = await Promise.all([
    db.select({ d: docDocuments, type: docTypes.name, dept: departments.name, owner: appUsers.fullName }).from(docDocuments).innerJoin(docTypes, eq(docTypes.id, docDocuments.typeId)).leftJoin(departments, eq(departments.code, docDocuments.deptCode)).leftJoin(appUsers, eq(appUsers.id, docDocuments.ownerId)).orderBy(asc(docDocuments.number)),
    db.select({ documentId: docVersions.documentId, version: docVersions.version, status: docVersions.status, writtenBy: docVersions.writtenBy }).from(docVersions).where(inArray(docVersions.status, [...OPEN, "CURRENT"])),
    docTypeList(db),
    deptOptions(),
    manage ? peopleOptions() : Promise.resolve([]),
    waitingFor(db, me),
  ]);
  const list = rows.flatMap(({ d, type, dept, owner }) => {
    const mine = versions.filter((v) => v.documentId === d.id);
    const current = mine.find((v) => v.status === "CURRENT");
    const open = mine.find((v) => v.status !== "CURRENT");
    const works = manage || d.ownerId === me.id || waiting.includes(d.id) || (!!open && headsOrAssists(me, p, d.deptCode));
    if (d.withdrawnAt ? !manage : !works && !(current && inDept(me, p, d.deptCode))) return [];
    return [{
      id: d.id, number: d.number, title: d.title, type, deptCode: d.deptCode, dept: dept ?? "Common", owner: owner ?? "Nobody", reviewOn: d.reviewOn, reviewDue: !!d.reviewOn && d.reviewOn <= today, withdrawn: !!d.withdrawnAt,
      current: current?.version ?? null, open: open && works ? { version: open.version, status: open.status as VersionStatus } : null, waiting: waiting.includes(d.id),
    }];
  });
  return { manage, rows: list, types: types.filter((t) => t.isActive).map((t) => ({ id: t.id, name: t.name })), typeNames: [...new Set(list.map((r) => r.type))].sort(), depts, people };
}
export type DocumentListView = Awaited<ReturnType<typeof getDocumentList>>;

export async function getDocumentDetail(id: string) {
  const { me, p, manage } = await who();
  if (!isUuid(id)) notFound();
  const [row] = await db.select({ d: docDocuments, type: docTypes.name, dept: departments.name, owner: appUsers.fullName }).from(docDocuments).innerJoin(docTypes, eq(docTypes.id, docDocuments.typeId)).leftJoin(departments, eq(departments.code, docDocuments.deptCode)).leftJoin(appUsers, eq(appUsers.id, docDocuments.ownerId)).where(eq(docDocuments.id, id));
  if (!row) notFound();
  const { d } = row;
  const all = await db.select().from(docVersions).where(eq(docVersions.documentId, id)).orderBy(desc(docVersions.writtenAt));
  const openV = all.find((v) => OPEN.includes(v.status));
  const owner = d.ownerId === me.id;
  const checks = !!openV && openV.status === "CHECKING" && checkersOf(p, d.deptCode, openV.writtenBy).includes(me.id);
  const approves = !!openV && openV.status === "APPROVING" && approversOf(p, openV.writtenBy).includes(me.id);
  const works = manage || owner || checks || approves || headsOrAssists(me, p, d.deptCode);
  // A document this person may not see looks the same as one that does not exist.
  if (d.withdrawnAt ? !manage : !works && !(all.some((v) => v.status === "CURRENT") && inDept(me, p, d.deptCode))) notFound();
  const seen = all.filter((v) => v.status === "CURRENT" || (v.status === "SUPERSEDED" ? manage : works));
  const fileIds = seen.flatMap((v) => [v.fileId, v.sourceFileId]).filter((x): x is string => !!x);
  const [names, history, types, depts, people] = await Promise.all([
    fileIds.length ? db.select({ id: files.id, name: files.fileName }).from(files).where(inArray(files.id, fileIds)) : Promise.resolve([]),
    works ? db.select().from(docHistory).where(and(eq(docHistory.entityKind, "document"), eq(docHistory.entityId, id))).orderBy(desc(docHistory.id)).limit(200) : Promise.resolve([]),
    docTypeList(db),
    manage ? deptOptions() : Promise.resolve([]),
    manage ? peopleOptions() : Promise.resolve([]),
  ]);
  const nameOf = new Map(names.map((n) => [n.id, n.name]));
  const personNames = new Map((openV ? await db.select({ id: appUsers.id, n: appUsers.fullName }).from(appUsers).where(inArray(appUsers.id, [...checkersOf(p, d.deptCode, openV.writtenBy), ...approversOf(p, openV.writtenBy)])) : []).map((x) => [x.id, x.n]));
  const waitsFor = !openV || openV.status === "DRAFT" ? "" : (openV.status === "CHECKING" ? checkersOf(p, d.deptCode, openV.writtenBy) : approversOf(p, openV.writtenBy)).map((x) => personNames.get(x)).filter(Boolean).slice(0, 4).join(", ");
  const edit = (manage || owner) && !d.withdrawnAt;
  return {
    id, number: d.number, title: d.title, type: row.type, typeId: d.typeId, deptCode: d.deptCode, dept: row.dept ?? "Common", ownerId: d.ownerId, owner: row.owner ?? "Nobody", reviewOn: d.reviewOn, reviewDue: !!d.reviewOn && d.reviewOn <= todayInIndia(),
    withdrawn: d.withdrawnAt ? { reason: d.withdrawnReason ?? "" } : null, waitsFor, stamp: (await getDocSettings(db)).stampText,
    versions: seen.map((v) => ({
      id: v.id, version: v.version, status: v.status as VersionStatus, changeNote: v.changeNote, returnedNote: v.returnedNote, fileId: v.fileId, fileName: nameOf.get(v.fileId) ?? "File",
      sourceFileId: works ? v.sourceFileId : null, sourceName: works && v.sourceFileId ? (nameOf.get(v.sourceFileId) ?? "File") : null, sourceOpens: manage || (owner && v.status !== "SUPERSEDED"),
      writtenBy: v.writtenByName, writtenAt: v.writtenAt.toISOString(), checkedBy: v.checkedByName, checkedAt: v.checkedAt?.toISOString() ?? null, approvedBy: v.approvedByName, approvedAt: v.approvedAt?.toISOString() ?? null, supersededAt: v.supersededAt?.toISOString() ?? null,
    })),
    history: history.map((h) => ({ id: h.id, detail: h.detail, by: h.byName, at: h.at.toISOString() })),
    types: types.filter((t) => t.isActive || t.id === d.typeId).map((t) => ({ id: t.id, name: t.name })), depts, people, uploadEnv: blobEnv(),
    can: { manage, draft: edit && (!openV || openV.status === "DRAFT"), send: edit && openV?.status === "DRAFT", takeBack: edit && !!openV && openV.status !== "DRAFT", check: checks, approve: approves },
  };
}
export type DocumentDetailView = Awaited<ReturnType<typeof getDocumentDetail>>;

export async function getNablScope() {
  const { manage } = await who();
  const today = todayInIndia();
  const s = await getDocSettings(db);
  const parsed = reminderDays(s.nablReminderDays);
  const soon = parsed.ok ? Math.max(...parsed.days) : 90;
  const [certs, tests, depts, history] = await Promise.all([
    db.select({ c: docNablCertificates, dept: departments.name }).from(docNablCertificates).innerJoin(departments, eq(departments.code, docNablCertificates.deptCode)).where(isNull(docNablCertificates.removedAt)).orderBy(asc(departments.sortOrder), desc(docNablCertificates.validUntil)),
    db.select().from(docNablTests).where(isNull(docNablTests.removedAt)).orderBy(asc(docNablTests.testName)),
    deptOptions(),
    manage ? db.select().from(docHistory).where(eq(docHistory.entityKind, "nabl")).orderBy(desc(docHistory.id)).limit(50) : Promise.resolve([]),
  ]);
  return {
    manage, reminders: s.nablReminderDays, labs: depts.filter((d) => d.isLab), hasMark: !!s.nablMarkFileId,
    certificates: certs.map(({ c, dept }) => {
      const left = daysBetween(today, c.validUntil);
      return { id: c.id, deptCode: c.deptCode, dept, certificateNo: c.certificateNo, validFrom: c.validFrom, validUntil: c.validUntil, left, state: (left < 0 ? "ENDED" : left <= soon ? "SOON" : "VALID") as "ENDED" | "SOON" | "VALID", tests: tests.filter((t) => t.certificateId === c.id).map((t) => ({ id: t.id, testName: t.testName, standard: t.standard })) };
    }),
    history: history.map((h) => ({ id: h.id, detail: h.detail, by: h.byName, at: h.at.toISOString() })),
  };
}
export type NablScopeView = Awaited<ReturnType<typeof getNablScope>>;

export async function getAudits() {
  const { me, p, manage } = await who();
  const today = todayInIndia();
  const [audits, findings, depts, people, history] = await Promise.all([
    db.select({ a: docAudits, dept: departments.name }).from(docAudits).leftJoin(departments, eq(departments.code, docAudits.deptCode)).orderBy(desc(docAudits.plannedOn), desc(docAudits.createdAt)),
    db.select({ f: docFindings, dept: departments.name, responsible: appUsers.fullName, audit: docAudits.title }).from(docFindings).leftJoin(departments, eq(departments.code, docFindings.deptCode)).leftJoin(appUsers, eq(appUsers.id, docFindings.responsibleId)).leftJoin(docAudits, eq(docAudits.id, docFindings.auditId)).orderBy(desc(docFindings.no)),
    manage ? deptOptions() : Promise.resolve([]),
    manage ? peopleOptions() : Promise.resolve([]),
    manage ? db.select().from(docHistory).where(inArray(docHistory.entityKind, ["audit", "finding"])).orderBy(desc(docHistory.id)).limit(50) : Promise.resolve([]),
  ]);
  // Staff see the findings that are theirs to act on: named as responsible, or of a department they head.
  const mine = findings.filter(({ f }) => manage || f.responsibleId === me.id || headsOrAssists(me, p, f.deptCode));
  const myAudits = audits.filter(({ a }) => manage || (!!a.deptCode && headsOrAssists(me, p, a.deptCode)));
  return {
    manage, today, depts, people,
    audits: myAudits.map(({ a, dept }) => ({ id: a.id, title: a.title, deptCode: a.deptCode, dept: dept ?? "Whole institute", plannedOn: a.plannedOn, auditor: a.auditor, scope: a.scope, status: a.status as "PLANNED" | "DONE" | "CANCELLED", doneOn: a.doneOn, summary: a.summary, late: a.status === "PLANNED" && a.plannedOn < today, findings: findings.filter((x) => x.f.auditId === a.id).length })),
    findings: mine.map(({ f, dept, responsible, audit }) => ({ id: f.id, no: findingNo(f), kind: f.kind as "NC" | "OBSERVATION", dept: dept ?? "Whole institute", audit: audit ?? null, foundOn: f.foundOn, description: f.description, responsible: responsible ?? "", dueOn: f.dueOn, late: f.status === "OPEN" && !!f.dueOn && f.dueOn < today, correctiveAction: f.correctiveAction, actionBy: f.actionByName, actionAt: f.actionAt?.toISOString() ?? null, status: f.status as "OPEN" | "CLOSED", closingNote: f.closingNote, closedBy: f.closedByName, closedAt: f.closedAt?.toISOString() ?? null })),
    history: history.map((h) => ({ id: h.id, detail: h.detail, by: h.byName, at: h.at.toISOString() })),
  };
}
export type AuditsView = Awaited<ReturnType<typeof getAudits>>;

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const realDay = (v: string | undefined): v is string => !!v && DAY.test(v) && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v;

export async function getUsage(q: { from?: string; to?: string }) {
  const { manage } = await who();
  if (!manage) forbidden();
  const today = todayInIndia();
  const to = realDay(q.to) && q.to <= today ? q.to : today;
  const asked = realDay(q.from) && q.from <= to ? q.from : addDays(to, -6);
  // One page shows up to 31 days, so the table stays readable.
  const from = daysBetween(asked, to) > 30 ? addDays(to, -30) : asked;
  return { from, to, today, shortened: from !== asked, ...(await usageBetween(db, from, to)) };
}
export type UsagePageView = Awaited<ReturnType<typeof getUsage>>;

export async function getDocSettingsPage() {
  await connection();
  await need("documents.settings");
  const s = await getDocSettings(db);
  const [types, people, used, history, p] = await Promise.all([
    docTypeList(db),
    peopleOptions(),
    db.select({ id: docDocuments.typeId, n: sql<number>`count(*)::int` }).from(docDocuments).groupBy(docDocuments.typeId),
    db.select().from(docHistory).where(eq(docHistory.entityKind, "settings")).orderBy(desc(docHistory.id)).limit(30),
    docPeople(db),
  ]);
  const n = new Map(used.map((u) => [u.id, u.n]));
  return {
    qualityManagerId: s.qualityManagerId ?? "", stampText: s.stampText, nablReminderDays: s.nablReminderDays, reviewLeadDays: s.reviewLeadDays, notCoveredText: s.notCoveredText, nablMarkFileId: s.nablMarkFileId, adminsActing: !p.qualityManagerId, admins: qualityPeople(p).length,
    people, types: types.map((t) => ({ id: t.id, name: t.name, isActive: t.isActive, used: n.get(t.id) ?? 0 })), uploadEnv: blobEnv(),
    history: history.map((h) => ({ id: h.id, detail: h.detail, by: h.byName, at: h.at.toISOString() })),
  };
}
export type DocSettingsView = Awaited<ReturnType<typeof getDocSettingsPage>>;
