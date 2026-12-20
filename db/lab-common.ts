/**
 * Lab work (Module 6), shared by the writers: the Activity log (the History pop-up), names, the head of a department, and the
 * document steps every lab form follows: Draft, Checked, Approved, with a reason for every change after the first check.
 * Kept free of Next.js imports so scripts and tests can use it.
 */
import { and, eq, inArray } from "drizzle-orm";
import { reportActivity } from "../lib/auth/actor";
import { cleanReason, withReason } from "@/lib/reason";
import type { DB, Tx } from "./client";
import { loadDirectory } from "./org-writer";
import { UserFacingError } from "./quote-writer";
import { appUsers, crmCertificates, crmNdas, files, labChanges, labSettings, projectEvents, type LabSettings } from "./schema";

export const LAB_AREA = "Lab work";
export const FEAS_ENTITY = "lab_feasibility";
export const CARD_ENTITY = "lab_job_card";
export const SHEET_ENTITY = "lab_sheet";
export const REPORT_ENTITY = "lab_report";
export const SETTING_ENTITY = "settings";

export type DocKind = typeof FEAS_ENTITY | typeof CARD_ENTITY | typeof SHEET_ENTITY;
export const DOC_LABEL: Record<DocKind, string> = { lab_feasibility: "feasibility form", lab_job_card: "job card", lab_sheet: "raw data sheet" };

/** One thing that happened: in the Activity log, where the History pop-up of that document finds it. */
export async function labLog(tx: DB | Tx, entity: { type: string; id: string }, action: string, summary: string, reason?: string | null) {
  await reportActivity(tx, { area: LAB_AREA, action, summary: reason ? withReason(summary, reason) : summary, entityType: entity.type, entityId: entity.id });
}

export async function nameOf(db: DB | Tx, userId: string | null): Promise<string> {
  if (!userId) return "System";
  const [u] = await db.select({ n: appUsers.fullName }).from(appUsers).where(eq(appUsers.id, userId));
  return u?.n ?? "Someone";
}

/**
 * A file a lab form keeps (a feasibility drawing, a job card file, a report photo, a signature picture) must be one uploaded with the
 * CRM drag-and-drop box, and never a company's NDA or certificate file: those have their own, narrower rule for who may open them
 * (lib/file-access.ts, Issue #28), and a lab form must not be a way round it. The same rule Quotations follows for its files.
 */
export async function checkLabFiles(db: DB | Tx, ids: string[], notFound: string): Promise<{ id: string; mime: string }[]> {
  const unique = [...new Set(ids)];
  if (!unique.length) return [];
  const rows = await db.select({ id: files.id, kind: files.kind, mime: files.mime }).from(files).where(inArray(files.id, unique));
  if (rows.length !== unique.length || rows.some((f) => f.kind !== "CRM")) throw new UserFacingError(notFound);
  const [cert] = await db.select({ id: crmCertificates.id }).from(crmCertificates).where(inArray(crmCertificates.fileId, unique)).limit(1);
  const [nda] = await db.select({ id: crmNdas.id }).from(crmNdas).where(inArray(crmNdas.fileId, unique)).limit(1);
  if (cert || nda) throw new UserFacingError("A company's NDA or certificate file cannot be used here. Please upload the file again.");
  return rows.map((f) => ({ id: f.id, mime: f.mime }));
}

export async function getLabSettings(db: DB | Tx): Promise<LabSettings> {
  const [row] = await db.select().from(labSettings).where(eq(labSettings.id, 1));
  if (row) return row;
  await db.insert(labSettings).values({ id: 1 }).onConflictDoNothing();
  const [made] = await db.select().from(labSettings).where(eq(labSettings.id, 1));
  return made;
}

/** Is this person the head of that department (in Settings > Organisation)? Only the head reopens a job card. */
export async function isHeadOf(db: DB | Tx, userId: string, deptCode: string | null): Promise<boolean> {
  if (!deptCode) return false;
  const dir = await loadDirectory(db);
  return (dir.heads.get(deptCode) ?? []).includes(userId);
}

export function needReason(reason: string | null | undefined): string {
  const r = cleanReason(reason ?? "");
  if (!r.ok) throw new UserFacingError(r.message);
  return r.reason;
}

// ---- The steps every lab form follows ---------------------------------------------------------------------------------------------------

export type DocStatus = "DRAFT" | "CHECKED" | "APPROVED";
export const DOC_STATUS_LABEL: Record<DocStatus, string> = { DRAFT: "Draft", CHECKED: "Checked", APPROVED: "Approved" };

/** The columns every form that is checked and approved has (feasibility form, job card, raw data sheet). */
export interface DocRow {
  id: string;
  status: string;
  amendNo: number;
  /** The person who prepared it: who made the last save. */
  preparer: string | null;
  checkedBy: string | null;
}

/** What a save does to the form's state. A draft is saved freely; a checked or approved form needs a reason and goes back to a draft. */
export function editEffect(status: string): "FREE" | "REOPEN_CHECKED" | "AMEND" {
  if (status === "APPROVED") return "AMEND";
  if (status === "CHECKED") return "REOPEN_CHECKED";
  return "FREE";
}

/** The amendment number the next amendment gets (A1, A2 ...), and the line in History. */
export async function recordChange(tx: Tx, e: { kind: DocKind; id: string; change: "AMENDMENT" | "REWORK"; no: number; reason: string; byUserId: string | null; byName: string }) {
  await tx.insert(labChanges).values({ entityKind: e.kind, entityId: e.id, kind: e.change, no: e.no, reason: e.reason, byUserId: e.byUserId, byName: e.byName });
}

export async function changesOf(db: DB | Tx, kind: DocKind, id: string) {
  return db.select().from(labChanges).where(and(eq(labChanges.entityKind, kind), eq(labChanges.entityId, id))).orderBy(labChanges.id);
}

/** The error for a form that is not in a state to do what was asked, in plain words. */
export const wrongState = (what: string, status: string) => new UserFacingError(`This ${what} is ${DOC_STATUS_LABEL[(status as DocStatus)]?.toLowerCase() ?? status.toLowerCase()}, so this is not possible.`);

/** A line on the project's timeline (kept for good). The History pop-up has its own line through labLog, so this adds no second one. */
export async function timeline(tx: DB | Tx, projectId: string, kind: string, summary: string, by: { id: string | null; name: string }, reason?: string | null) {
  await tx.insert(projectEvents).values({ projectId, kind, byUserId: by.id, byName: by.name, summary, reason: reason ?? null });
}
