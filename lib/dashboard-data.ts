/**
 * What the Management dashboard page reads (Module 11): the person is checked first, then the date range, the financial-year setting and the
 * cards this person may see. Each card loads on its own (components/dashboard/card-loader.tsx), so a slow or failing card never holds up the rest.
 */
import "server-only";
import { db } from "@/db";
import { getDashSettings, monthName } from "@/db/dashboard-common";
import { listFigureHistory, listFigures } from "@/db/dashboard-figures-writer";
import { departments } from "@/db/schema";
import { asc, eq } from "drizzle-orm";
import { FIGURE_KINDS, FIGURE_LABEL, fyStartOfMonth, monthLabel, yearLabel, type FigureKind } from "@/lib/dashboard/figures";
import { need } from "@/lib/auth/guard";
import { ALL_CARDS } from "@/lib/dashboard/cards";
import { dashboardDepartments, visibleCards } from "@/lib/dashboard/scope";
import type { CardContext, DashboardCard } from "@/lib/dashboard/types";
import { rangeFor } from "@/lib/date-ranges";
import { listRange } from "@/lib/invoicing/list-range";
import { todayInIndia } from "@/lib/tickets";

export interface DashboardPage {
  ctx: CardContext;
  cards: DashboardCard[];
  /** The departments this person is limited to (null: all). */
  limitedTo: string[] | null;
  fyStartMonth: number;
  fyMonthName: string;
}

export async function getDashboardPage(sp: Record<string, string | string[] | undefined>): Promise<DashboardPage> {
  const me = await need("dashboard.view");
  const s = await getDashSettings(db);
  const today = todayInIndia();
  // No range in the address: this month. There is no "all dates" on the dashboard: every card is about a period.
  const range = listRange(sp, today, "", s.fyStartMonth) ?? rangeFor("month", today, s.fyStartMonth);
  const depts = dashboardDepartments(me);
  return {
    ctx: { me, range, today, depts, fyStartMonth: s.fyStartMonth },
    cards: visibleCards(me, ALL_CARDS),
    limitedTo: depts,
    fyStartMonth: s.fyStartMonth,
    fyMonthName: monthName(s.fyStartMonth),
  };
}

export async function getDashboardSettingsPage() {
  await need("dashboard.settings");
  const s = await getDashSettings(db);
  return { fyStartMonth: s.fyStartMonth };
}

// ---- Settings > Targets and budgets ------------------------------------------------------------------------------------------------------------

export interface TargetsPage {
  kinds: { key: FigureKind; label: string }[];
  departments: { code: string; name: string }[];
  years: { start: string; label: string }[];
  months: { start: string; label: string }[];
  figures: {
    id: string;
    kind: FigureKind;
    kindLabel: string;
    deptCode: string | null;
    deptName: string;
    periodKind: "MONTH" | "YEAR";
    periodStart: string;
    periodLabel: string;
    amountPaise: number;
    narration: string;
    setByName: string;
    updatedAt: string;
  }[];
  history: { id: number; at: string; byName: string; action: string; detail: string; reason: string | null }[];
  fyMonthName: string;
}

const plusMonths = (monthStart: string, n: number) => {
  const y = +monthStart.slice(0, 4);
  const m = +monthStart.slice(5, 7) - 1 + n;
  return `${y + Math.floor(m / 12)}-${String(((m % 12) + 12) % 12 + 1).padStart(2, "0")}-01`;
};

export async function getTargetsPage(): Promise<TargetsPage> {
  await need("dashboard.targets");
  const today = todayInIndia();
  const [s, depts, figures, history] = await Promise.all([
    getDashSettings(db),
    db.select({ code: departments.code, name: departments.name }).from(departments).where(eq(departments.isActive, true)).orderBy(asc(departments.sortOrder)),
    listFigures(db),
    listFigureHistory(db),
  ]);
  const names = new Map((await db.select({ code: departments.code, name: departments.name }).from(departments)).map((d) => [d.code, d.name]));
  const thisMonth = `${today.slice(0, 7)}-01`;
  const thisYear = fyStartOfMonth(thisMonth, s.fyStartMonth);
  return {
    kinds: FIGURE_KINDS.map((k) => ({ key: k, label: FIGURE_LABEL[k] })),
    departments: depts,
    years: [-1, 0, 1, 2].map((i) => {
      const start = plusMonths(thisYear, i * 12);
      return { start, label: yearLabel(start) };
    }),
    months: Array.from({ length: 24 }, (_, i) => {
      const start = plusMonths(thisMonth, i - 6);
      return { start, label: monthLabel(start) };
    }),
    figures: figures.map((f) => ({
      id: f.id,
      kind: f.kind as FigureKind,
      kindLabel: FIGURE_LABEL[f.kind as FigureKind] ?? f.kind,
      deptCode: f.deptCode,
      deptName: f.deptCode ? names.get(f.deptCode) ?? f.deptCode : "ACDRI as a whole",
      periodKind: f.periodKind as "MONTH" | "YEAR",
      periodStart: f.periodStart,
      periodLabel: f.periodKind === "YEAR" ? `Financial year ${yearLabel(f.periodStart)}` : monthLabel(f.periodStart),
      amountPaise: f.amountPaise,
      narration: f.narration,
      setByName: f.setByName,
      updatedAt: f.updatedAt.toISOString(),
    })),
    history: history.map((h) => ({ id: h.id, at: h.at.toISOString(), byName: h.byName, action: h.action, detail: h.detail, reason: h.reason })),
    fyMonthName: monthName(s.fyStartMonth),
  };
}

