/**
 * Who issues a test report (Issue #96): only the head (HOD) of the report's own department, or the one "alternate authorised signatory"
 * the department may name in Settings > Lab work (empty: only the head). Nobody else, whatever their level or rights: not Level 1 (who only
 * sends an issued report), not an Assistant Manager (Level 5), not the AGM, the MD or an Admin, unless Settings > Organisation makes that
 * person the department's head or Settings > Lab work names them. A report without a department is issued by nobody.
 * Kept free of Next.js imports so scripts and tests can use it.
 */
import { and, eq, isNull } from "drizzle-orm";
import type { DB, Tx } from "./client";
import { loadDirectory } from "./org-writer";
import { UserFacingError } from "./quote-writer";
import { appUsers, departments, labDeptReportSettings } from "./schema";
import { labLog, needReason, SETTING_ENTITY } from "./lab-common";

export const NOT_ISSUER = "Only the head of this report's department (the HOD), or the department's alternate authorised signatory (Settings > Lab work), issues a test report.";

/** The people who may issue a department's reports: its heads, and its alternate signatory when one is named and still active. */
export async function issuersOf(tx: DB | Tx, deptCode: string | null | undefined): Promise<string[]> {
  if (!deptCode) return [];
  const dir = await loadDirectory(tx);
  const heads = dir.heads.get(deptCode) ?? [];
  const [alt] = await tx
    .select({ id: appUsers.id })
    .from(labDeptReportSettings)
    .innerJoin(appUsers, eq(appUsers.id, labDeptReportSettings.alternateSignatoryId))
    .where(and(eq(labDeptReportSettings.deptCode, deptCode), isNull(appUsers.deactivatedAt)));
  return [...new Set([...heads, ...(alt ? [alt.id] : [])])];
}

export async function mayIssueReport(tx: DB | Tx, userId: string, deptCode: string | null | undefined): Promise<boolean> {
  return (await issuersOf(tx, deptCode)).includes(userId);
}

/** Settings > Lab work: the department's alternate authorised signatory, or nobody (null). A one-line reason is asked and goes to History. */
export async function saveAlternateSignatory(db: DB, deptCode: string, userId: string | null, reason: string | null | undefined) {
  const why = needReason(reason);
  const [d] = await db.select().from(departments).where(eq(departments.code, deptCode));
  if (!d || !d.isLab) throw new UserFacingError("Please choose a lab department.");
  let name = "";
  if (userId) {
    const [u] = await db.select({ id: appUsers.id, name: appUsers.fullName }).from(appUsers).where(and(eq(appUsers.id, userId), isNull(appUsers.deactivatedAt)));
    if (!u) throw new UserFacingError("Please choose an active person from the list.");
    name = u.name;
  }
  await db
    .insert(labDeptReportSettings)
    .values({ deptCode, alternateSignatoryId: userId })
    .onConflictDoUpdate({ target: labDeptReportSettings.deptCode, set: { alternateSignatoryId: userId, updatedAt: new Date() } });
  await labLog(db, { type: SETTING_ENTITY, id: "lab" }, "changed", userId ? `Made ${name} the alternate authorised signatory of ${d.name}: they may issue its test reports besides the head.` : `${d.name} has no alternate authorised signatory now: only its head issues its test reports.`, why);
}
