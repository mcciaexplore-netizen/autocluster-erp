/**
 * What the Purchase (Module 8) database tests share: the people (one per authority level that matters), a way to be signed in as a
 * default role, and the reading of a record's History. Not a test itself. Each test file mocks the database and the signed-in person
 * (vi.mock) and calls setupPurchase() in beforeAll.
 */
import { and, eq, sql } from "drizzle-orm";
import type { DB } from "@/db/client";
import { ensureFoundation, saveDeptPeople, saveLeaders } from "@/db/org-writer";
import { ensureDefaultRoles } from "@/db/role-writer";
import * as s from "@/db/schema";
import { buildGrants } from "@/lib/auth/can";
import type { CurrentUser } from "@/lib/auth/current-user";
import { DEFAULT_ROLES } from "@/lib/auth/permissions";
import { loadDemoData, wipe } from "@/scripts/demo-data";

export const everywhere = { allDepartments: true, departments: [] as string[] };
/** What the app says when a reason is missing or too short (lib/reason.ts). */
export const NEEDS_REASON = /write why, in at least 5 letters/i;

export type NumberedSeries = "REQUEST" | "PCS" | "PO" | "GRN";

/**
 * Settings > Purchase as a test wants it: the numbering of these kinds of document is not set up and their running numbers are back at
 * nothing. Test files share one database, so a number set up by another file would otherwise still be there (Issue #63).
 */
export async function clearNumbering(db: DB, ...series: NumberedSeries[]) {
  for (const x of series) {
    await db.execute(sql`DELETE FROM pur_number_series WHERE series = ${x}`);
    await db.execute(sql`DELETE FROM pur_counters WHERE key LIKE ${`${x}|%`}`);
  }
}

export interface PurchaseCast {
  logReader: { userId: string; name: string; teamMemberId: string };
  /** Level 9, Purchase: makes vendors, quotations and orders. */
  purchase: string;
  /** A second Purchase person. */
  purchase2: string;
  /** Level 4, head of ENV: asks for purchases for ENV. */
  hod: string;
  /** Level 4, head of PPF. */
  hodOther: string;
  /** Level 8, Store: receives goods. */
  store: string;
  /** Level 11, Accounts. */
  accounts: string;
  /** Level 10, Admin. */
  admin: string;
  agm: string;
  md: string;
}

export const person = async (db: DB, name: string) => {
  const [m] = await db.insert(s.teamMembers).values({ name }).returning({ id: s.teamMembers.id });
  const [u] = await db
    .insert(s.appUsers)
    .values({ teamMemberId: m.id, fullName: name, email: `${name.toLowerCase().replace(/\W+/g, ".")}@example.test`, canSignIn: true })
    .returning({ id: s.appUsers.id });
  return u.id;
};

export const giveLevel = async (db: DB, userId: string, level: number) => {
  const [r] = await db.select({ id: s.roles.id }).from(s.roles).where(eq(s.roles.authorityLevel, level));
  await db.insert(s.userRoles).values({ userId, roleId: r.id });
};

export const inDepartment = (db: DB, userId: string, deptCode: string) => db.insert(s.userDepartments).values({ userId, deptCode });

/** Wipes the database, loads the demo data and makes the people. */
export async function setupPurchase(db: DB): Promise<PurchaseCast> {
  await db.transaction(async (tx) => {
    await wipe(tx);
    await loadDemoData(tx, { quiet: true });
  });
  // Settings > Purchase starts empty for every file: nothing numbered, no limits, no bands (another file in the same database may have set them).
  await clearNumbering(db, "REQUEST", "PCS", "PO", "GRN");
  await db.execute(sql`DELETE FROM pur_settings`);
  await db.execute(sql`DELETE FROM pur_bands`);
  await ensureDefaultRoles(db);
  await ensureFoundation(db);
  const [lm] = await db.insert(s.teamMembers).values({ name: "Lena Log-Reader" }).returning({ id: s.teamMembers.id });
  const [lu] = await db.insert(s.appUsers).values({ teamMemberId: lm.id, fullName: "Lena Log-Reader", email: "lena.log-reader@example.test", canSignIn: true }).returning({ id: s.appUsers.id });
  const cast: PurchaseCast = {
    logReader: { userId: lu.id, name: "Lena Log-Reader", teamMemberId: lm.id },
    purchase: await person(db, "Priya Purchase-Test"),
    purchase2: await person(db, "Pranav Purchase2-Test"),
    hod: await person(db, "Hari HOD-Purchase"),
    hodOther: await person(db, "Hema HODOther-Purchase"),
    store: await person(db, "Sana Store-Purchase"),
    accounts: await person(db, "Amit Accounts-Purchase"),
    admin: await person(db, "Anil Admin-Purchase"),
    agm: await person(db, "Asha AGM-Purchase"),
    md: await person(db, "Mohan MD-Purchase"),
  };
  await giveLevel(db, cast.purchase, 9);
  await giveLevel(db, cast.purchase2, 9);
  await giveLevel(db, cast.hod, 4);
  await giveLevel(db, cast.hodOther, 4);
  await giveLevel(db, cast.store, 8);
  await giveLevel(db, cast.accounts, 11);
  await giveLevel(db, cast.admin, 10);
  await giveLevel(db, cast.agm, 12);
  await giveLevel(db, cast.md, 13);
  await saveDeptPeople(db, "ENV", { head: cast.hod, assistants: [] });
  await saveDeptPeople(db, "PPF", { head: cast.hodOther, assistants: [] });
  await saveLeaders(db, { AGM: [cast.agm], MD: [cast.md] });
  await inDepartment(db, cast.hod, "ENV");
  await inDepartment(db, cast.hodOther, "PPF");
  return cast;
}

/** A signed-in person with a default role: everywhere, or only in the departments given. */
export function userAs(role: string, userId: string, scope: { allDepartments: boolean; departments: string[] } = everywhere): CurrentUser {
  const r = DEFAULT_ROLES.find((x) => x.name === role);
  if (!r) throw new Error(`No default role called ${role}`);
  const grants = buildGrants([{ scopeOwnDepartments: !!r.scopeOwnDepartments, permissions: r.permissions as string[] }], scope);
  return { id: userId, authUserId: "t", sessionId: "t", name: `Test ${role}`, email: "t@example.com", mobile: null, teamMemberId: "00000000-0000-4000-8000-0000000000bb", mustChangePassword: false, isDemo: false, ...scope, roles: [{ id: 1, name: role }], grants } as CurrentUser;
}

/** What the Activity log (the History pop-up) holds about one record, oldest first. */
export const historyOf = (db: DB, type: string, id: string) => db.select().from(s.activityLog).where(and(eq(s.activityLog.entityType, type), eq(s.activityLog.entityId, id))).orderBy(s.activityLog.id);

/** A file as the drag-and-drop box leaves it (kind CRM). */
export const crmFile = async (db: DB, name: string, mime = "application/pdf") =>
  (await db.insert(s.files).values({ kind: "CRM", blobPath: `local/${name}`, fileName: name, size: 10, mime }).returning({ id: s.files.id }))[0].id;
