/**
 * Settings > Targets and budgets (Module 11): revenue targets, expenditure targets and budgets, for a month or a financial year, for ACDRI as a
 * whole or one department. Every change needs a reason and is kept for good in dash_history (with who and when), in words. No Next.js imports.
 */
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { reportActivity } from "../lib/auth/actor";
import { FIGURE_KINDS, FIGURE_LABEL, MAX_FIGURE_PAISE, monthLabel, rupeesToPaiseStrict, yearLabel, type FigureKind } from "../lib/dashboard/figures";
import { cleanReason, withReason } from "../lib/reason";
import { formatINRShort } from "../lib/pricing";
import type { DB, Tx } from "./client";
import { DASH_AREA, getDashSettings } from "./dashboard-common";
import { UserFacingError } from "./quote-writer";
import { appUsers, departments } from "./schema";
import { dashFigures, dashHistory, type DashFigure } from "./schema-dashboard";

export interface FigureInput {
  kind: string;
  /** "" or null: ACDRI as a whole. */
  deptCode: string | null;
  periodKind: string;
  /** The first day of the month, or of the financial year. */
  periodStart: string;
  /** Rupees, as typed. */
  amount: string | number;
  reason: string;
}

const isIso = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;

const nameOf = async (db: DB | Tx, id: string) => (await db.select({ n: appUsers.fullName }).from(appUsers).where(eq(appUsers.id, id)))[0]?.n ?? "Someone";

/** What a figure is, in words: "Revenue target, ACDRI as a whole, 2026-27". */
export function figureWords(f: { kind: string; deptCode: string | null; periodKind: string; periodStart: string }, deptName?: string | null): string {
  const who = f.deptCode ? deptName || f.deptCode : "ACDRI as a whole";
  const when = f.periodKind === "YEAR" ? yearLabel(f.periodStart) : monthLabel(f.periodStart);
  return `${FIGURE_LABEL[f.kind as FigureKind] ?? f.kind}, ${who}, ${when}`;
}

export async function saveFigure(db: DB, input: FigureInput, userId: string): Promise<{ id: string; message: string }> {
  const kind = input.kind as FigureKind;
  if (!FIGURE_KINDS.includes(kind)) throw new UserFacingError("Please choose whether this is a revenue target, an expenditure target or a budget.");
  if (input.periodKind !== "MONTH" && input.periodKind !== "YEAR") throw new UserFacingError("Please choose a month or a financial year.");
  if (!isIso(input.periodStart)) throw new UserFacingError("Please choose the month or the financial year.");
  const r = cleanReason(input.reason);
  if (!r.ok) throw new UserFacingError(r.message);
  const paise = rupeesToPaiseStrict(input.amount);
  if (paise === null) throw new UserFacingError(`Please type the amount in rupees, with at most two decimals, up to ${formatINRShort(MAX_FIGURE_PAISE)}.`);
  if (paise === 0) throw new UserFacingError("Please type an amount above nothing. To take a figure away, use Remove.");
  const dept = input.deptCode ? input.deptCode : null;

  return db.transaction(async (tx) => {
    const s = await getDashSettings(tx);
    if (input.periodKind === "MONTH" && input.periodStart.slice(8, 10) !== "01") throw new UserFacingError("A month starts on its first day.");
    if (input.periodKind === "YEAR" && (input.periodStart.slice(8, 10) !== "01" || Number(input.periodStart.slice(5, 7)) !== s.fyStartMonth)) {
      throw new UserFacingError("A financial year starts on the first day of the month set in Settings > Dashboard.");
    }
    let deptName: string | null = null;
    if (dept) {
      const [d] = await tx.select({ name: departments.name, active: departments.isActive }).from(departments).where(eq(departments.code, dept));
      if (!d) throw new UserFacingError("That department could not be found.");
      deptName = d.name;
    }
    const where = and(eq(dashFigures.kind, kind), dept ? eq(dashFigures.deptCode, dept) : sql`${dashFigures.deptCode} is null`, eq(dashFigures.periodKind, input.periodKind), eq(dashFigures.periodStart, input.periodStart));
    const [existing] = await tx.select().from(dashFigures).where(where).for("update");
    const by = await nameOf(tx, userId);
    const words = figureWords({ kind, deptCode: dept, periodKind: input.periodKind, periodStart: input.periodStart }, deptName);
    let id: string;
    let detail: string;
    let action: "set" | "changed";
    if (existing) {
      if (existing.amountPaise === paise && existing.narration === r.reason) return { id: existing.id, message: "That figure is already set." };
      await tx.update(dashFigures).set({ amountPaise: paise, narration: r.reason, setBy: userId, setByName: by, updatedAt: new Date() }).where(eq(dashFigures.id, existing.id));
      id = existing.id;
      action = "changed";
      detail = `${words}: from ${formatINRShort(existing.amountPaise)} to ${formatINRShort(paise)}.`;
    } else {
      const [made] = await tx
        .insert(dashFigures)
        .values({ kind, deptCode: dept, periodKind: input.periodKind, periodStart: input.periodStart, amountPaise: paise, narration: r.reason, setBy: userId, setByName: by })
        .returning({ id: dashFigures.id });
      id = made.id;
      action = "set";
      detail = `${words}: set to ${formatINRShort(paise)}.`;
    }
    await tx.insert(dashHistory).values({ figureId: id, action, detail, reason: r.reason, byUserId: userId, byName: by });
    await reportActivity(tx, { area: DASH_AREA, action, summary: withReason(detail, r.reason), entityType: "dash_figures", entityId: id });
    return { id, message: action === "set" ? `${words} is set.` : `${words} is changed.` };
  });
}

export async function removeFigure(db: DB, id: string, reason: string, userId: string): Promise<string> {
  const r = cleanReason(reason);
  if (!r.ok) throw new UserFacingError(r.message);
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new UserFacingError("That figure could not be found. It may already have been removed.");
  return db.transaction(async (tx) => {
    const [f] = await tx.select().from(dashFigures).where(eq(dashFigures.id, id)).for("update");
    if (!f) throw new UserFacingError("That figure could not be found. It may already have been removed.");
    const [d] = f.deptCode ? await tx.select({ name: departments.name }).from(departments).where(eq(departments.code, f.deptCode)) : [];
    const words = figureWords(f, d?.name);
    const detail = `${words}: removed (it was ${formatINRShort(f.amountPaise)}).`;
    await tx.delete(dashFigures).where(eq(dashFigures.id, id));
    const by = await nameOf(tx, userId);
    await tx.insert(dashHistory).values({ figureId: id, action: "removed", detail, reason: r.reason, byUserId: userId, byName: by });
    await reportActivity(tx, { area: DASH_AREA, action: "removed", summary: withReason(detail, r.reason), entityType: "dash_figures", entityId: id });
    return `${words} is removed.`;
  });
}

export async function listFigures(db: DB | Tx): Promise<DashFigure[]> {
  return db.select().from(dashFigures).orderBy(desc(dashFigures.periodStart), asc(dashFigures.kind), asc(sql`coalesce(${dashFigures.deptCode}, '')`));
}

export async function listFigureHistory(db: DB | Tx, limit = 60) {
  return db.select().from(dashHistory).orderBy(desc(dashHistory.id)).limit(limit);
}
