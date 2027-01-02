/** What the expense screens read (stage A4): a month's or a year's expenses with their totals, and the list of heads for Settings. Reads only. A server file. */
import "server-only";
import { eq, inArray, sql } from "drizzle-orm";
import { forbidden } from "next/navigation";
import { db } from "@/db";
import { getFyStartMonth } from "@/db/admin-common";
import { expenseLinesIn, expenseRowsIn, firstExpenseDay, monthTotalsOfYear } from "@/db/admin-expense-writer";
import { admExpenseHeads, admExpenses, admSpaces } from "@/db/schema-admin";
import { files } from "@/db/schema";
import { needAdminOn } from "@/lib/admin-module-data";
import { canAdmin } from "@/lib/admin/access";
import type { ExpenseHeadsView, ExpensesPageData } from "@/lib/admin/expense-views";
import { expensePeriod, expenseTotals, periodChoices } from "@/lib/admin/expenses";
import { monthLabel } from "@/lib/admin/rent-bill";
import { blobEnv } from "@/lib/blob";
import { need } from "@/lib/auth/guard";
import { moduleOn } from "@/lib/module-switches";
import { todayInIndia } from "@/lib/tickets";

/** /admin/expenses: one month's expenses (or a financial year's totals) with the totals per space and per head. */
export async function getExpensesPage(params: { month?: string; year?: string } = {}): Promise<ExpensesPageData> {
  const me = await needAdminOn("admin.view");
  const today = todayInIndia();
  const fyStartMonth = await getFyStartMonth(db);
  const period = expensePeriod(params, today, fyStartMonth);
  const [lines, spaces, heads, first] = await Promise.all([
    expenseLinesIn(db, period),
    db.select({ id: admSpaces.id, name: admSpaces.name }).from(admSpaces).orderBy(admSpaces.name),
    db.select({ id: admExpenseHeads.id, name: admExpenseHeads.name, isActive: admExpenseHeads.isActive }).from(admExpenseHeads).orderBy(admExpenseHeads.name),
    firstExpenseDay(db),
  ]);
  const rows = period.kind === "month" ? await expenseRowsIn(db, period) : [];
  const fileIds = rows.flatMap((r) => [r.fileId, ...r.history.map((h) => h.fileId)]).filter((x): x is string => !!x);
  const names = new Map((fileIds.length ? await db.select({ id: files.id, name: files.fileName }).from(files).where(inArray(files.id, fileIds)) : []).map((f) => [f.id, f.name]));
  const choices = periodChoices(today, first, fyStartMonth);
  const monthTotals = period.kind === "year" ? (await monthTotalsOfYear(db, Number(period.value), fyStartMonth)).map((m) => ({ ...m, label: monthLabel(m.month) })) : [];
  return {
    can: { manage: canAdmin(me, "admin.manage") },
    today,
    period,
    months: choices.months,
    years: choices.years,
    spaces,
    heads,
    rows: rows.map((r) => ({
      id: r.id,
      spaceId: r.spaceId,
      spaceName: r.spaceName,
      headId: r.headId,
      headName: r.headName,
      spentOn: r.spentOn,
      amountPaise: r.amountPaise,
      narration: r.narration,
      file: r.fileId ? { id: r.fileId, name: names.get(r.fileId) ?? "File" } : null,
      by: r.createdByName,
      history: r.history.map(({ fileId, ...h }) => ({ ...h, file: fileId ? { id: fileId, name: names.get(fileId) ?? "File" } : null })),
    })),
    totals: expenseTotals(lines),
    monthTotals,
    uploadEnv: blobEnv(),
  };
}

/** The list of heads for Settings > Admin (Admin only), with how many expenses use each. */
export async function getExpenseHeadsView(): Promise<ExpenseHeadsView> {
  await need("admin.settings");
  if (!(await moduleOn("admin"))) forbidden();
  const heads = await db
    .select({ id: admExpenseHeads.id, name: admExpenseHeads.name, isActive: admExpenseHeads.isActive, uses: sql<number>`count(${admExpenses.id})::int` })
    .from(admExpenseHeads)
    .leftJoin(admExpenses, eq(admExpenses.headId, admExpenseHeads.id))
    .groupBy(admExpenseHeads.id)
    .orderBy(admExpenseHeads.name);
  return { heads };
}
