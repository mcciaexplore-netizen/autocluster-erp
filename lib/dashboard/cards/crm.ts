/** CRM: enquiries by step, how many came in, were won and lost in the dates, and new companies. Follows CRM's own scope (crm.view). */
import "server-only";
import { and, asc, eq, gte, isNull, lt, sql } from "drizzle-orm";
import { db } from "@/db";
import { notMadeForTenant } from "@/db/admin-party-company";
import { crmCompanies, crmStages, leads } from "@/db/schema";
import { leadScopeOf, leadScopeWhere } from "@/lib/crm/lead-scope";
import { istBounds } from "../ist";
import type { DashboardCard } from "../types";

export const crmCard: DashboardCard = {
  key: "crm",
  module: "crm",
  title: "Enquiries",
  description: "Enquiries in CRM: where the open ones are now, and how many came in, were won and were lost.",
  needs: ["crm.view"],
  byDepartment: true,
  usesRange: true,
  async load({ me, range, depts }) {
    // CRM's own rule: a head of department sees the enquiries of their departments and those assigned to them.
    const scope = leadScopeWhere(leadScopeOf(me));
    const { from, to } = istBounds(range);
    const live = and(isNull(leads.deletedAt), scope);
    const cameIn = sql`coalesce(${leads.enquiryDate}, (${leads.createdAt} at time zone 'Asia/Kolkata')::date) between ${range.from}::date and ${range.to}::date`;

    const [counts] = await db
      .select({
        cameIn: sql<number>`count(*) filter (where ${cameIn})::int`,
        won: sql<number>`count(*) filter (where ${leads.wonAt} >= ${from} and ${leads.wonAt} < ${to})::int`,
        lost: sql<number>`count(*) filter (where ${leads.lostAt} >= ${from} and ${leads.lostAt} < ${to})::int`,
      })
      .from(leads)
      .where(live);

    const stages = await db
      .select({ name: crmStages.name, n: sql<number>`count(${leads.id})::int` })
      .from(crmStages)
      .leftJoin(leads, and(eq(leads.stageId, crmStages.id), live))
      .where(eq(crmStages.type, "OPEN"))
      .groupBy(crmStages.id, crmStages.name, crmStages.sortOrder)
      .orderBy(asc(crmStages.sortOrder));

    // Companies belong to no department, so a person limited to their own departments is not shown a count of all of them.
    let newCompanies: number | null = null;
    if (!depts) {
      const [c] = await db
        .select({ n: sql<number>`count(*)::int` })
        .from(crmCompanies)
        .where(and(isNull(crmCompanies.deletedAt), notMadeForTenant(crmCompanies.id), gte(crmCompanies.createdAt, from), lt(crmCompanies.createdAt, to)));
      newCompanies = c.n;
    }

    const open = stages.reduce((n, s) => n + s.n, 0);
    return {
      stats: [
        { label: "New enquiries", value: String(counts.cameIn), href: "/crm/list" },
        { label: "Won", value: String(counts.won), tone: counts.won ? "good" : undefined, href: "/crm/list" },
        { label: "Lost", value: String(counts.lost), href: "/crm/list" },
        ...(newCompanies === null ? [] : [{ label: "New companies", value: String(newCompanies), href: "/crm/companies" }]),
      ],
      breakdown: { title: "Open enquiries by step, as of now", unit: "open enquiries", chart: "bars", rows: stages.map((s) => ({ label: s.name, value: s.n, href: "/crm" })) },
      empty: open === 0 && counts.cameIn === 0 ? "No enquiries yet." : undefined,
      notes: depts ? ["You see the enquiries of your own departments and those assigned to you."] : undefined,
    };
  },
};
