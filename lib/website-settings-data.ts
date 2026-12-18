/** Settings > Website: where website enquiries go, the visitor emails, and whether the connection and email are set up. */
import "server-only";
import { asc, eq } from "drizzle-orm";
import { connection } from "next/server";
import { db } from "@/db";
import { departments, settings, teamMembers } from "@/db/schema";
import { can } from "@/lib/auth/can";
import { need } from "@/lib/auth/guard";
import { emailConfigured } from "@/lib/email";
import { listWebsiteRoutes } from "@/lib/crm/website-routing";
import { recentEmailCounts } from "@/lib/crm/website-notify";
import { websiteKey } from "@/lib/public-api/server";

export async function getWebsiteSettings() {
  await connection();
  const me = await need(["crm.routing.view"]);
  const [routes, depts, people, [s], counts] = await Promise.all([
    listWebsiteRoutes(db),
    db.select({ code: departments.code, name: departments.name }).from(departments).where(eq(departments.isLab, true)).orderBy(asc(departments.sortOrder)),
    db.select({ id: teamMembers.id, name: teamMembers.name, isActive: teamMembers.isActive }).from(teamMembers).orderBy(asc(teamMembers.sortOrder), asc(teamMembers.name)),
    db.select().from(settings).where(eq(settings.id, 1)),
    recentEmailCounts(db),
  ]);
  return {
    canEdit: can(me, "crm.routing.edit"),
    routes,
    departments: depts,
    people,
    emails: {
      websiteAckEnabled: s.websiteAckEnabled,
      websiteAckSubject: s.websiteAckSubject,
      websiteAckBody: s.websiteAckBody,
      websiteStageEmailsEnabled: s.websiteStageEmailsEnabled,
      websiteStageSubject: s.websiteStageSubject,
      websiteStageBody: s.websiteStageBody,
      websiteNudgeEnabled: s.websiteNudgeEnabled,
      websiteNudgeHours: s.websiteNudgeHours,
    },
    orgName: s.orgName,
    status: { websiteConnected: !!websiteKey(), emailReady: emailConfigured(), sentThisWeek: counts.SENT ?? 0, notSentThisWeek: (counts.FAILED ?? 0) + (counts.SKIPPED ?? 0) },
  };
}
export type WebsiteSettings = Awaited<ReturnType<typeof getWebsiteSettings>>;
