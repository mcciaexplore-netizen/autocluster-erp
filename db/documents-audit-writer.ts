/**
 * Internal audits and non-conformities (Module 11): a plan, what was found, what was done about it, and who closed it when. Nothing is deleted.
 * Kept free of Next.js imports.
 */
import { and, eq } from "drizzle-orm";
import { DOC_LIMIT } from "../lib/documents/rules";
import type { DB, Tx } from "./client";
import { docLog, docPeople, headsOrAssists, mayManage, needManage, needReason, tellDoc, words, type DocUser } from "./documents-common";
import { UserFacingError } from "./quote-writer";
import { appUsers, departments } from "./schema";
import { docAudits, docFindings } from "./schema-documents";

export interface AuditInput {
  title: string;
  deptCode: string | null;
  plannedOn: string;
  auditor: string;
  scope: string;
}

async function checkDept(tx: Tx, code: string | null) {
  if (code && !(await tx.select({ c: departments.code }).from(departments).where(eq(departments.code, code))).length) throw new UserFacingError("Please choose the department again.");
}

export async function saveAudit(db: DB, me: DocUser, id: string | null, input: AuditInput): Promise<string> {
  return db.transaction(async (tx) => {
    await needManage(tx, me);
    await checkDept(tx, input.deptCode);
    const values = { title: words(input.title, DOC_LIMIT.title, "what is audited"), deptCode: input.deptCode, plannedOn: input.plannedOn, auditor: words(input.auditor, DOC_LIMIT.name, "the auditor", false), scope: words(input.scope, DOC_LIMIT.long, "the scope", false), updatedAt: new Date() };
    if (!id) {
      const [a] = await tx.insert(docAudits).values({ ...values, createdBy: me.id }).returning({ id: docAudits.id });
      await docLog(tx, { kind: "audit", id: a.id }, "planned", `Planned the audit “${values.title}” for ${values.plannedOn}.`, me.id);
      return a.id;
    }
    const [a] = await tx.select().from(docAudits).where(eq(docAudits.id, id)).for("update");
    if (!a) throw new UserFacingError("This audit could not be found.");
    if (a.status !== "PLANNED") throw new UserFacingError("Only an audit that is still planned can be changed.");
    await tx.update(docAudits).set(values).where(eq(docAudits.id, id));
    await docLog(tx, { kind: "audit", id }, "changed", `Changed the audit “${values.title}”, planned for ${values.plannedOn}.`, me.id);
    return id;
  });
}

export async function finishAudit(db: DB, me: DocUser, id: string, input: { status: "DONE" | "CANCELLED"; doneOn: string | null; summary: string }) {
  await db.transaction(async (tx) => {
    await needManage(tx, me);
    const [a] = await tx.select().from(docAudits).where(eq(docAudits.id, id)).for("update");
    if (!a) throw new UserFacingError("This audit could not be found.");
    if (a.status !== "PLANNED") throw new UserFacingError("This audit is already closed.");
    if (input.status === "DONE" && !input.doneOn) throw new UserFacingError("Please choose the day the audit was done.");
    const summary = input.status === "CANCELLED" ? needReason(input.summary) : words(input.summary, DOC_LIMIT.long, "the summary", false);
    await tx.update(docAudits).set({ status: input.status, doneOn: input.status === "DONE" ? input.doneOn : null, summary, updatedAt: new Date() }).where(eq(docAudits.id, id));
    await docLog(tx, { kind: "audit", id }, input.status === "DONE" ? "done" : "cancelled", input.status === "DONE" ? `The audit “${a.title}” was done on ${input.doneOn}.` : `Cancelled the audit “${a.title}”. Reason: ${summary}`, me.id);
  });
}

export interface FindingInput {
  auditId: string | null;
  kind: "NC" | "OBSERVATION";
  deptCode: string | null;
  foundOn: string;
  description: string;
  responsibleId: string | null;
  dueOn: string | null;
}
export const findingNo = (f: { kind: string; no: number }) => `${f.kind === "NC" ? "NC" : "OBS"}-${String(f.no).padStart(4, "0")}`;

export async function addFinding(db: DB, me: DocUser, input: FindingInput): Promise<string> {
  return db.transaction(async (tx) => {
    const p = await needManage(tx, me);
    await checkDept(tx, input.deptCode);
    if (input.auditId) {
      const [a] = await tx.select({ s: docAudits.status }).from(docAudits).where(eq(docAudits.id, input.auditId));
      if (!a || a.s === "CANCELLED") throw new UserFacingError("This audit could not be found, or was cancelled.");
    }
    if (input.responsibleId && !(await tx.select({ id: appUsers.id }).from(appUsers).where(eq(appUsers.id, input.responsibleId))).length) throw new UserFacingError("Please choose the responsible person again.");
    const [f] = await tx.insert(docFindings).values({ ...input, description: words(input.description, DOC_LIMIT.long, "what was found"), createdBy: me.id }).returning();
    await docLog(tx, { kind: "finding", id: f.id }, "recorded", `Recorded ${findingNo(f)}: ${f.description}`, me.id);
    const to = [f.responsibleId, ...(f.deptCode ? (p.heads.get(f.deptCode) ?? []) : [])].filter((x): x is string => !!x && x !== me.id);
    await tellDoc(tx, to, { title: `${findingNo(f)}: a corrective action is needed`, body: f.description, link: `/documents/audits?finding=${f.id}`, key: `finding:${f.id}` });
    return f.id;
  });
}

async function openFinding(tx: Tx, id: string) {
  const [f] = await tx.select().from(docFindings).where(eq(docFindings.id, id)).for("update");
  if (!f) throw new UserFacingError("This finding could not be found.");
  return f;
}

/** The responsible person, the department's HOD or Assistant Manager, or the Quality Manager writes what was done about it. */
export async function saveCorrectiveAction(db: DB, me: DocUser, id: string, text: string) {
  await db.transaction(async (tx) => {
    const p = await docPeople(tx);
    const f = await openFinding(tx, id);
    if (!mayManage(me, p) && f.responsibleId !== me.id && !headsOrAssists(me, p, f.deptCode)) throw new UserFacingError("Only the responsible person, the head of the department, the Quality Manager and Admin can write the corrective action.");
    if (f.status === "CLOSED") throw new UserFacingError("This finding is closed.");
    const correctiveAction = words(text, DOC_LIMIT.long, "the corrective action");
    if (correctiveAction === f.correctiveAction) return;
    const [u] = await tx.select({ n: appUsers.fullName }).from(appUsers).where(eq(appUsers.id, me.id));
    await tx.update(docFindings).set({ correctiveAction, actionByName: u?.n ?? "", actionAt: new Date() }).where(eq(docFindings.id, id));
    await docLog(tx, { kind: "finding", id }, "corrective action", `Corrective action for ${findingNo(f)}: ${correctiveAction}`, me.id);
  });
}

export async function closeFinding(db: DB, me: DocUser, id: string, open: boolean, note: string) {
  const why = needReason(note);
  await db.transaction(async (tx) => {
    await needManage(tx, me);
    const f = await openFinding(tx, id);
    if ((f.status === "OPEN") === open) return;
    if (!open && f.kind === "NC" && !f.correctiveAction) throw new UserFacingError("Please write the corrective action before closing this non-conformity.");
    const [u] = await tx.select({ n: appUsers.fullName }).from(appUsers).where(eq(appUsers.id, me.id));
    await tx.update(docFindings).set(open ? { status: "OPEN", closedAt: null, closedBy: null, closedByName: null, closingNote: null } : { status: "CLOSED", closedAt: new Date(), closedBy: me.id, closedByName: u?.n ?? "", closingNote: why }).where(and(eq(docFindings.id, id)));
    await docLog(tx, { kind: "finding", id }, open ? "opened again" : "closed", `${open ? "Opened" : "Closed"} ${findingNo(f)}${open ? " again" : ""}. ${why}`, me.id);
  });
}
