/**
 * The two bell notices of the monthly rent bill (stage A3): Accounts (Level 11, those who may raise invoices) are told that drafts are waiting, and the
 * Admin department is reminded on the 1st that the month's drafts are not made yet. Each is one notice per person and key (the same table and rule as the
 * agreement reminders), so a job that runs every 15 minutes never repeats one. Kept free of Next.js imports.
 */
import { createHash } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { anchorDay, monthLabel, monthOf } from "../lib/admin/rent-bill";
import { todayInIndia } from "../lib/tickets";
import type { DB, Tx } from "./client";
import { ADMIN_NOTICE_KIND, adminPeople } from "./admin-jobs";
import { sendNotices } from "./notice-writer";
import { loadDirectory } from "./org-writer";
import { holding } from "./purchase-notices";
import { invoiceDocs } from "./schema";
import { hrNotifications } from "./schema-attendance";
import { admAgreements, admRentBills, admSpaces, admTenants } from "./schema-admin";
import { partyIs, type BillParty } from "./admin-party";

/** The authority level of Accounts (Finance) in the approval table. */
export const ACCOUNTS_LEVEL = 11;

/** The Level 11 people who may raise invoices, each once. */
export async function raisersAtAccounts(db: DB | Tx): Promise<string[]> {
  const dir = await loadDirectory(db);
  return holding(db, dir.levelHolders.get(ACCOUNTS_LEVEL) ?? [], "invoicing.raise");
}

/**
 * Accounts hear that rent bill drafts are waiting: every time a press makes at least one new draft, each person who may raise invoices gets a notice for
 * those drafts (the key is made from the new drafts themselves, so a draft that was discarded and made again tells them again, and the same drafts never
 * tell them twice). Gives how many notices were actually stored: 0 when nobody holds the right to raise invoices, or nothing could be saved.
 */
export async function noticeRentDraftsWaiting(db: DB | Tx, month: string, newDocIds: readonly string[]): Promise<number> {
  if (!newDocIds.length) return 0;
  const people = await raisersAtAccounts(db);
  if (!people.length) return 0;
  const [c] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(admRentBills)
    .innerJoin(invoiceDocs, eq(invoiceDocs.id, admRentBills.docId))
    .where(and(eq(admRentBills.month, month), eq(invoiceDocs.status, "DRAFT")));
  const waiting = Math.max(c?.n ?? 0, newDocIds.length);
  const made = newDocIds.length;
  const key = `rent-drafts:${month}:${createHash("sha1").update([...newDocIds].sort().join(",")).digest("hex").slice(0, 16)}`;
  return sendNotices(
    db,
    ADMIN_NOTICE_KIND,
    people.map((userId) => ({
      userId,
      title: `Rent bill drafts for ${monthLabel(month)} are waiting`,
      body: `${made} new draft${made === 1 ? "" : "s"} made by Admin${waiting > made ? ` (${waiting} waiting in all)` : ""}. Check each one, then raise it.`,
      link: "/invoicing/invoices",
      key,
    })),
  );
}

/** The agreements that run in the month and have no rent bill row for it yet. */
export async function agreementsWithoutBill(db: DB | Tx, month: string, party: BillParty = "TENANT"): Promise<{ id: string; tenant: string; space: string }[]> {
  const rows = await db
    .select({ id: admAgreements.id, tenant: admTenants.name, space: admSpaces.name, startsOn: admAgreements.startsOn, endsOn: admAgreements.endsOn, status: admAgreements.status, endedOn: admAgreements.endedOn })
    .from(admAgreements)
    .innerJoin(admTenants, eq(admTenants.id, admAgreements.tenantId))
    .innerJoin(admSpaces, eq(admSpaces.id, admAgreements.spaceId))
    // Ended tenants too: their last month still has to be billed (anchorDay below keeps only the agreements that ran in the month).
    .where(and(partyIs(party), sql`not exists (select 1 from adm_rent_bills b where b.agreement_id = ${admAgreements.id} and b.month = ${month})`));
  return rows.filter((r) => anchorDay(r, month)).map((r) => ({ id: r.id, tenant: r.tenant, space: r.space }));
}

/**
 * From 09:00 India time, once a month per person: when the month's rent drafts are not all made, the Admin department is reminded. The month is the
 * current one, so the reminder comes on the 1st (or at the first run after it) and never again for that month.
 */
export async function sendRentDraftReminder(db: DB, now: Date = new Date()): Promise<number> {
  const hour = new Date(now.getTime() + 330 * 60_000).getUTCHours();
  if (hour < 9) return 0;
  const month = monthOf(todayInIndia(now));
  const missing = await agreementsWithoutBill(db, month);
  if (!missing.length) return 0;
  const people = await adminPeople(db);
  if (!people.length) return 0;
  const key = `rent-drafts-due:${month}`;
  const had = new Set((await db.select({ userId: hrNotifications.userId }).from(hrNotifications).where(eq(hrNotifications.dedupeKey, `${ADMIN_NOTICE_KIND}:${key}`))).map((h) => h.userId));
  const list = people.filter((id) => !had.has(id)).map((userId) => ({
    userId,
    title: `Make the rent bill drafts for ${monthLabel(month)}`,
    body: `${missing.length} agreement${missing.length === 1 ? " has" : "s have"} no rent bill for ${monthLabel(month)} yet. Press "Make this month's drafts".`,
    link: "/admin/bills",
    key,
  }));
  await sendNotices(db, ADMIN_NOTICE_KIND, list);
  return list.length;
}
