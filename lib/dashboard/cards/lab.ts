/** Lab work: job cards and reports still to do, and the reports issued in the dates. Follows the Lab module's view right. */
import "server-only";
import { and, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { db } from "@/db";
import { labJobCards, labReports, projects } from "@/db/schema";
import { istBounds } from "../ist";
import type { DashboardCard } from "../types";

const PENDING_REPORT = ["DRAFT", "IN_REVIEW", "AUTHORISED", "AMENDING"];

export const labCard: DashboardCard = {
  key: "lab",
  module: "lab",
  title: "Lab work",
  description: "Job cards and test reports: what is still open, and what was issued to customers in the dates.",
  needs: ["lab.view"],
  byDepartment: true,
  usesRange: true,
  async load({ range, depts }) {
    const { from, to } = istBounds(range);
    const inDepts = (col: unknown) => (depts ? sql`${col} = any(${sql.param(depts.length ? depts : ["-"])}::text[])` : undefined);

    const cards = await db
      .select({ status: labJobCards.status, n: sql<number>`count(*)::int` })
      .from(labJobCards)
      .innerJoin(projects, eq(projects.id, labJobCards.projectId))
      .where(inDepts(projects.deptCode))
      .groupBy(labJobCards.status);
    const cardCount = (s: string) => cards.find((c) => c.status === s)?.n ?? 0;

    const reports = await db
      .select({ status: labReports.status, n: sql<number>`count(*)::int` })
      .from(labReports)
      .where(and(inArray(labReports.status, PENDING_REPORT), inDepts(labReports.deptCode)))
      .groupBy(labReports.status);
    const reportCount = (s: string) => reports.find((r) => r.status === s)?.n ?? 0;

    const [issued] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(labReports)
      .where(and(isNotNull(labReports.issuedAt), sql`${labReports.issuedAt} >= ${from} and ${labReports.issuedAt} < ${to}`, inDepts(labReports.deptCode)));

    const openCards = cardCount("DRAFT") + cardCount("CHECKED");
    const pending = reports.reduce((n, r) => n + r.n, 0);
    return {
      stats: [
        { label: "Job cards still open", value: String(openCards), note: "Not yet approved", href: "/lab/job-cards" },
        { label: "Reports not yet issued", value: String(pending), href: "/lab/reports" },
        { label: "Reports issued in these dates", value: String(issued.n), tone: issued.n ? "good" : undefined, href: "/lab/reports" },
      ],
      breakdown: {
        title: "Reports not yet issued, by step",
        unit: "reports",
        chart: "donut",
        rows: [
          { label: "Being written (draft)", value: reportCount("DRAFT"), href: "/lab/reports" },
          { label: "Waiting for review", value: reportCount("IN_REVIEW"), href: "/lab/reports" },
          { label: "Authorised, not yet sent", value: reportCount("AUTHORISED"), href: "/lab/reports" },
          { label: "Being amended", value: reportCount("AMENDING"), href: "/lab/reports" },
        ],
      },
      empty: openCards === 0 && pending === 0 && issued.n === 0 ? "No lab work yet." : undefined,
      notes: depts ? ["You see the lab work of your own departments."] : undefined,
    };
  },
};
