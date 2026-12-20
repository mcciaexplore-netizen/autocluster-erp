/**
 * The steps feasibility forms, job cards and raw data sheets share: a draft is saved freely (every save is in History); once it is
 * checked, any change needs a reason and sends it back to a draft; once it is approved, a change is an amendment (A1, A2 ...) with its
 * reason, kept in History. The person who checks is never the person who prepared it. Written once, used by three kinds of form.
 */
import { eq } from "drizzle-orm";
import { labFeasibility, labJobCards, labSheets } from "./schema";
import type { Tx } from "./client";
import { DOC_LABEL, DOC_STATUS_LABEL, editEffect, labLog, nameOf, needReason, recordChange, wrongState, type DocKind } from "./lab-common";
import { UserFacingError } from "./quote-writer";
import { amendLabel } from "@/lib/lab/jobcard";

interface Cfg {
  table: typeof labFeasibility | typeof labJobCards | typeof labSheets;
  /** The column that says who prepared (made the last save) and their name. */
  by: "preparedBy" | "testedBy";
  byName: "preparedByName" | "testedByName";
}
const CFG: Record<DocKind, Cfg> = {
  lab_feasibility: { table: labFeasibility, by: "preparedBy", byName: "preparedByName" },
  lab_job_card: { table: labJobCards, by: "preparedBy", byName: "preparedByName" },
  lab_sheet: { table: labSheets, by: "testedBy", byName: "testedByName" },
};

// The three tables share these columns, so one set of statements serves them all; the typing is loosened in this one place.
/* eslint-disable @typescript-eslint/no-explicit-any */
const T = (k: DocKind) => CFG[k].table as any;

export interface DocState {
  id: string;
  status: string;
  amendNo: number;
  preparer: string | null;
}

/** The row each kind of form has in its own table. */
interface DocRows {
  lab_feasibility: typeof labFeasibility.$inferSelect;
  lab_job_card: typeof labJobCards.$inferSelect;
  lab_sheet: typeof labSheets.$inferSelect;
}
/** A locked form: its own row (so a job card has its projectId and rework number, a sheet its template) plus who prepared it. */
export type LockedDoc<K extends DocKind = DocKind> = DocRows[K] & { preparer: string | null };

export async function lockDoc<K extends DocKind>(tx: Tx, kind: K, id: string): Promise<LockedDoc<K>> {
  const t = T(kind);
  const [row] = await tx.select().from(t).where(eq(t.id, id)).for("update");
  if (!row) throw new UserFacingError(`This ${DOC_LABEL[kind]} could not be found.`);
  return { ...row, preparer: row[CFG[kind].by] ?? null } as LockedDoc<K>;
}

export interface EditResult {
  /** The amendment number when this change is an amendment (A1, A2 ...), else null. */
  amendment: number | null;
  /** What to say in History after the change: "" for a plain draft save. */
  note: string;
}

/**
 * Called before a change is saved. A draft: nothing. A checked form: needs a reason, goes back to a draft. An approved one: needs a
 * reason, goes back to a draft as an amendment. Returns what the writer puts in the Activity log. The caller saves the content after.
 */
export async function beginEdit(tx: Tx, kind: DocKind, doc: DocState, userId: string, reason: string | null | undefined): Promise<EditResult> {
  const effect = editEffect(doc.status);
  if (effect === "FREE") return { amendment: null, note: "" };
  const why = needReason(reason);
  const t = T(kind);
  const byName = await nameOf(tx, userId);
  const cleared = { status: "DRAFT", checkedBy: null, checkedByName: null, checkedAt: null, approvedBy: null, approvedByName: null, approvedAt: null };
  if (effect === "AMEND") {
    const no = doc.amendNo + 1;
    await tx.update(t).set({ ...cleared, amendNo: no }).where(eq(t.id, doc.id));
    await recordChange(tx, { kind, id: doc.id, change: "AMENDMENT", no, reason: why, byUserId: userId, byName });
    await labLog(tx, { type: kind, id: doc.id }, "amended", `Amendment ${amendLabel(no)} of the ${DOC_LABEL[kind]} by ${byName}: it goes back to a draft to be checked and approved again.`, why);
    return { amendment: no, note: `amendment ${amendLabel(no)}` };
  }
  await tx.update(t).set(cleared).where(eq(t.id, doc.id));
  await labLog(tx, { type: kind, id: doc.id }, "changed after check", `${byName} changed the checked ${DOC_LABEL[kind]}: it goes back to a draft to be checked again.`, why);
  return { amendment: null, note: "changed after it was checked" };
}

/** Stamps who made this save (the preparer), so the person who checks next is a different person. */
export async function stampPreparer(tx: Tx, kind: DocKind, id: string, userId: string) {
  const t = T(kind);
  await tx.update(t).set({ [CFG[kind].by]: userId, [CFG[kind].byName]: await nameOf(tx, userId) }).where(eq(t.id, id));
}

/** Draft -> Checked. Not the person who prepared it. */
export async function checkDoc(tx: Tx, kind: DocKind, id: string, userId: string) {
  const d = await lockDoc(tx, kind, id);
  if (d.status !== "DRAFT") throw wrongState(DOC_LABEL[kind], d.status);
  if (d.preparer === userId) throw new UserFacingError(`You prepared this ${DOC_LABEL[kind]}, so someone else checks it.`);
  const t = T(kind);
  const by = await nameOf(tx, userId);
  await tx.update(t).set({ status: "CHECKED", checkedBy: userId, checkedByName: by, checkedAt: new Date() }).where(eq(t.id, id));
  await labLog(tx, { type: kind, id }, "checked", `${by} checked the ${DOC_LABEL[kind]}.`);
}

/** Checked -> Approved. */
export async function approveDoc(tx: Tx, kind: DocKind, id: string, userId: string) {
  const d = await lockDoc(tx, kind, id);
  if (d.status !== "CHECKED") throw new UserFacingError(d.status === "APPROVED" ? `This ${DOC_LABEL[kind]} is already approved.` : `This ${DOC_LABEL[kind]} has to be checked first.`);
  const t = T(kind);
  const by = await nameOf(tx, userId);
  await tx.update(t).set({ status: "APPROVED", approvedBy: userId, approvedByName: by, approvedAt: new Date() }).where(eq(t.id, id));
  await labLog(tx, { type: kind, id }, "approved", `${by} approved the ${DOC_LABEL[kind]}.`);
}

/** The checker or approver sends a checked form back to a draft, with a reason. */
export async function sendBackDoc(tx: Tx, kind: DocKind, id: string, userId: string, reason: string) {
  const why = needReason(reason);
  const d = await lockDoc(tx, kind, id);
  if (d.status !== "CHECKED") throw new UserFacingError(`Only a checked ${DOC_LABEL[kind]} can be sent back.`);
  const t = T(kind);
  const by = await nameOf(tx, userId);
  await tx.update(t).set({ status: "DRAFT", checkedBy: null, checkedByName: null, checkedAt: null }).where(eq(t.id, id));
  await labLog(tx, { type: kind, id }, "sent back", `${by} sent the ${DOC_LABEL[kind]} back to a draft.`, why);
}

export const statusText = (s: string) => DOC_STATUS_LABEL[s as keyof typeof DOC_STATUS_LABEL] ?? s;
