/** Skill Development (Module 10), shared by the writers and the screens: the settings, History, running numbers and who the head is. Kept free of Next.js imports. */
import { eq, sql } from "drizzle-orm";
import { reportActivity } from "../lib/auth/actor";
import type { CurrentUser } from "../lib/auth/current-user";
import type { Permission } from "../lib/auth/permissions";
import { cleanReason } from "../lib/reason";
import { financialYear } from "../lib/pricing";
import { canTraining, SKILL_DEPT_CODES } from "../lib/training/access";
import type { DB, Tx } from "./client";
import { loadDirectory } from "./org-writer";
import { UserFacingError } from "./quote-writer";
import { appUsers, settings } from "./schema";
import { trnCounters, trnHistory, trnSettings } from "./schema-training";

export const TRAINING_AREA = "Skill Development";
export const SKILL = SKILL_DEPT_CODES[0];
export type TrnUser = Pick<CurrentUser, "id" | "grants">;
export type TrnEntity = "programme" | "faculty" | "committee" | "settings" | "list";

export async function getTrnSettings(db: DB | Tx) {
  const [row] = await db.select().from(trnSettings).where(eq(trnSettings.id, 1));
  if (row) return row;
  await db.insert(trnSettings).values({ id: 1 }).onConflictDoNothing();
  return (await db.select().from(trnSettings).where(eq(trnSettings.id, 1)))[0];
}

export async function trnLog(tx: DB | Tx, entity: { kind: TrnEntity; id: string }, action: string, detail: string, userId: string | null) {
  const [u] = userId ? await tx.select({ n: appUsers.fullName }).from(appUsers).where(eq(appUsers.id, userId)) : [];
  await tx.insert(trnHistory).values({ entityKind: entity.kind, entityId: entity.id, action, detail: detail.slice(0, 1500), byUserId: userId, byName: u?.n ?? "System" });
  await reportActivity(tx, { area: TRAINING_AREA, action, summary: detail, entityType: `trn_${entity.kind}`, entityId: entity.id });
}

export function needReason(reason: string | null | undefined): string {
  const r = cleanReason(reason ?? "");
  if (!r.ok) throw new UserFacingError(r.message);
  return r.reason;
}

export function words(v: string | null | undefined, max: number, what: string, required = true): string {
  const s = (v ?? "").replace(/\r\n/g, "\n").trim();
  if (required && !s) throw new UserFacingError(`Please write ${what}.`);
  if (s.length > max) throw new UserFacingError(`Please keep ${what} under ${max} characters.`);
  return s;
}

/** The action checks the right; this checks it is held in the Skill Development department (a head of another department holds it only for their own). */
export function mustTraining(me: TrnUser, perm: Permission) {
  if (!canTraining(me, perm)) throw new UserFacingError("Only the Skill Development department can do this.");
}

/** Faculty members are registered by the head of Skill Development, or by an Admin. */
export async function mayKeepFaculty(db: DB | Tx, me: TrnUser): Promise<boolean> {
  if (canTraining(me, "training.settings")) return true;
  return !!(await loadDirectory(db)).heads.get(SKILL)?.includes(me.id);
}

const PREFIX = { PROGRAMME: "SKILL", CERTIFICATE: "SKILL/C", RECEIPT: "SKILL/R" } as const;

/** The organisation's short name as the enquiry numbers in Settings start with it: ACDRI/EN gives ACDRI. */
export async function orgShort(tx: DB | Tx): Promise<string> {
  const [s] = await tx.select({ p: settings.leadPrefix }).from(settings).where(eq(settings.id, 1));
  return (s?.p ?? "ACDRI/EN").split("/")[0] || "ACDRI";
}

/** The next number of a kind, for example ACDRI/SKILL/2026-27/0001. The row is locked, so two people never get the same one. */
export async function nextNumber(tx: Tx, kind: keyof typeof PREFIX, day: string): Promise<string> {
  const fy = financialYear(new Date(`${day}T00:00:00`));
  const [c] = await tx
    .insert(trnCounters)
    .values({ kind, fy, last: 1 })
    .onConflictDoUpdate({ target: [trnCounters.kind, trnCounters.fy], set: { last: sql`${trnCounters.last} + 1` } })
    .returning({ last: trnCounters.last });
  return `${await orgShort(tx)}/${PREFIX[kind]}/${fy}/${String(c.last).padStart(4, "0")}`;
}
