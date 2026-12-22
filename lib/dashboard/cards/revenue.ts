/**
 * Target against revenue: revenue is what was invoiced before GST (tax invoices and debit notes, less credit notes, by invoice date), against the
 * revenue target in Settings > Targets and budgets. A target exists only for whole months (a month, quarter, half-year, year); until ACDRI gives
 * its targets the card shows revenue and says "not set". ACDRI as a whole is shown only to people who see every department's invoices.
 */
import "server-only";
import { asc } from "drizzle-orm";
import { db } from "@/db";
import { revenueByDept } from "@/db/dashboard-queries";
import { listFigures } from "@/db/dashboard-figures-writer";
import { departments } from "@/db/schema";
import { viewDepts } from "@/lib/invoicing/scope";
import type { FigureRow } from "../figures";
import { figureFor, wholeFigureFor, wholeMonths } from "../figures";
import type { CompareRow, DashboardCard } from "../types";

const rupees = (paise: number) => paise / 100;

export const revenueCard: DashboardCard = {
  key: "revenue",
  module: "dashboard",
  title: "Target against revenue",
  description: "Revenue (invoiced, before GST) against the revenue target, for ACDRI and for each department.",
  needs: ["invoicing.view"],
  byDepartment: true,
  usesRange: true,
  async load({ me, range, fyStartMonth }) {
    const scope = viewDepts(me); // Invoicing's own rule: null = every department
    const [depts, figs, revenue] = await Promise.all([
      db.select({ code: departments.code, name: departments.name, isActive: departments.isActive }).from(departments).orderBy(asc(departments.sortOrder)),
      listFigures(db),
      revenueByDept(db, range.from, range.to),
    ]);
    const rows: FigureRow[] = figs.map((f) => ({ kind: f.kind as FigureRow["kind"], deptCode: f.deptCode, periodKind: f.periodKind as FigureRow["periodKind"], periodStart: f.periodStart, amountPaise: f.amountPaise }));
    const mine = depts.filter((d) => !scope || scope.includes(d.code));
    const compare: CompareRow[] = [];
    const notes: string[] = ["Revenue is what was invoiced before GST: tax invoices and debit notes, less credit notes, by invoice date."];
    const months = wholeMonths(range);

    let whole: ReturnType<typeof wholeFigureFor> = null;
    if (!scope) {
      const total = [...revenue.values()].reduce((n, v) => n + v, 0);
      whole = wholeFigureFor(rows, "REVENUE_TARGET", range, fyStartMonth, depts.map((d) => d.code));
      compare.push({ label: "ACDRI as a whole", actual: rupees(total), target: whole ? rupees(whole.paise) : null, note: whole?.fromDepartments ? "The target is the departments' targets added up." : undefined });
    }
    let partial = false;
    let spread = false;
    for (const d of mine) {
      const actual = revenue.get(d.code) ?? 0;
      const t = figureFor(rows, "REVENUE_TARGET", d.code, range, fyStartMonth);
      // A department switched off in Settings > Organisation only appears when it was invoiced in this period (a target left from before is not enough).
      if (!d.isActive && !actual) continue;
      if (!actual && !t) continue;
      if (t && t.missingMonths) partial = true;
      if (t?.spread) spread = true;
      compare.push({ label: d.name, actual: rupees(actual), target: t ? rupees(t.paise) : null });
    }
    if (whole?.missingMonths) partial = true;
    if (whole?.spread) spread = true;

    const anySet = rows.some((r) => r.kind === "REVENUE_TARGET");
    if (!anySet) notes.push("No revenue target is set yet. Targets are typed in at Settings > Targets and budgets.");
    else if (!months) notes.push("Choose a month, quarter, half-year or year to compare with the target. A day, a week or other dates have no target.");
    if (partial) notes.push("The target is set for only some of these months.");
    if (spread) notes.push("A year's target is spread evenly over its 12 months unless a month has its own.");
    return {
      compares: [{ title: "Revenue against target", actualLabel: "Revenue", targetLabel: "Target", goodWhen: "over", rows: compare }],
      empty: compare.length === 0 ? "No invoices yet." : undefined,
      notes,
    };
  },
};
