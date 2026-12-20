/**
 * Purchase reminders on the bell (the same mechanism as the certificate expiry notices of Issue #25: hr_notifications through sendNotices):
 *   - a delivery that is late: an approved purchase order whose delivery date has passed and whose goods have not all been accepted;
 *   - a request that waits too long: asked for approval and still undecided after the number of days set in Settings > Purchase.
 * Both go to the Purchase desk (everyone who can make purchase orders) and to the person the goods or the request belong to.
 * Nothing goes out before 09:00 India time. Each notice has a per-person, per-day key, so however often the job runs, a person gets one
 * notice per order or request per day. Kept free of Next.js imports. The scheduler calls it only while the module is switched on
 * (app/api/cron/every-15-minutes), and what someone may open from the notice is checked again by the page itself.
 */
import { and, eq, inArray, isNull, lt, sql } from "drizzle-orm";
import { istMinutes } from "../lib/attendance/time";
import { formatDate } from "../lib/format";
import { daysBetween, todayInIndia } from "../lib/tickets";
import type { DB, Tx } from "./client";
import { sendNotices, type NoticeInput } from "./notice-writer";
import { getPurSettings } from "./purchase-common";
import { acceptedByLine } from "./purchase-order-writer";
import { appUsers, rolePermissions, userRoles, vendors } from "./schema";
import { purOrderLines, purOrders, purRequests } from "./schema-purchase";

export const PURCHASE_NOTICE_KIND = "purchase";
/** Nothing is sent before this many minutes after midnight, India time (09:00). */
export const NOTICE_FROM_MINUTE = 540;
const LIMIT = 500;

export interface PurchaseNoticeResult {
  /** Why nothing was done (too early in the day), if so. */
  skipped?: string;
  lateOrders: number;
  waitingRequests: number;
  /** Notices made now (a person who already has today's notice is not counted twice by the database, but is counted here as sent). */
  notices: number;
}

/** The Purchase desk: active people whose roles let them make purchase orders. */
export async function purchaseDesk(db: DB | Tx): Promise<string[]> {
  const rows = await db
    .selectDistinct({ id: appUsers.id })
    .from(appUsers)
    .innerJoin(userRoles, eq(userRoles.userId, appUsers.id))
    .innerJoin(rolePermissions, and(eq(rolePermissions.roleId, userRoles.roleId), eq(rolePermissions.permission, "purchase.po")))
    .where(isNull(appUsers.deactivatedAt));
  return rows.map((r) => r.id);
}

/** Only people who can still sign in. */
async function activeOnly(db: DB | Tx, ids: (string | null)[]): Promise<string[]> {
  const want = [...new Set(ids.filter((x): x is string => !!x))];
  if (!want.length) return [];
  const rows = await db.select({ id: appUsers.id }).from(appUsers).where(and(inArray(appUsers.id, want), isNull(appUsers.deactivatedAt)));
  return rows.map((r) => r.id);
}

const unique = (ids: string[]) => [...new Set(ids)];

export async function sendPurchaseNotices(db: DB | Tx, now: Date = new Date()): Promise<PurchaseNoticeResult> {
  if (istMinutes(now) < NOTICE_FROM_MINUTE) return { skipped: "Not before 09:00 India time.", lateOrders: 0, waitingRequests: 0, notices: 0 };
  const today = todayInIndia(now);
  const desk = await purchaseDesk(db);
  const notices: NoticeInput[] = [];

  // ---- Late deliveries ---------------------------------------------------------------------------------------------------------------
  // The delivery date of a line, or of the order when the line has none.
  const orders = await db
    .select({
      id: purOrders.id,
      poNo: purOrders.poNo,
      deliveryDate: purOrders.deliveryDate,
      createdBy: purOrders.createdBy,
      requester: purRequests.requestedBy,
      vendor: vendors.name,
    })
    .from(purOrders)
    .innerJoin(vendors, eq(vendors.id, purOrders.vendorId))
    .leftJoin(purRequests, eq(purRequests.id, purOrders.requestId))
    .where(and(eq(purOrders.status, "APPROVED"), sql`exists (select 1 from ${purOrderLines} l where l.order_id = ${purOrders.id} and coalesce(l.delivery_date, ${purOrders.deliveryDate}) < ${today})`))
    .limit(LIMIT);
  let lateOrders = 0;
  for (const o of orders) {
    const lines = await db.select().from(purOrderLines).where(eq(purOrderLines.orderId, o.id));
    const got = await acceptedByLine(db, o.id);
    const late = lines
      .map((l) => ({ due: l.deliveryDate ?? o.deliveryDate, left: Number(l.quantity) - Number(got.get(l.id) ?? 0) }))
      .filter((l): l is { due: string; left: number } => !!l.due && l.due < today && l.left > 0);
    if (!late.length) continue;
    lateOrders++;
    const oldest = late.map((l) => l.due).sort()[0];
    const days = daysBetween(oldest, today);
    const people = unique([...desk, ...(await activeOnly(db, [o.requester ?? o.createdBy]))]);
    for (const userId of people) {
      notices.push({
        userId,
        title: `Delivery late: ${o.poNo}`,
        body: `${late.length === 1 ? "1 line" : `${late.length} lines`} of the order to ${o.vendor} ${late.length === 1 ? "has" : "have"} not been received. It was due on ${formatDate(oldest)} (${days === 1 ? "1 day" : `${days} days`} ago).`,
        link: `/purchase/orders/${o.id}`,
        key: `late:${o.id}:${today}`,
      });
    }
  }

  // ---- Requests that wait too long -----------------------------------------------------------------------------------------------------
  const set = await getPurSettings(db);
  const waiting = await db
    .select({ id: purRequests.id, requestNo: purRequests.requestNo, title: purRequests.title, askedAt: purRequests.askedAt, requestedBy: purRequests.requestedBy })
    .from(purRequests)
    .where(and(eq(purRequests.status, "ASKED"), lt(purRequests.askedAt, new Date(now.getTime() - set.waitDays * 86_400_000 + 86_400_000))))
    .limit(LIMIT);
  let waitingRequests = 0;
  for (const r of waiting) {
    if (!r.askedAt) continue;
    const days = daysBetween(todayInIndia(r.askedAt), today);
    if (days < set.waitDays) continue;
    waitingRequests++;
    const people = unique([...desk, ...(await activeOnly(db, [r.requestedBy]))]);
    for (const userId of people) {
      notices.push({
        userId,
        title: `Request waiting for approval: ${r.requestNo}`,
        body: `"${r.title}" has been waiting for approval for ${days === 1 ? "1 day" : `${days} days`}.`,
        link: `/purchase/requests/${r.id}`,
        key: `waiting:${r.id}:${today}`,
      });
    }
  }

  await sendNotices(db, PURCHASE_NOTICE_KIND, notices);
  return { lateOrders, waitingRequests, notices: notices.length };
}
