/**
 * What the Management dashboard page reads (Module 11): the person is checked first, then the date range, the financial-year setting and the
 * cards this person may see. Each card loads on its own (components/dashboard/card-loader.tsx), so a slow or failing card never holds up the rest.
 */
import "server-only";
import { db } from "@/db";
import { getDashSettings, monthName } from "@/db/dashboard-common";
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
