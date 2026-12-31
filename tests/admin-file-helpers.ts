/** Shared by the tests that open an Admin attachment through the real download address (expense bill, vendor bill, request photo). Made-up people and files only. */
import type { DB } from "@/db/client";
import { ensureFoundation } from "@/db/org-writer";
import { ensureDefaultRoles } from "@/db/role-writer";
import * as s from "@/db/schema";
import { loadDemoData, wipe } from "@/scripts/demo-data";
import { giveLevel, giveRole, inDepartment, person } from "./maintenance-helpers";

/** What the download address answers here: no file storage is set up in tests, so "allowed" is 503, "refused" is 403 and "not signed in" is a 303 to the sign-in page. */
export const [ALLOWED, REFUSED, SIGN_IN] = [503, 403, 303] as const;

export const PEOPLE = ["admin", "adminHead", "level10", "accounts", "agm", "md", "envHead", "envAssistant", "worker", "nobody"] as const;
export type Person = (typeof PEOPLE)[number];

/**
 * A wiped database with the demo data, the roles and the foundation, and one person of each kind that matters to an Admin file: the Admin role, the head of the
 * Admin department, Level 10, Accounts (11), the AGM (12), the MD (13), the head and an Assistant Manager of another department, an execution-level worker and
 * somebody with no role at all.
 */
export async function setUpFilePeople(db: DB): Promise<Record<Person, string>> {
  await db.transaction(async (tx) => {
    await wipe(tx);
    await loadDemoData(tx, { quiet: true });
  });
  await ensureDefaultRoles(db);
  await ensureFoundation(db);
  const ids = {} as Record<Person, string>;
  for (const k of PEOPLE) ids[k] = await person(db, `Demo File ${k}`);
  await giveRole(db, ids.admin, "Admin");
  const [d] = (await db.select({ code: s.departments.code }).from(s.departments)).filter((x) => ["ADMIN", "ADM"].includes(x.code));
  for (const [who, level, dept] of [[ids.adminHead, 4, d.code], [ids.level10, 10, d.code], [ids.envHead, 4, "ENV"], [ids.envAssistant, 5, "ENV"], [ids.worker, 6, d.code]] as const) {
    await giveLevel(db, who, level);
    await inDepartment(db, who, dept);
  }
  await giveLevel(db, ids.accounts, 11);
  await giveLevel(db, ids.agm, 12);
  await giveLevel(db, ids.md, 13);
  return ids;
}

/** A file row like the ones the shared upload box makes (kind CRM); nothing is stored anywhere. */
export async function demoFile(db: DB, name: string): Promise<string> {
  const [f] = await db.insert(s.files).values({ kind: "CRM", blobPath: `demo/${name}.pdf`, fileName: `${name}.pdf`, mime: "application/pdf", size: 10 }).returning({ id: s.files.id });
  return f.id;
}
