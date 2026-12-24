/**
 * Who may be named "Reviewed By" on a test report (Issue #106): the Assistant Managers and the head of the report's own department who hold
 * the review right (lab.review), never the person who tested it, and nobody who is switched off. The report page offers exactly this list,
 * and sending a report for review refuses anyone else, so a request made by hand cannot name a person from another department or oneself.
 * Kept free of Next.js imports so scripts and tests can use it.
 */
import { and, asc, eq, isNull } from "drizzle-orm";
import type { DB, Tx } from "./client";
import { loadDirectory } from "./org-writer";
import { appUsers, rolePermissions, userRoles } from "./schema";
import type { ReviewerChoice } from "@/lib/lab/reviewers";

/** The people who may review a department's report, Assistant Managers first. `exclude`: the person who tested it, and whoever else must not review. */
export async function reviewersOf(tx: DB | Tx, deptCode: string | null | undefined, exclude: (string | null | undefined)[]): Promise<ReviewerChoice[]> {
  if (!deptCode) return [];
  const out = new Set(exclude.filter((x): x is string => !!x));
  const holders = await tx
    .selectDistinct({ id: appUsers.id, name: appUsers.fullName })
    .from(appUsers)
    .innerJoin(userRoles, eq(userRoles.userId, appUsers.id))
    .innerJoin(rolePermissions, eq(rolePermissions.roleId, userRoles.roleId))
    .where(and(eq(rolePermissions.permission, "lab.review"), isNull(appUsers.deactivatedAt)))
    .orderBy(asc(appUsers.fullName));
  const dir = await loadDirectory(tx);
  const assistants = new Set(dir.assistants.get(deptCode) ?? []);
  const heads = new Set(dir.heads.get(deptCode) ?? []);
  const ofDept = holders.filter((h) => (assistants.has(h.id) || heads.has(h.id)) && !out.has(h.id));
  return ofDept.map((h) => ({ ...h, kind: assistants.has(h.id) ? ("ASSISTANT" as const) : ("HEAD" as const) })).sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === "ASSISTANT" ? -1 : 1));
}
