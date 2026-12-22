/**
 * Maintenance (Module 9), shared by the writers: History (who did what and when), names, running numbers, and checks on uploaded files.
 * Kept free of Next.js imports so scripts, jobs and tests can use it.
 */
import { eq, inArray, sql } from "drizzle-orm";
import { reportActivity } from "../lib/auth/actor";
import { cleanReason, withReason } from "../lib/reason";
import type { DB, Tx } from "./client";
import { UserFacingError } from "./quote-writer";
import { appUsers, crmCertificates, crmNdas, files, mntCounters, mntHistory, mntSettings, type MntSettings } from "./schema";

export const MNT_AREA = "Maintenance";
export type MntEntity = "equipment" | "calibration" | "request" | "amc" | "settings";

export async function getMntSettings(db: DB | Tx): Promise<MntSettings> {
  const [row] = await db.select().from(mntSettings).where(eq(mntSettings.id, 1));
  if (row) return row;
  // A machine out of calibration starts at "Warn": a warning and a reason (Pratik's answer 1); the column's own default is Warn too (issue #67).
  await db.insert(mntSettings).values({ id: 1, hardBlockPolicy: "WARN" }).onConflictDoNothing();
  const [made] = await db.select().from(mntSettings).where(eq(mntSettings.id, 1));
  return made;
}

export async function nameOf(db: DB | Tx, userId: string | null): Promise<string> {
  if (!userId) return "System";
  const [u] = await db.select({ n: appUsers.fullName }).from(appUsers).where(eq(appUsers.id, userId));
  return u?.n ?? "Someone";
}

/** One thing that happened: kept in Maintenance's History and in the Activity log. `userId` null means the system (a job). */
export async function mntLog(tx: DB | Tx, entity: { kind: MntEntity; id: string }, action: string, detail: string, userId: string | null, reason?: string | null) {
  await tx.insert(mntHistory).values({ entityKind: entity.kind, entityId: entity.id, action, detail: detail.slice(0, 1000), reason: reason ?? null, byUserId: userId, byName: await nameOf(tx, userId) });
  await reportActivity(tx, { area: MNT_AREA, action, summary: reason ? withReason(detail, reason) : detail, entityType: `mnt_${entity.kind}`, entityId: entity.id });
}

/** The reason, cleaned (at least 5 letters), or a plain message. */
export function needReason(reason: string | null | undefined): string {
  const r = cleanReason(reason ?? "");
  if (!r.ok) throw new UserFacingError(r.message);
  return r.reason;
}

/** Wraps a plain Error from a text check (cleanText) as something the person is told. */
export function told<T>(fn: () => T): T {
  try {
    return fn();
  } catch (e) {
    if (e instanceof UserFacingError) throw e;
    throw new UserFacingError(e instanceof Error ? e.message : "Please check the details.");
  }
}

/** The next number of a running series (a request number): never goes backwards, never repeats. */
export async function nextSeq(tx: DB | Tx, key: string): Promise<number> {
  const [row] = await tx
    .insert(mntCounters)
    .values({ key, lastSeq: 1 })
    .onConflictDoUpdate({ target: mntCounters.key, set: { lastSeq: sql`${mntCounters.lastSeq} + 1` } })
    .returning({ n: mntCounters.lastSeq });
  return row.n;
}

/**
 * A file Maintenance keeps (a photo, a certificate, a contract, a visit report) must be one uploaded with the CRM drag-and-drop box, and never
 * a company's NDA or certificate file: those have their own, narrower rule for who may open them (lib/file-access.ts, Issue #28), and
 * Maintenance must not be a way round it. The same rule Lab work and Quotations follow.
 */
export async function checkMntFiles(db: DB | Tx, ids: (string | null | undefined)[], notFound = "That file could not be found. Please upload it again."): Promise<void> {
  const unique = [...new Set(ids.filter((x): x is string => !!x))];
  if (!unique.length) return;
  const rows = await db.select({ id: files.id, kind: files.kind }).from(files).where(inArray(files.id, unique));
  if (rows.length !== unique.length || rows.some((f) => f.kind !== "CRM")) throw new UserFacingError(notFound);
  const [cert] = await db.select({ id: crmCertificates.id }).from(crmCertificates).where(inArray(crmCertificates.fileId, unique)).limit(1);
  const [nda] = await db.select({ id: crmNdas.id }).from(crmNdas).where(inArray(crmNdas.fileId, unique)).limit(1);
  if (cert || nda) throw new UserFacingError("A company's NDA or certificate file cannot be used here. Please upload the file again.");
}

export const uuidLike = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
