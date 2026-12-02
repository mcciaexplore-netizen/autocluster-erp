/**
 * Emails about website enquiries:
 * - to the visitor: the acknowledgement (on by default) and stage changes (off by default),
 *   both editable in Settings > Website;
 * - to the team: a new-enquiry notice, and the "no update" reminder (scheduled job).
 * Each is sent at most once (email_log dedupe keys). Plain Node: used by routes, actions, the job and tests.
 */
import { and, asc, eq, gte, inArray, isNotNull, isNull, lte, sql } from "drizzle-orm";
import type { DB } from "../../db/client";
import { appUsers, crmStages, leads, settings, teamMembers } from "../../db/schema";
import { sendLogged } from "../email";
import { websiteServiceLabel } from "../website-import";
import { routeFor } from "./website-routing";
import { fillWebsiteEmail, noUpdateReminderEmail, teamNoticeEmail, visitorStageText } from "./website-emails";

/** The ERP's own address, for links in team emails. */
export function appBaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  if (env.APP_URL) return env.APP_URL.replace(/\/$/, "");
  const host = env.VERCEL_ENV === "production" ? env.VERCEL_PROJECT_PRODUCTION_URL : env.VERCEL_BRANCH_URL || env.VERCEL_URL;
  return host ? `https://${host}` : "http://localhost:3000";
}

const leadLink = (id: string) => `${appBaseUrl()}/crm/enquiries/${id}`;

async function loadSettings(db: DB) {
  const [s] = await db.select().from(settings).where(eq(settings.id, 1));
  return s;
}

/** The person's email: their sign-in address, else the one on the team list. */
async function memberEmail(db: DB, memberId: string | null): Promise<string | null> {
  if (!memberId) return null;
  const [m] = await db
    .select({ a: appUsers.email, t: teamMembers.email })
    .from(teamMembers)
    .leftJoin(appUsers, and(eq(appUsers.teamMemberId, teamMembers.id), isNull(appUsers.deactivatedAt)))
    .where(eq(teamMembers.id, memberId));
  return m?.a || m?.t || null;
}

/** Splits "a@x, b@y" into addresses. */
const addresses = (...lists: (string | null | undefined)[]) =>
  [...new Set(lists.flatMap((l) => (l ?? "").split(/[,;\s]+/)).map((a) => a.trim().toLowerCase()).filter((a) => a.includes("@")))];

/** Right after a website enquiry is saved: acknowledgement to the visitor, notice to the team. */
export async function notifyNewWebsiteEnquiry(db: DB, leadId: string): Promise<void> {
  const [l] = await db.select().from(leads).where(eq(leads.id, leadId));
  if (!l) return;
  const s = await loadSettings(db);
  const topic = websiteServiceLabel(l.websiteTopic);
  if (s?.websiteAckEnabled && l.email) {
    const values = { contact_name: l.contactName, company: l.companyName, reference: l.leadNo, topic, stage: "", org_name: s.orgName };
    await sendLogged(db, {
      kind: "website-ack",
      leadId,
      to: l.email,
      subject: fillWebsiteEmail(s.websiteAckSubject, values),
      text: fillWebsiteEmail(s.websiteAckBody, values),
      replyTo: s.orgEmail || null,
      dedupeKey: `website-ack:${leadId}`,
    });
  }
  const route = await routeFor(db, l.websiteTopic ?? "general");
  const notice = teamNoticeEmail({ reference: l.leadNo, topic, company: l.companyName, contactName: l.contactName, department: route.deptCode, link: leadLink(leadId) });
  for (const to of addresses(route.notifyEmail, await memberEmail(db, l.assignedTo))) {
    await sendLogged(db, { kind: "website-team", leadId, to, ...notice, dedupeKey: `website-team:${leadId}:${to}` });
  }
}

/**
 * After enquiries change stage: the stage email to website visitors, when switched on in Settings.
 * Only enquiries that really moved in the last few minutes; once per enquiry and stage move.
 */
export async function afterStageChange(db: DB, leadIds: string[], now: Date = new Date()): Promise<void> {
  if (!leadIds.length) return;
  const s = await loadSettings(db);
  if (!s?.websiteStageEmailsEnabled) return;
  const rows = await db
    .select({ l: leads, stageName: crmStages.name, stageType: crmStages.type })
    .from(leads)
    .innerJoin(crmStages, eq(crmStages.id, leads.stageId))
    .where(and(inArray(leads.id, [...new Set(leadIds)]), isNotNull(leads.websiteTopic), isNotNull(leads.email), isNull(leads.deletedAt), gte(leads.stageChangedAt, new Date(now.getTime() - 5 * 60_000))));
  for (const { l, stageName, stageType } of rows) {
    const values = { contact_name: l.contactName, company: l.companyName, reference: l.leadNo, topic: websiteServiceLabel(l.websiteTopic), stage: visitorStageText({ name: stageName, type: stageType }), org_name: s.orgName };
    await sendLogged(db, {
      kind: "website-stage",
      leadId: l.id,
      to: l.email!,
      subject: fillWebsiteEmail(s.websiteStageSubject, values),
      text: fillWebsiteEmail(s.websiteStageBody, values),
      replyTo: s.orgEmail || null,
      dedupeKey: `website-stage:${l.id}:${l.stageId}:${l.stageChangedAt.getTime()}`,
    });
  }
}

/** Older enquiries than this are never reminded about (e.g. imported ones). */
const NUDGE_LOOKBACK_DAYS = 14;

/**
 * The "no update" reminder: website enquiries still in the first stage N hours (Settings, 48 by
 * default) after they came in. Sent once per enquiry to the assignee and the topic's team inbox.
 */
export async function sendWebsiteNudges(db: DB, now: Date = new Date()): Promise<{ reminded: number }> {
  const s = await loadSettings(db);
  if (!s?.websiteNudgeEnabled) return { reminded: 0 };
  const [first] = await db.select({ id: crmStages.id }).from(crmStages).where(eq(crmStages.type, "OPEN")).orderBy(asc(crmStages.sortOrder), asc(crmStages.createdAt)).limit(1);
  if (!first) return { reminded: 0 };
  const hours = s.websiteNudgeHours;
  const due = await db
    .select({ id: leads.id })
    .from(leads)
    .where(
      and(
        isNotNull(leads.websiteTopic),
        isNull(leads.websiteRef), // imported enquiries are history, not new work
        isNull(leads.deletedAt),
        isNull(leads.websiteNudgedAt),
        eq(leads.stageId, first.id),
        lte(leads.createdAt, new Date(now.getTime() - hours * 3600_000)),
        gte(leads.createdAt, new Date(now.getTime() - NUDGE_LOOKBACK_DAYS * 86400_000)),
      ),
    )
    .limit(200);
  let reminded = 0;
  for (const { id } of due) {
    // Claim it first, so two runs at once remind only once.
    const [l] = await db.update(leads).set({ websiteNudgedAt: now }).where(and(eq(leads.id, id), isNull(leads.websiteNudgedAt))).returning();
    if (!l) continue;
    const route = await routeFor(db, l.websiteTopic ?? "general");
    const mail = noUpdateReminderEmail({ reference: l.leadNo, topic: websiteServiceLabel(l.websiteTopic), company: l.companyName, hours, link: leadLink(l.id) });
    for (const to of addresses(route.notifyEmail, await memberEmail(db, l.assignedTo))) {
      await sendLogged(db, { kind: "website-nudge", leadId: l.id, to, ...mail, dedupeKey: `website-nudge:${l.id}:${to}` });
    }
    reminded++;
  }
  return { reminded };
}

/** Counts for the Settings page: emails in the last 7 days by status. */
export async function recentEmailCounts(db: DB, now: Date = new Date()) {
  const r = await db.execute<{ status: string; n: number }>(sql`select status, count(*)::int as n from email_log where created_at >= ${new Date(now.getTime() - 7 * 86400_000)} group by status`);
  return Object.fromEntries(r.rows.map((x) => [x.status, x.n])) as Record<string, number>;
}
