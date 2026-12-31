/**
 * Admin's scheduled work, run by the 15-minute job (app/api/cron/every-15-minutes) while the module is on: from 09:00 India time on, the two
 * "agreement about to end" reminders. Each goes out once per agreement (the days are in Settings > Admin) to the Admin department's head, assistant
 * managers and members, into the bell (the same table and the same rule as the certificate-expiry and Maintenance notices: one notice per person and
 * key, so a job that runs every 15 minutes never repeats one). Kept free of Next.js imports.
 */
import { and, asc, eq, lte } from "drizzle-orm";
import { ADMIN_DEPT_CODES } from "../lib/admin/access";
import { reminderDue } from "../lib/admin/rules";
import { formatDate } from "../lib/format";
import { addDays, todayInIndia } from "../lib/tickets";
import type { DB, Tx } from "./client";
import { getAdmSettings } from "./admin-common";
import { sendRentDraftReminder } from "./admin-bill-notices";
import { sendNotices, type NoticeInput } from "./notice-writer";
import { loadDirectory } from "./org-writer";
import { hrNotifications } from "./schema-attendance";
import { admAgreements, admSpaces, admTenants } from "./schema-admin";

export const ADMIN_NOTICE_KIND = "admin";
/** Reminders are not sent before this hour in India. */
export const ADMIN_REMINDER_FROM_HOUR_IST = 9;
const istHour = (now: Date): number => new Date(now.getTime() + 330 * 60_000).getUTCHours();

/** The Admin department's people, each once: its head, its assistant managers and its members. */
export async function adminPeople(db: DB | Tx): Promise<string[]> {
  const dir = await loadDirectory(db);
  const ids: string[] = [];
  for (const code of ADMIN_DEPT_CODES) ids.push(...(dir.heads.get(code) ?? []), ...(dir.assistants.get(code) ?? []), ...(dir.members.get(code) ?? []));
  return [...new Set(ids)];
}

export interface AdminReminderResult {
  first: number;
  second: number;
  /** People reminded that the month's rent bill drafts are not made yet (stage A3). */
  rentDrafts: number;
}

/** Sends the due agreement reminders and notes each as sent. Gives back how many agreements got a first and a second reminder. */
export async function sendAgreementReminders(db: DB, now: Date = new Date()): Promise<Pick<AdminReminderResult, "first" | "second">> {
  const out: Pick<AdminReminderResult, "first" | "second"> = { first: 0, second: 0 };
  if (istHour(now) < ADMIN_REMINDER_FROM_HOUR_IST) return out;
  const today = todayInIndia(now);
  const s = await getAdmSettings(db);
  const rows = await db
    .select({ id: admAgreements.id, tenantId: admAgreements.tenantId, tenant: admTenants.name, space: admSpaces.name, no: admAgreements.agreementNo, startsOn: admAgreements.startsOn, endsOn: admAgreements.endsOn, status: admAgreements.status, firstAt: admAgreements.reminderFirstAt, secondAt: admAgreements.reminderSecondAt })
    .from(admAgreements)
    .innerJoin(admTenants, eq(admTenants.id, admAgreements.tenantId))
    .innerJoin(admSpaces, eq(admSpaces.id, admAgreements.spaceId))
    .where(and(eq(admAgreements.status, "ACTIVE"), lte(admAgreements.endsOn, addDays(today, s.expiryReminderFirstDays))))
    .orderBy(asc(admAgreements.endsOn));
  const due = rows.map((a) => ({ a, which: reminderDue({ status: a.status, startsOn: a.startsOn, endsOn: a.endsOn, firstSent: !!a.firstAt, secondSent: !!a.secondAt }, today, s.expiryReminderFirstDays, s.expiryReminderSecondDays) })).filter((x) => x.which);
  if (!due.length) return out;
  const people = await adminPeople(db);
  // Nobody to tell yet (no one is named in the Admin department): leave the reminder unsent, so it goes out once someone is.
  if (!people.length) return out;
  for (const { a, which } of due) {
    const key = `agreement:${a.id}:${which}`;
    const had = new Set((await db.select({ userId: hrNotifications.userId }).from(hrNotifications).where(eq(hrNotifications.dedupeKey, `${ADMIN_NOTICE_KIND}:${key}`))).map((h) => h.userId));
    const list: NoticeInput[] = people
      .filter((id) => !had.has(id))
      .map((userId) => ({
        userId,
        title: `${a.tenant}: agreement for ${a.space} ends on ${formatDate(a.endsOn)}`,
        body: which === "SECOND" ? "Renew it or arrange the space before it ends." : "It is about to end. Talk to the tenant about renewing it.",
        link: `/admin/tenants/${a.tenantId}`,
        key,
      }));
    await sendNotices(db, ADMIN_NOTICE_KIND, list);
    await db
      .update(admAgreements)
      .set(which === "SECOND" ? { reminderSecondAt: now } : { reminderFirstAt: now })
      .where(eq(admAgreements.id, a.id));
    out[which === "SECOND" ? "second" : "first"] += 1;
  }
  return out;
}

export async function adminEvery15Minutes(db: DB, now: Date = new Date()): Promise<AdminReminderResult> {
  const agreements = await sendAgreementReminders(db, now);
  return { ...agreements, rentDrafts: await sendRentDraftReminder(db, now) };
}
