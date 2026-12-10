/**
 * Finance pages: what the dashboard and one request's Finance page show. Every loader needs "finance.view" in the person's own
 * organisation (checked first); the queries themselves are in lib/payadv/finance/queries.ts and filter on the organisation.
 */
import "server-only";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { db } from "@/db";
import { needPa, paCan } from "@/lib/payadv/context";
import type { SearchParamsRecord } from "@/lib/payadv/finance/filters";
import { loadFinanceDashboard, loadFinanceRequest, type FinanceDashboard, type FinanceRequestDetail } from "@/lib/payadv/finance/queries";

export type { FinanceDashboard, FinanceListRow, FinanceRequestDetail } from "@/lib/payadv/finance/queries";

/** What the signed-in person may do on the request page (each action is checked again on the server when it runs). */
export interface FinanceViewer {
  name: string;
  can: { receive: boolean; verify: boolean; payNeft: boolean; payCash: boolean; reject: boolean; export: boolean };
}

export interface FinanceRequestPage extends FinanceRequestDetail {
  viewer: FinanceViewer;
}

/** The Finance dashboard for the address-bar parameters. */
export async function getFinanceDashboard(sp: SearchParamsRecord): Promise<FinanceDashboard> {
  await connection();
  const ctx = await needPa("finance.view");
  return loadFinanceDashboard(db, ctx, sp, new Date());
}

/** One request of this organisation for Finance, or the "not found" page (also for a request of another organisation). */
export async function getFinanceRequest(id: string): Promise<FinanceRequestPage> {
  await connection();
  const ctx = await needPa("finance.view");
  const detail = await loadFinanceRequest(db, ctx, id, new Date());
  if (!detail) notFound();
  return {
    ...detail,
    viewer: {
      name: ctx.user.name,
      can: {
        receive: paCan(ctx, "finance.receive"),
        verify: paCan(ctx, "finance.verify"),
        payNeft: paCan(ctx, "finance.pay_neft"),
        payCash: paCan(ctx, "finance.pay_cash"),
        reject: paCan(ctx, "finance.reject"),
        export: paCan(ctx, "finance.export"),
      },
    },
  };
}
