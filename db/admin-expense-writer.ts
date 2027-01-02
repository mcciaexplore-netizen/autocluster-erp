/**
 * Admin's space-wise expenses (Module 10, part 1, stage A4): the list of expense heads, adding an expense, changing one with a reason, and the report of a
 * month or a year. A record and a report only: nothing here goes on a bill. Nothing is ever deleted: a head no longer used is made inactive, a wrong
 * expense is changed with a reason and its old values stay in History. Kept free of Next.js imports.
 */
import { and, asc, desc, eq, gte, inArray, lt, sql } from "drizzle-orm";
import { describeExpenseChange, expenseTotals, MAX_EXPENSE_PAISE, type ExpenseFacts, type ExpenseLine, type ExpensePeriod } from "../lib/admin/expenses";
import { DEFAULT_FY_START_MONTH, fyMonths, fyRange } from "../lib/admin/financial-year";
import { rupees } from "../lib/admin/format";
import { ADM_LIMIT, cleanLine, cleanText, dayTooOld, DATE_YEARS_BACK, HISTORY_QUOTE_MAX, isIsoDay } from "../lib/admin/rules";
import { parseRupees } from "../lib/money-input";
import { todayInIndia } from "../lib/tickets";
import { admLog, checkAdmFiles, needReason, told, uuidLike } from "./admin-common";
import type { DB, Tx } from "./client";
import { UserFacingError } from "./quote-writer";
import { admExpenseHeads, admExpenses, admHistory, admSpaces } from "./schema-admin";

const lineOf = (v: unknown, max: number, what: string) => told(() => cleanLine(v, max, what));
const textOf = (v: unknown, max: number, what: string) => told(() => cleanText(v, max, what));

/** The longest a head's name may be. */
export const HEAD_NAME_MAX = 60;

// ---- The list of heads ---------------------------------------------------------------------------------------------------------

export interface ExpenseHeadInput {
  id?: string;
  name: string;
  isActive: boolean;
}

/** Adds a head or changes one (its name, or active / inactive). A head is never deleted. The name must be new, ignoring capitals. */
export async function saveExpenseHead(db: DB, userId: string, input: ExpenseHeadInput): Promise<{ id: string }> {
  const name = lineOf(input.name, HEAD_NAME_MAX, "the name of the head");
  if (!name) throw new UserFacingError("Please give the head a name, for example Cleaning material or Repairs.");
  return db.transaction(async (tx) => {
    const [same] = await tx.select({ id: admExpenseHeads.id }).from(admExpenseHeads).where(sql`lower(${admExpenseHeads.name}) = lower(${name})`);
    if (same && same.id !== input.id) throw new UserFacingError("There is already a head with this name. Please choose another name.");
    if (!input.id) {
      const [made] = await tx.insert(admExpenseHeads).values({ name, isActive: true, createdBy: userId }).returning({ id: admExpenseHeads.id });
      await admLog(tx, { kind: "expense_head", id: made.id }, "added", `Added the expense head "${name}".`, userId);
      return made;
    }
    if (!uuidLike(input.id)) throw new UserFacingError("That head could not be found.");
    const [cur] = await tx.select().from(admExpenseHeads).where(eq(admExpenseHeads.id, input.id)).for("update");
    if (!cur) throw new UserFacingError("That head could not be found.");
    const parts: string[] = [];
    if (cur.name !== name) parts.push(`name "${cur.name}" to "${name}"`);
    if (cur.isActive !== !!input.isActive) parts.push(input.isActive ? "made active again" : "made inactive (no new expense can use it; the old ones keep it)");
    if (!parts.length) return { id: cur.id };
    await tx.update(admExpenseHeads).set({ name, isActive: !!input.isActive, updatedAt: new Date() }).where(eq(admExpenseHeads.id, cur.id));
    await admLog(tx, { kind: "expense_head", id: cur.id }, "changed", `Changed the expense head: ${parts.join("; ")}.`, userId);
    return { id: cur.id };
  });
}

// ---- Adding and changing an expense --------------------------------------------------------------------------------------------

export interface ExpenseInput {
  /** null = the whole building. */
  spaceId: string | null;
  headId: string;
  spentOn: string;
  /** As typed ("1,250.50"). */
  amount: string;
  narration: string;
  fileId: string | null;
}

interface Checked {
  spaceId: string | null;
  headId: string;
  spentOn: string;
  amountPaise: number;
  narration: string;
  fileId: string | null;
}

async function check(tx: DB | Tx, input: ExpenseInput, today: string, mustBeActiveHead: string | null): Promise<Checked & { spaceName: string; headName: string }> {
  if (!uuidLike(input.headId)) throw new UserFacingError("Please choose the head of the expense.");
  if (input.spaceId !== null && !uuidLike(input.spaceId)) throw new UserFacingError("Please choose the space, or the whole building.");
  if (!isIsoDay(input.spentOn)) throw new UserFacingError("Please choose the date of the expense.");
  if (input.spentOn > today) throw new UserFacingError("The date of an expense cannot be in the future. Please choose today or an earlier day.");
  if (dayTooOld(input.spentOn, today)) throw new UserFacingError(`The date of an expense is more than ${DATE_YEARS_BACK} years ago. Please check the year.`);
  const paise = parseRupees(String(input.amount ?? ""));
  if (paise == null || paise <= 0) throw new UserFacingError("Please enter the amount as a number above zero, for example 1250 or 1250.50.");
  if (paise > MAX_EXPENSE_PAISE) throw new UserFacingError("The amount looks too large. Please check it (the most that can be saved is 10,00,00,000 rupees for one expense).");
  const narration = textOf(input.narration, ADM_LIMIT.text, "the narration");
  const fileId = input.fileId || null;
  await checkAdmFiles(tx, [fileId], "That bill could not be found. Please upload it again.");
  const [head] = await tx.select().from(admExpenseHeads).where(eq(admExpenseHeads.id, input.headId));
  if (!head) throw new UserFacingError("That head could not be found. Please choose it again.");
  if (!head.isActive && head.id !== mustBeActiveHead) throw new UserFacingError("This head is no longer in use. Please choose another head.");
  let spaceName = "Whole building";
  if (input.spaceId) {
    const [space] = await tx.select().from(admSpaces).where(eq(admSpaces.id, input.spaceId));
    if (!space) throw new UserFacingError("That space could not be found. Please choose it again.");
    spaceName = space.name;
  }
  return { spaceId: input.spaceId, headId: head.id, spentOn: input.spentOn, amountPaise: paise, narration, fileId, spaceName, headName: head.name };
}

export async function addExpense(db: DB, userId: string, input: ExpenseInput, today: string = todayInIndia()): Promise<{ id: string }> {
  return db.transaction(async (tx) => {
    const v = await check(tx, input, today, null);
    const [made] = await tx
      .insert(admExpenses)
      .values({ spaceId: v.spaceId, headId: v.headId, spentOn: v.spentOn, amountPaise: v.amountPaise, narration: v.narration, fileId: v.fileId, createdBy: userId })
      .returning({ id: admExpenses.id });
    await admLog(tx, { kind: "expense", id: made.id }, "added", `Expense of ${rupees(v.amountPaise)} for ${v.spaceName} under ${v.headName}, dated ${v.spentOn}.`, userId);
    return made;
  });
}

const facts = (e: { spaceName: string; headName: string; spentOn: string; amountPaise: number; narration: string; fileId: string | null }): ExpenseFacts => ({
  spaceName: e.spaceName,
  headName: e.headName,
  spentOn: e.spentOn,
  amountPaise: e.amountPaise,
  narration: e.narration,
  fileId: e.fileId,
});

/** Changes an expense. A reason is needed; what changed, the old values and who did it stay in History. Nothing changed = nothing saved. */
export async function changeExpense(db: DB, userId: string, id: string, input: ExpenseInput, reason: string, today: string = todayInIndia()): Promise<{ changed: boolean }> {
  if (!uuidLike(id)) throw new UserFacingError("That expense could not be found.");
  const why = needReason(reason);
  return db.transaction(async (tx) => {
    const [cur] = await tx.select().from(admExpenses).where(eq(admExpenses.id, id)).for("update");
    if (!cur) throw new UserFacingError("That expense could not be found.");
    const v = await check(tx, input, today, cur.headId);
    const [curHead] = await tx.select({ name: admExpenseHeads.name }).from(admExpenseHeads).where(eq(admExpenseHeads.id, cur.headId));
    const curSpace = cur.spaceId ? (await tx.select({ name: admSpaces.name }).from(admSpaces).where(eq(admSpaces.id, cur.spaceId)))[0]?.name ?? "A space" : "Whole building";
    const parts = describeExpenseChange(
      facts({ spaceName: curSpace, headName: curHead?.name ?? "A head", spentOn: cur.spentOn, amountPaise: cur.amountPaise, narration: cur.narration, fileId: cur.fileId }),
      facts(v),
    );
    if (!parts.length) return { changed: false };
    await tx
      .update(admExpenses)
      .set({ spaceId: v.spaceId, headId: v.headId, spentOn: v.spentOn, amountPaise: v.amountPaise, narration: v.narration, fileId: v.fileId, updatedAt: new Date() })
      .where(eq(admExpenses.id, id));
    // The old bill stays with this entry when it was replaced or removed, and opens with the same right as the expense's own bill.
    const oldBill = cur.fileId && cur.fileId !== v.fileId ? cur.fileId : null;
    await admLog(tx, { kind: "expense", id }, "changed", `Changed the expense: ${parts.join("; ")}.`, userId, why, { fileId: oldBill, detailMax: HISTORY_QUOTE_MAX });
    return { changed: true };
  });
}

// ---- Reading -------------------------------------------------------------------------------------------------------------------

export interface ExpenseRow {
  id: string;
  spaceId: string | null;
  spaceName: string;
  headId: string;
  headName: string;
  spentOn: string;
  amountPaise: number;
  narration: string;
  fileId: string | null;
  createdByName: string;
  history: { id: number; detail: string; reason: string | null; by: string; at: string; fileId: string | null }[];
}

/** The expenses dated in the period, newest first, each with what was done to it. */
export async function expenseRowsIn(db: DB | Tx, period: Pick<ExpensePeriod, "start" | "end">): Promise<ExpenseRow[]> {
  const rows = await db
    .select({
      id: admExpenses.id,
      spaceId: admExpenses.spaceId,
      spaceName: admSpaces.name,
      headId: admExpenses.headId,
      headName: admExpenseHeads.name,
      spentOn: admExpenses.spentOn,
      amountPaise: admExpenses.amountPaise,
      narration: admExpenses.narration,
      fileId: admExpenses.fileId,
    })
    .from(admExpenses)
    .innerJoin(admExpenseHeads, eq(admExpenseHeads.id, admExpenses.headId))
    .leftJoin(admSpaces, eq(admSpaces.id, admExpenses.spaceId))
    .where(and(gte(admExpenses.spentOn, period.start), lt(admExpenses.spentOn, period.end)))
    .orderBy(desc(admExpenses.spentOn), desc(admExpenses.createdAt));
  const ids = rows.map((r) => r.id);
  const history = ids.length ? await db.select().from(admHistory).where(and(eq(admHistory.entityKind, "expense"), inArray(admHistory.entityId, ids))).orderBy(asc(admHistory.id)) : [];
  return rows.map((r) => {
    const mine = history.filter((h) => h.entityId === r.id);
    return {
      ...r,
      spaceName: r.spaceId ? (r.spaceName ?? "A space") : "Whole building",
      createdByName: mine.find((h) => h.action === "added")?.byName ?? "",
      history: mine.map((h) => ({ id: h.id, detail: h.detail, reason: h.reason, by: h.byName, at: h.at.toISOString(), fileId: h.fileId })),
    };
  });
}

/** The lines of a period for the totals (no history, no narration). */
export async function expenseLinesIn(db: DB | Tx, period: Pick<ExpensePeriod, "start" | "end">): Promise<ExpenseLine[]> {
  const rows = await db
    .select({ spaceId: admExpenses.spaceId, spaceName: admSpaces.name, headId: admExpenses.headId, headName: admExpenseHeads.name, amountPaise: admExpenses.amountPaise })
    .from(admExpenses)
    .innerJoin(admExpenseHeads, eq(admExpenseHeads.id, admExpenses.headId))
    .leftJoin(admSpaces, eq(admSpaces.id, admExpenses.spaceId))
    .where(and(gte(admExpenses.spentOn, period.start), lt(admExpenses.spentOn, period.end)));
  return rows.map((r) => ({ spaceId: r.spaceId, spaceName: r.spaceName ?? "A space", headId: r.headId, headName: r.headName, amountPaise: r.amountPaise }));
}

/**
 * What each month of a FINANCIAL year came to, for the year view: `startYear` is the calendar year it starts in (2026 for "Financial year 2026-27"), and every
 * one of its twelve months is listed in order, including those with nothing. An expense of 31 March 2027 is in the year that began in 2026, one of 1 April 2027
 * in the next.
 */
export async function monthTotalsOfYear(db: DB | Tx, startYear: number, fyStartMonth: number = DEFAULT_FY_START_MONTH): Promise<{ month: string; totalPaise: number }[]> {
  const { start, end } = fyRange(startYear, fyStartMonth);
  const rows = await db
    .select({ month: sql<string>`to_char(${admExpenses.spentOn}, 'YYYY-MM-01')`, total: sql<string>`sum(${admExpenses.amountPaise})` })
    .from(admExpenses)
    .where(and(gte(admExpenses.spentOn, start), lt(admExpenses.spentOn, end)))
    .groupBy(sql`1`);
  const by = new Map(rows.map((r) => [r.month, Number(r.total)]));
  return fyMonths(startYear, fyStartMonth).map((month) => ({ month, totalPaise: by.get(month) ?? 0 }));
}

/** The date of the oldest expense, or null when there is none (the list of financial years starts in the year that holds it). */
export async function firstExpenseDay(db: DB | Tx): Promise<string | null> {
  const [r] = await db.select({ d: sql<string | null>`min(${admExpenses.spentOn})` }).from(admExpenses);
  return r?.d ?? null;
}

export { expenseTotals };
