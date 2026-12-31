/** Incubation's reminders, run by the 15-minute job from 09:00 India time while the module is on. Each goes out once (the notice table keeps one per person and key). */
import { and, asc, eq, lte } from "drizzle-orm";
import { monthLabel, monthOf } from "../lib/admin/rent-bill";
import { reminderDue } from "../lib/admin/rules";
import { formatDate } from "../lib/format";
import { addDays, todayInIndia } from "../lib/tickets";
import { agreementsWithoutBill } from "./admin-bill-notices";
import { getAdmSettings } from "./admin-common";
import { partyIs } from "./admin-party";
import type { DB } from "./client";
import { getIncSettings, INC_NOTICE_KIND, incubationPeople } from "./incubation-common";
import { sendNotices, type NoticeInput } from "./notice-writer";
import { admAgreements, admSpaces, admTenants } from "./schema-admin";

export async function incubationEvery15Minutes(db: DB, now: Date = new Date()): Promise<{ ending: number; rentDrafts: number }> {
  const none = { ending: 0, rentDrafts: 0 };
  if (new Date(now.getTime() + 330 * 60_000).getUTCHours() < 9) return none;
  const people = await incubationPeople(db);
  if (!people.length) return none;
  const today = todayInIndia(now);
  const s = await getAdmSettings(db);
  const tell = (n: Omit<NoticeInput, "userId">) => sendNotices(db, INC_NOTICE_KIND, people.map((userId) => ({ ...n, userId })));

  const rows = await db
    .select({ a: admAgreements, tenant: admTenants.name, space: admSpaces.name })
    .from(admAgreements)
    .innerJoin(admTenants, eq(admTenants.id, admAgreements.tenantId))
    .innerJoin(admSpaces, eq(admSpaces.id, admAgreements.spaceId))
    .where(and(eq(admAgreements.status, "ACTIVE"), partyIs("INCUBATEE"), lte(admAgreements.endsOn, addDays(today, s.expiryReminderFirstDays))))
    .orderBy(asc(admAgreements.endsOn));
  let ending = 0;
  for (const { a, tenant, space } of rows) {
    const which = reminderDue({ status: a.status, startsOn: a.startsOn, endsOn: a.endsOn, firstSent: false, secondSent: false }, today, s.expiryReminderFirstDays, s.expiryReminderSecondDays);
    if (!which) continue;
    // The end date is in the key: after a longer stay the reminders start again.
    await tell({ title: `${tenant}: the stay in ${space} ends on ${formatDate(a.endsOn)}`, body: "Ask for a longer stay, or plan their leaving.", link: `/incubation/${a.tenantId}`, key: `ending:${a.id}:${a.endsOn}:${which}` });
    ending++;
  }

  if (!(await getIncSettings(db)).billedHere) return { ending, rentDrafts: 0 };
  const month = monthOf(today);
  const missing = (await agreementsWithoutBill(db, month, "INCUBATEE")).length;
  if (missing) await tell({ title: `Make the incubatees' rent bill drafts for ${monthLabel(month)}`, body: `${missing} agreement${missing === 1 ? " has" : "s have"} no rent bill for ${monthLabel(month)} yet.`, link: "/incubation/bills", key: `rent-drafts-due:${month}` });
  return { ending, rentDrafts: missing };
}
