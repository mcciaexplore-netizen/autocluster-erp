/**
 * Demo data for the Management dashboard (Module 11, part 2): made-up targets, budgets and an expenditure target (round numbers, every one
 * labelled "Demo figure" in its reason: they are NOT ACDRI's figures, which ACDRI has not given yet), and one payment advice linked to the demo
 * Purchase order so that "Purchase spend" has something to show. Run from loadModuleDemos (scripts/demo-modules.ts), after the Purchase demo.
 *
 * Safe to run again (scripts/demo-kit.ts): each figure is found by its kind, department and period, the link by its advice; whatever is there is
 * left exactly as it is. Nothing is deleted or updated, and Settings > Dashboard is not touched.
 */
import { and, asc, eq, isNotNull, sql } from "drizzle-orm";
import type { DB } from "../db/client";
import { saveFigure } from "../db/dashboard-figures-writer";
import * as s from "../db/schema";
import * as pa from "../db/schema-payadv";
import { purGrns, purOrders, purPaymentLinks } from "../db/schema-purchase";
import { dashFigures } from "../db/schema-dashboard";
import { fyStartOfMonth } from "../lib/dashboard/figures";
import { todayInIndia } from "../lib/tickets";
import { DemoRun, runFor } from "./demo-kit";

const FIGURES = [
  { kind: "REVENUE_TARGET", dept: null, amount: "6,00,00,000" },
  { kind: "REVENUE_TARGET", dept: "ENV", amount: "1,20,00,000" },
  { kind: "REVENUE_TARGET", dept: "RPL", amount: "1,80,00,000" },
  { kind: "BUDGET", dept: "ENV", amount: "12,00,000" },
  { kind: "BUDGET", dept: "RPL", amount: "18,00,000" },
  { kind: "EXPENDITURE_TARGET", dept: null, amount: "60,00,000" },
] as const;

export async function loadDashboardDemo(db: DB, log: (m: string) => void, run?: DemoRun) {
  const kit = runFor(db, log, run);
  const from = { ...kit.counts };
  const tables = await db.execute<{ t: string | null }>(sql`select to_regclass('public.dash_figures')::text as t`);
  if (!tables.rows[0]?.t) return void kit.skip("dashboard:all", "Dashboard demo", "the dashboard tables are not in this database yet (db/manual/2026-12-dashboard-targets.sql)");
  const [accounts] = await db.select({ id: s.appUsers.id }).from(s.appUsers).where(eq(s.appUsers.fullName, "Vikram Shah")); // Finance: sets the figures
  if (!accounts) return void kit.skip("dashboard:all", "Dashboard demo", "the demo users are missing");
  const depts = new Set((await db.select({ c: s.departments.code }).from(s.departments)).map((d) => d.c));
  if (!["ENV", "RPL"].every((c) => depts.has(c))) return void kit.skip("dashboard:all", "Dashboard demo", "the demo departments are missing");

  // The financial year of today, by the month Settings > Dashboard says it starts in (April when nothing is set yet). Read only: a dry run writes nothing.
  const [cfg] = await db.execute<{ m: number }>(sql`select fy_start_month as m from dash_settings where id = 1`).then((r) => r.rows);
  const yearStart = fyStartOfMonth(`${todayInIndia().slice(0, 7)}-01`, cfg?.m ?? 4);

  for (const f of FIGURES) {
    await kit.piece(
      `dashboard:figure:${f.kind}:${f.dept ?? "ACDRI"}`,
      `${f.kind.toLowerCase().replace("_", " ")} ${f.dept ?? "for ACDRI as a whole"}, financial year from ${yearStart}`,
      async () =>
        (await db.select({ id: dashFigures.id }).from(dashFigures).where(and(eq(dashFigures.kind, f.kind), f.dept ? eq(dashFigures.deptCode, f.dept) : sql`${dashFigures.deptCode} is null`, eq(dashFigures.periodKind, "YEAR"), eq(dashFigures.periodStart, yearStart)))).length > 0,
      async () => void (await saveFigure(db, { kind: f.kind, deptCode: f.dept, periodKind: "YEAR", periodStart: yearStart, amount: f.amount, reason: "Demo figure, made up for the demo" }, accounts.id)),
    );
  }

  // One paid payment advice linked to the converted demo order, so "Purchase spend" has something to show.
  const paidAdvice = async () =>
    (
      await db
        .select({ id: pa.paRequests.id })
        .from(pa.paRequests)
        .where(and(isNotNull(pa.paRequests.paymentDoneAt), sql`${pa.paRequests.requestType} <> 'REIMBURSEMENT'`))
        .orderBy(asc(pa.paRequests.serialNo))
        .limit(1)
    )[0]?.id ?? null;
  const demoOrder = async () => (await db.select({ id: purOrders.id }).from(purOrders).where(eq(purOrders.status, "APPROVED")).orderBy(asc(purOrders.poNo)).limit(1))[0]?.id ?? null;
  await kit.piece(
    "dashboard:payment-link",
    "a paid demo payment advice linked to the demo purchase order",
    async () => {
      const a = await paidAdvice();
      return !a || (await db.select({ id: purPaymentLinks.id }).from(purPaymentLinks).where(eq(purPaymentLinks.paymentRequestId, a))).length > 0;
    },
    async () => {
      const a = await paidAdvice();
      const o = await demoOrder();
      if (!a || !o) return;
      // Linked to the order's goods receipt when it has one, as Purchase links receipts of an order that arrived in parts; otherwise to the order.
      const [g] = await db.select({ id: purGrns.id }).from(purGrns).where(eq(purGrns.orderId, o)).orderBy(asc(purGrns.grnNo)).limit(1);
      await db.insert(purPaymentLinks).values(g ? { paymentRequestId: a, grnId: g.id, linkedByName: "Demo" } : { paymentRequestId: a, orderId: o, linkedByName: "Demo" });
    },
    ["purchase:order:converted"],
  );
  log(kit.summary("Dashboard demo", from));
}
