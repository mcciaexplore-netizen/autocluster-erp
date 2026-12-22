/**
 * Purchase spend and budgets. "Purchase spend" is what the Payment Desk has PAID on advices that Purchase has linked to an order or a goods
 * receipt: it is NOT total spending (salaries, Admin bills and anything not linked are not in it) and the card says so. "Ordered, not yet paid"
 * sits beside it. Budgets and the expenditure target come from Settings > Targets and budgets; passing a budget is a warning, never a block.
 * Only totals are read from the Payment Desk: no advice, vendor or payee. Shown to Accounts, the AGM, the MD and Admin (dashboard.view_spend).
 */
import "server-only";
import { asc } from "drizzle-orm";
import { db } from "@/db";
import { listFigures } from "@/db/dashboard-figures-writer";
import { orderedNotPaidByDept, purchaseSpendByDept } from "@/db/dashboard-queries";
import { departments } from "@/db/schema";
import { formatINRShort } from "@/lib/pricing";
import { istBounds } from "../ist";
import { figureFor, wholeFigureFor, type FigureRow } from "../figures";
import type { CompareRow, DashboardCard } from "../types";

const rupees = (paise: number) => paise / 100;
const sum = (m: Map<unknown, number>) => [...m.values()].reduce((n, v) => n + v, 0);

export const spendCard: DashboardCard = {
  key: "spend",
  module: "dashboard",
  title: "Purchase spend and budgets",
  description: "What the Payment Desk has paid on purchases, what is ordered and not yet paid, against the budgets and the expenditure target.",
  needs: ["dashboard.view_spend"],
  byDepartment: false,
  usesRange: true,
  async load({ range, fyStartMonth }) {
    const { from, to } = istBounds(range);
    const [depts, figs, spent, ordered] = await Promise.all([
      db.select({ code: departments.code, name: departments.name, isActive: departments.isActive }).from(departments).orderBy(asc(departments.sortOrder)),
      listFigures(db),
      purchaseSpendByDept(db, from, to),
      orderedNotPaidByDept(db, from, to),
    ]);
    const rows: FigureRow[] = figs.map((f) => ({ kind: f.kind as FigureRow["kind"], deptCode: f.deptCode, periodKind: f.periodKind as FigureRow["periodKind"], periodStart: f.periodStart, amountPaise: f.amountPaise }));
    const codes = depts.map((d) => d.code);
    const totalSpent = sum(spent);
    const totalOrdered = sum(ordered);
    const budget = wholeFigureFor(rows, "BUDGET", range, fyStartMonth, codes);
    const expTarget = wholeFigureFor(rows, "EXPENDITURE_TARGET", range, fyStartMonth, codes);
    const over = budget ? totalSpent - budget.paise : null;
    const committedOver = budget ? totalSpent + totalOrdered - budget.paise : null;

    const budgetRows: CompareRow[] = [{ label: "ACDRI as a whole", actual: rupees(totalSpent), target: budget ? rupees(budget.paise) : null, note: totalOrdered ? `${formatINRShort(totalOrdered)} more is ordered and not yet paid.` : undefined }];
    const targetRows: CompareRow[] = [{ label: "ACDRI as a whole", actual: rupees(totalSpent), target: expTarget ? rupees(expTarget.paise) : null }];
    for (const d of depts) {
      const s = spent.get(d.code) ?? 0;
      const o = ordered.get(d.code) ?? 0;
      // A department switched off in Settings > Organisation only appears when money moved in this period (a budget or target left from before is not enough).
      if (!d.isActive && !s && !o) continue;
      const b = figureFor(rows, "BUDGET", d.code, range, fyStartMonth);
      const t = figureFor(rows, "EXPENDITURE_TARGET", d.code, range, fyStartMonth);
      if (s || b) {
        const warn = b && s + o > b.paise && s <= b.paise ? "Spend and orders together pass the budget." : undefined;
        budgetRows.push({ label: d.name, actual: rupees(s), target: b ? rupees(b.paise) : null, note: [o ? `${formatINRShort(o)} ordered, not yet paid.` : "", warn ?? ""].filter(Boolean).join(" ") || undefined });
      }
      if (t) targetRows.push({ label: d.name, actual: rupees(s), target: rupees(t.paise) });
    }
    const unplaced = spent.get(null) ?? 0;
    if (unplaced) budgetRows.push({ label: "No department on the order or receipt", actual: rupees(unplaced), target: null });

    const notes = [
      "Purchase spend is only what the Payment Desk has paid on advices linked to a Purchase order or receipt. It is not total spending: salaries, Admin bills and anything not linked are not in it.",
      "An advice linked to several orders or receipts is counted once, in the department of the first link. Only totals are shown, never an advice.",
    ];
    if (!rows.some((r) => r.kind === "BUDGET")) notes.push("No budget is set yet. Budgets are typed in at Settings > Targets and budgets.");
    if (budget?.spread) notes.push("A year's budget is spread evenly over its 12 months unless a month has its own.");
    return {
      stats: [
        { label: "Purchase spend (paid)", value: formatINRShort(totalSpent), note: "Paid through the Payment Desk and linked to a Purchase order or receipt" },
        { label: "Ordered, not yet paid", value: formatINRShort(totalOrdered), note: "Approved orders in these dates, less what is paid on them" },
        {
          label: "Budget for these dates",
          value: budget ? formatINRShort(budget.paise) : "Not set",
          tone: over !== null && over > 0 ? ("late" as const) : committedOver !== null && committedOver > 0 ? ("warn" as const) : undefined,
          note: over !== null && over > 0 ? `Spend is over the budget by ${formatINRShort(over)}.` : committedOver !== null && committedOver > 0 ? `Spend and orders together pass it by ${formatINRShort(committedOver)}.` : undefined,
        },
        { label: "Expenditure target for these dates", value: expTarget ? formatINRShort(expTarget.paise) : "Not set" },
      ],
      compares: [
        { title: "Purchase spend against the budget", actualLabel: "Spent", targetLabel: "Budget", goodWhen: "under", rows: budgetRows },
        ...(targetRows.length > 1 || expTarget ? [{ title: "Purchase spend against the expenditure target", actualLabel: "Spent", targetLabel: "Target", goodWhen: "under" as const, rows: targetRows }] : []),
      ],
      notes,
    };
  },
};
