/**
 * Purchase notices that are sent when something happens (MOM), on the Attendance bell like the reminders of purchase-notices.ts
 * (hr_notifications through sendNotices). Each notice has a key, so a person gets one notice for one event however often the step runs.
 * A notice goes only to people who may open the page it points at (purchase.view). "Accounts" is Finance, the authority level the
 * approval table calls Accounts (level 11). Kept free of Next.js imports.
 */
import { eq } from "drizzle-orm";
import { grnAcceptedNotice, inspectionNotice, type InspectionResult } from "../lib/purchase/notice-text";
import type { DB, Tx } from "./client";
import { sendNotices } from "./notice-writer";
import { loadDirectory } from "./org-writer";
import { headsOf, holding, OPENS_PURCHASE, PURCHASE_NOTICE_KIND, purchaseDesk } from "./purchase-notices";
import { vendors } from "./schema";

/** The authority level of Accounts in the approval table (Finance). */
export const ACCOUNTS_LEVEL = 11;
/** Accounts: the Finance people who may open Purchase. */
export async function accountsPeople(db: DB | Tx): Promise<string[]> {
  const dir = await loadDirectory(db);
  return holding(db, dir.levelHolders.get(ACCOUNTS_LEVEL) ?? [], OPENS_PURCHASE);
}

/** A goods receipt was accepted into stock: Accounts hear of it once. Gives how many people were told. */
export async function noticeGrnAccepted(tx: DB | Tx, x: { grnId: string; grnNo: string; vendorId: string; valuePaise: number; poNo: string | null }): Promise<number> {
  const people = await accountsPeople(tx);
  if (!people.length) return 0;
  const [v] = await tx.select({ name: vendors.name }).from(vendors).where(eq(vendors.id, x.vendorId));
  const text = grnAcceptedNotice({ grnNo: x.grnNo, vendor: v?.name ?? "the vendor", valuePaise: x.valuePaise, poNo: x.poNo });
  await sendNotices(
    tx,
    PURCHASE_NOTICE_KIND,
    people.map((userId) => ({ userId, ...text, link: `/purchase/grn/${x.grnId}`, key: `grn-accepted:${x.grnId}` })),
  );
  return people.length;
}

/**
 * A receipt was written down with a failed or partly failed inspection: the Purchase desk and the head of the receipt's department hear of
 * it, once for each result of the receipt (saving the same receipt again does not tell them again). Gives how many people were told.
 */
export async function noticeFailedInspection(tx: DB | Tx, x: { grnId: string; grnNo: string; deptCode: string; vendorId: string; result: InspectionResult; remark: string }): Promise<number> {
  const people = [...new Set([...(await purchaseDesk(tx)), ...(await headsOf(tx, x.deptCode))])];
  if (!people.length) return 0;
  const [v] = await tx.select({ name: vendors.name }).from(vendors).where(eq(vendors.id, x.vendorId));
  const text = inspectionNotice({ grnNo: x.grnNo, vendor: v?.name ?? "the vendor", result: x.result, remark: x.remark });
  await sendNotices(
    tx,
    PURCHASE_NOTICE_KIND,
    people.map((userId) => ({ userId, ...text, link: `/purchase/grn/${x.grnId}`, key: `inspection:${x.grnId}:${x.result}` })),
  );
  return people.length;
}
