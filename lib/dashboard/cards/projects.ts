/** Projects: where the live jobs are on the board, which are late, on hold or waiting to be opened, and what was opened and finished in the dates. */
import "server-only";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { db } from "@/db";
import { projectColumnsInOrder } from "@/db/project-writer";
import { wholeVendorLeads } from "@/db/vendor-parts-read";
import { leadDepartments, leads, projectStages, projectSteps, projects } from "@/db/schema";
import { byColumnThenOrder, columnOfProject, columnOfStage, stepsFor, withoutLabSteps } from "@/lib/projects/board";
import { istBounds } from "../ist";
import type { DashboardCard } from "../types";

export const projectsCard: DashboardCard = {
  key: "projects",
  module: "projects",
  title: "Projects",
  description: "Jobs on the Project board: where each live job is, which are late, on hold or waiting to be opened.",
  needs: ["projects.view"],
  byDepartment: true,
  usesRange: true,
  async load({ range, today, depts }) {
    const { from, to } = istBounds(range);
    const [cols, stages, rows, stepRows, deptRows] = await Promise.all([
      projectColumnsInOrder(db),
      db.select().from(projectStages).orderBy(asc(projectStages.sortOrder)),
      db.select().from(projects),
      db.select({ projectId: projectSteps.projectId, stageId: projectSteps.stageId, status: projectSteps.status }).from(projectSteps),
      db.select({ leadId: leadDepartments.leadId, c: leadDepartments.deptCode }).from(leadDepartments),
    ]);
    const done = new Map<string, Map<string, string>>();
    for (const s of stepRows) {
      const m = done.get(s.projectId) ?? new Map<string, string>();
      m.set(s.stageId, s.status);
      done.set(s.projectId, m);
    }
    const deptsOfLead = new Map<string, string[]>();
    for (const d of deptRows) deptsOfLead.set(d.leadId, [...(deptsOfLead.get(d.leadId) ?? []), d.c]);
    // A person limited to their own departments sees the projects of those departments, as the board's department filter does.
    const mine = rows.filter((p) => !depts || [...(p.deptCode ? [p.deptCode] : []), ...(deptsOfLead.get(p.leadId) ?? [])].some((c) => depts.includes(c)));

    const live = mine.filter((p) => p.status === "ACTIVE");
    const whole = await wholeVendorLeads(db, live.filter((p) => p.isOutsourced).map((p) => p.leadId));
    const perColumn = new Map(cols.map((c) => [c.key, 0]));
    for (const p of live) {
      const status = done.get(p.id) ?? new Map<string, string>();
      const steps = withoutLabSteps(stepsFor(stages, p.isOutsourced, cols)
        .sort(byColumnThenOrder(cols))
        .map((s) => ({ ...s, stageId: s.id, status: status.get(s.id) ?? "PENDING", column: columnOfStage(s) })), p.isOutsourced && whole.has(p.leadId));
      const col = columnOfProject(steps, cols);
      if (col) perColumn.set(col, (perColumn.get(col) ?? 0) + 1);
    }

    // Confirmed by the customer, no project opened yet.
    const waitingQ = db
      .select({ n: sql<number>`count(*)::int` })
      .from(leads)
      .leftJoin(projects, eq(projects.leadId, leads.id))
      .where(
        and(
          isNull(leads.deletedAt),
          sql`${leads.confirmedAt} is not null`,
          isNull(projects.id),
          depts ? sql`exists (select 1 from lead_departments ld where ld.lead_id = ${leads.id} and ld.dept_code = any(${sql.param(depts.length ? depts : ["-"])}::text[]))` : undefined,
        ),
      );
    const [{ n: waiting }] = await waitingQ;

    const late = live.filter((p) => p.promiseDate && p.promiseDate < today).length;
    const held = mine.filter((p) => p.status === "ON_HOLD").length;
    const opened = mine.filter((p) => p.openedAt >= from && p.openedAt < to).length;
    const finished = mine.filter((p) => p.closedAt && p.closedAt >= from && p.closedAt < to).length;
    return {
      stats: [
        { label: "Live jobs", value: String(live.length), href: "/projects" },
        { label: "Late (promise date passed)", value: String(late), tone: late ? "late" : undefined, href: "/projects" },
        { label: "On hold", value: String(held), tone: held ? "warn" : undefined, href: "/projects" },
        { label: "Confirmed, waiting to be opened", value: String(waiting), tone: waiting ? "warn" : undefined, href: "/projects" },
        { label: "Opened in these dates", value: String(opened), href: "/projects" },
        { label: "Finished in these dates", value: String(finished), href: "/projects" },
      ],
      breakdown: { title: "Live jobs by board column, as of now", unit: "live jobs", chart: "bars", rows: cols.map((c) => ({ label: c.name, value: perColumn.get(c.key) ?? 0, href: "/projects" })) },
      empty: mine.length === 0 && waiting === 0 ? "No projects yet." : undefined,
      notes: [`${live.filter((p) => p.isOutsourced).length} of the live jobs are outsourced.`, ...(depts ? ["You see the projects of your own departments."] : [])],
    };
  },
};
