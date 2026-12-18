/**
 * Excel report of the requests a dashboard tab is showing: Approvals > History (?kind=history), My requests (?kind=requests) or
 * Team (?kind=team&scope=branch:Pune). The address carries the tab's own filters (stage, decision, search, dates, sort), so the
 * file holds exactly the rows the table lists, in the same order. The scope comes from the same builders the pages use
 * (lib/payadv/dashboard/query.ts) and is re-derived from the signed-in person, never from the address: a report can never
 * include a row the person could not see on screen.
 */
import { NextResponse } from "next/server";
import { db } from "@/db";
import { routeAllowPa } from "@/lib/payadv/context";
import { todayInIst } from "@/lib/payadv/date-time";
import { parseDashboardFilters } from "@/lib/payadv/dashboard/filters";
import { approvalsView, loadReportData, myRequestsView, teamView } from "@/lib/payadv/dashboard/query";
import { buildDashboardReport } from "@/lib/payadv/dashboard/report";
import type { PaPermission } from "@/lib/payadv/permissions";

const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

const KINDS = {
  // "History" itself is a name Excel reserves for sheets.
  history: { perm: ["authority.act", "approval.act"] as PaPermission[], file: "recommendation-history", sheet: "Recommendation History" },
  requests: { perm: ["view.own", "submit.create"] as PaPermission[], file: "my-requests", sheet: "My Requests" },
  team: { perm: ["view.branch", "view.department"] as PaPermission[], file: "team-submissions", sheet: "Team Submissions" },
} as const;

export async function GET(req: Request) {
  const url = new URL(req.url);
  const kind = url.searchParams.get("kind");
  if (kind !== "history" && kind !== "requests" && kind !== "team") return NextResponse.json({ error: "This tab has no report." }, { status: 400 });
  const spec = KINDS[kind];

  const guard = await routeAllowPa(spec.perm);
  if (guard.denied) return guard.denied;
  const ctx = guard.ctx;

  const params = Object.fromEntries(url.searchParams);
  const filters = parseDashboardFilters(params, { decision: kind === "history" });
  const view = kind === "history" ? await approvalsView(db, ctx, "history") : kind === "requests" ? myRequestsView(ctx) : teamView(ctx, params.scope);
  if (!view) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const { records, approvals, labels } = await loadReportData(db, ctx, view, filters);
  const file = await buildDashboardReport(records, spec.sheet, approvals, labels);
  return new NextResponse(new Uint8Array(file), {
    headers: {
      "Content-Type": XLSX_TYPE,
      "Content-Disposition": `attachment; filename="${spec.file}-${todayInIst(new Date())}.xlsx"`,
      "Cache-Control": "private, no-store",
    },
  });
}
