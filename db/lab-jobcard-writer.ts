/**
 * The job card (Contract Review / Job Card): one per project, opened from the project page. The dates come from the other modules (see
 * lib/lab/jobcard.ts and db/lab-links.ts); what is typed here is the card's date, the test name, the ticks and remarks, the dates no
 * other module has, the material specification and its uploads. Amendments (A1, A2 ...) and rework are kept with their reasons.
 */
import { eq } from "drizzle-orm";
import { ROW_KEYS, JOB_CARD_ROWS } from "@/lib/lab/jobcard";
import { LIMIT, tooLong } from "@/lib/lab/limits";
import { todayInIndia } from "@/lib/tickets";
import type { DB } from "./client";
import { approveDoc, beginEdit, checkDoc, lockDoc, sendBackDoc, stampPreparer } from "./lab-doc";
import { CARD_ENTITY, isHeadOf, labLog, nameOf, needReason, recordChange, timeline } from "./lab-common";
import { UserFacingError } from "./quote-writer";
import { files, labJobCardFiles, labJobCardRows, labJobCards, projects } from "./schema";
import { reworkLabel } from "@/lib/lab/jobcard";

export interface JobCardInput {
  cardDate: string;
  testName: string;
  rows: { rowKey: string; yes: boolean | null; remark: string; manualDate: string | null }[];
  materialSpec: { label: string; value: string }[];
  files: { fileId: string; label: string }[];
}

/** Opens the job card of a project (one per project). */
export async function openJobCard(db: DB, projectId: string, userId: string): Promise<{ id: string; created: boolean }> {
  return db.transaction(async (tx) => {
    const [have] = await tx.select({ id: labJobCards.id }).from(labJobCards).where(eq(labJobCards.projectId, projectId));
    if (have) return { id: have.id, created: false };
    const [p] = await tx.select().from(projects).where(eq(projects.id, projectId));
    if (!p) throw new UserFacingError("This project could not be found.");
    if (p.status === "CANCELLED") throw new UserFacingError("This project was cancelled, so it has no job card.");
    const by = await nameOf(tx, userId);
    const [card] = await tx.insert(labJobCards).values({ projectId, cardDate: todayInIndia(), preparedBy: userId, preparedByName: by }).returning();
    await timeline(tx, projectId, "JOB_CARD", `Job card opened by ${by}.`, { id: userId, name: by });
    await labLog(tx, { type: CARD_ENTITY, id: card.id }, "created", `${by} opened the job card of project ${p.ref}.`);
    return { id: card.id, created: true };
  });
}

function clean(input: JobCardInput): JobCardInput {
  const t = (v: unknown, max: number, what: string) => {
    const s = String(v ?? "").replace(/\r\n/g, "\n").trim();
    if (s.length > max) throw new UserFacingError(tooLong(what, max));
    return s;
  };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.cardDate)) throw new UserFacingError("Please choose the date of the job card.");
  const seen = new Set<string>();
  const rows = input.rows.map((r) => {
    if (!ROW_KEYS.includes(r.rowKey) || seen.has(r.rowKey)) throw new UserFacingError("A row of the job card could not be found. Please reload the page.");
    seen.add(r.rowKey);
    const def = JOB_CARD_ROWS.find((d) => d.key === r.rowKey)!;
    const md = def.source === "manual" && r.manualDate ? r.manualDate : null;
    if (md && !/^\d{4}-\d{2}-\d{2}$/.test(md)) throw new UserFacingError(`Please choose a date for "${def.label}".`);
    return { rowKey: r.rowKey, yes: r.yes === null ? null : !!r.yes, remark: t(r.remark, LIMIT.line, "the remark"), manualDate: md };
  });
  if (input.materialSpec.length > 30) throw new UserFacingError("Please keep the material specification to 30 fields or fewer.");
  if (input.files.length > 20) throw new UserFacingError("Please keep the uploads to 20 files or fewer.");
  return {
    cardDate: input.cardDate,
    testName: t(input.testName, LIMIT.short, "the test name"),
    rows,
    materialSpec: input.materialSpec.map((m) => ({ label: t(m.label, 100, "a label"), value: t(m.value, LIMIT.line, "a value") })).filter((m) => m.label || m.value),
    files: input.files.map((f) => ({ fileId: f.fileId, label: t(f.label, 100, "a file label") })),
  };
}

export async function saveJobCard(db: DB, id: string, raw: JobCardInput, userId: string, reason?: string | null) {
  const v = clean(raw);
  return db.transaction(async (tx) => {
    const doc = await lockDoc(tx, CARD_ENTITY, id);
    for (const f of v.files) {
      const [x] = await tx.select({ id: files.id }).from(files).where(eq(files.id, f.fileId));
      if (!x) throw new UserFacingError("An uploaded file could not be found. Please upload it again.");
    }
    const edit = await beginEdit(tx, CARD_ENTITY, doc, userId, reason);
    await tx.update(labJobCards).set({ cardDate: v.cardDate, testName: v.testName, materialSpec: v.materialSpec, updatedAt: new Date() }).where(eq(labJobCards.id, id));
    await tx.delete(labJobCardRows).where(eq(labJobCardRows.cardId, id));
    if (v.rows.length) await tx.insert(labJobCardRows).values(v.rows.map((r) => ({ cardId: id, ...r })));
    await tx.delete(labJobCardFiles).where(eq(labJobCardFiles.cardId, id));
    if (v.files.length) await tx.insert(labJobCardFiles).values(v.files.map((f, i) => ({ cardId: id, fileId: f.fileId, label: f.label, sortOrder: i })));
    await stampPreparer(tx, CARD_ENTITY, id, userId);
    if (!edit.note) await labLog(tx, { type: CARD_ENTITY, id }, "saved", `${await nameOf(tx, userId)} saved the job card.`);
    return { id, amendment: edit.amendment };
  });
}

export const checkJobCard = (db: DB, id: string, userId: string) => db.transaction((tx) => checkDoc(tx, CARD_ENTITY, id, userId));
export const sendBackJobCard = (db: DB, id: string, userId: string, reason: string) => db.transaction((tx) => sendBackDoc(tx, CARD_ENTITY, id, userId, reason));
export const approveJobCard = (db: DB, id: string, userId: string) =>
  db.transaction(async (tx) => {
    await approveDoc(tx, CARD_ENTITY, id, userId);
    const [c] = await tx.select().from(labJobCards).where(eq(labJobCards.id, id));
    if (c) await timeline(tx, c.projectId, "JOB_CARD", `Job card approved by ${c.approvedByName}.`, { id: userId, name: c.approvedByName ?? "" });
  });

/**
 * After an unsuccessful inspection the SAME job card is reopened, with remarks. Only the head of the department does it, with a reason.
 * The card goes back to a draft (R1, R2 ...); everything done before stays in History.
 */
export async function reworkJobCard(db: DB, id: string, userId: string, remarks: string, reason: string) {
  const why = needReason(reason);
  const rem = String(remarks ?? "").trim();
  if (!rem) throw new UserFacingError("Please write the remarks of the inspection.");
  if (rem.length > LIMIT.text) throw new UserFacingError(tooLong("the remarks", LIMIT.text));
  return db.transaction(async (tx) => {
    const doc = await lockDoc(tx, CARD_ENTITY, id);
    const [p] = await tx.select().from(projects).where(eq(projects.id, (doc as { projectId: string }).projectId));
    if (!(await isHeadOf(tx, userId, p?.deptCode ?? null))) throw new UserFacingError("Only the head of the department reopens a job card for rework.");
    if (doc.status !== "APPROVED") throw new UserFacingError("Only an approved job card is reopened for rework. This one is still being prepared.");
    const no = (doc as { reworkNo: number }).reworkNo + 1;
    const by = await nameOf(tx, userId);
    await tx.update(labJobCards).set({ status: "DRAFT", reworkNo: no, reworkRemarks: rem, checkedBy: null, checkedByName: null, checkedAt: null, approvedBy: null, approvedByName: null, approvedAt: null }).where(eq(labJobCards.id, id));
    await recordChange(tx, { kind: CARD_ENTITY, id, change: "REWORK", no, reason: why, byUserId: userId, byName: by });
    await labLog(tx, { type: CARD_ENTITY, id }, "rework", `${by} reopened the job card for rework ${reworkLabel(no)}. Remarks: ${rem}`, why);
    if (p) await timeline(tx, p.id, "JOB_CARD", `Job card reopened for rework ${reworkLabel(no)} by ${by}. Remarks: ${rem}`, { id: userId, name: by }, why);
    return { id, reworkNo: no };
  });
}

/** The department of the project of a job card (for the permission check before anything is changed). */
export async function jobCardDept(db: DB, id: string): Promise<string | null | undefined> {
  const [r] = await db.select({ d: projects.deptCode }).from(labJobCards).innerJoin(projects, eq(projects.id, labJobCards.projectId)).where(eq(labJobCards.id, id));
  return r ? r.d : undefined;
}
