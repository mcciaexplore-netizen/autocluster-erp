/** Incubation (Module 10), shared by the writers and the screens: the settings, History, request numbers and who is told. Kept free of Next.js imports. */
import { eq, sql } from "drizzle-orm";
import { reportActivity } from "../lib/auth/actor";
import type { CurrentUser } from "../lib/auth/current-user";
import type { Permission } from "../lib/auth/permissions";
import { canIncubation, INC_DEPT_CODES } from "../lib/incubation/access";
import { financialYear } from "../lib/pricing";
import { getAdmSettings } from "./admin-common";
import { billSettingsOf } from "./admin-rent-bill-writer";
import { orgShort } from "./training-common";
import type { DB, Tx } from "./client";
import { loadDirectory } from "./org-writer";
import { UserFacingError } from "./quote-writer";
import { appUsers, departments, settings } from "./schema";
import { incCounters, incHistory, incSettings } from "./schema-incubation";

export const INC = INC_DEPT_CODES[0];
export const INC_NOTICE_KIND = "incubation";
export type IncUser = Pick<CurrentUser, "id" | "grants">;

export async function getIncSettings(db: DB | Tx) {
  const [row] = await db.select().from(incSettings).where(eq(incSettings.id, 1));
  if (row) return row;
  await db.insert(incSettings).values({ id: 1 }).onConflictDoNothing();
  return (await db.select().from(incSettings).where(eq(incSettings.id, 1)))[0];
}

/** Who bills the incubatees: the name in Settings > Incubation, or the institute itself. */
export async function billingEntity(db: DB | Tx): Promise<string> {
  const { entityName } = await getIncSettings(db);
  if (entityName) return entityName;
  return (await db.select({ n: settings.orgName }).from(settings).where(eq(settings.id, 1)))[0]?.n ?? "The institute";
}

export const deptName = async (db: DB | Tx, code: string) => (await db.select({ n: departments.name }).from(departments).where(eq(departments.code, code)))[0]?.n ?? code;

/** The incubatees' rent bills use Admin's own set-up (state, GST rates, codes, days to pay), under Incubation's department. */
export async function incBillSettings(db: DB | Tx) {
  const inc = await getIncSettings(db);
  return { billedHere: inc.billedHere, entityName: await billingEntity(db), settings: { ...billSettingsOf(await getAdmSettings(db)), deptCode: inc.billDeptCode } };
}

/** `id`: the tenant's id for everything about an incubatee, or "settings". */
export async function incLog(tx: DB | Tx, id: string, action: string, detail: string, userId: string | null) {
  const [u] = userId ? await tx.select({ n: appUsers.fullName }).from(appUsers).where(eq(appUsers.id, userId)) : [];
  await tx.insert(incHistory).values({ entityId: id, action, detail: detail.slice(0, 1500), byUserId: userId, byName: u?.n ?? "System" });
  await reportActivity(tx, { area: "Incubation", action, summary: detail, entityType: id === "settings" ? "inc_settings" : "inc_incubatee", entityId: id });
}

/** The action checks the right; this checks it is held in the Incubation department (a head of another department holds it only for their own). */
export function mustIncubation(me: IncUser, perm: Permission) {
  if (!canIncubation(me, perm)) throw new UserFacingError("Only the Incubation department can do this.");
}

export async function nextRequestNumber(tx: Tx, today: string): Promise<string> {
  const fy = financialYear(new Date(`${today}T00:00:00`));
  const [c] = await tx
    .insert(incCounters)
    .values({ kind: "REQUEST", fy, last: 1 })
    .onConflictDoUpdate({ target: [incCounters.kind, incCounters.fy], set: { last: sql`${incCounters.last} + 1` } })
    .returning({ last: incCounters.last });
  return `${await orgShort(tx)}/INC/${fy}/${String(c.last).padStart(4, "0")}`;
}

/** The head of a department; when nobody is named, its assistant managers. */
export async function headsOf(db: DB | Tx, dept: string): Promise<string[]> {
  const dir = await loadDirectory(db);
  const heads = dir.heads.get(dept) ?? [];
  return [...(heads.length ? heads : (dir.assistants.get(dept) ?? []))];
}
/** Incubation's own people: its head, its assistant managers and its members. */
export async function incubationPeople(db: DB | Tx): Promise<string[]> {
  const dir = await loadDirectory(db);
  return [...new Set([...(dir.heads.get(INC) ?? []), ...(dir.assistants.get(INC) ?? []), ...(dir.members.get(INC) ?? [])])];
}
