import "server-only";
import type { AprRequest, BudgetDetails } from "../types";
import { notConnectedRead, notConnectedWrite } from "./not-connected";

/**
 * Store: deleting a budget with all its versions, and the list of retired Budget IDs (kept in apr_settings under one key, as a JSON list).
 * NOT CONNECTED: reads answer "nothing stored", writes are refused. Used by lib/approvals/budget-delete.ts.
 */

/** A budget's version (the original or one revision) as the delete needs it. */
export type BudgetVersionRow = { id: string; revisionNo: number | null; requestNo: string | null; amountPaise: number | null; details: BudgetDetails | null };

/**
 * The stored value of the retired-budget-IDs setting (a JSON list as text), or null when the setting does not exist.
 *
 * @original budget-delete.ts listRetiredBudgets (RETIRED_KEY = "retired_budget_ids")
 * ```ts
 * const [row] = await db.select({ value: aprSettings.value }).from(aprSettings).where(eq(aprSettings.key, RETIRED_KEY));
 * ```
 */
export async function readRetiredBudgetsValue(key: string): Promise<string | null> {
  void key;
  return notConnectedRead("budgets.readRetiredBudgetsValue", null);
}

/**
 * Adds an entry to the retired list in ONE statement, so two deletions at the same moment both stay on it: the setting is created with the
 * one-entry list (`entryJson`, a JSON array holding the entry), or its stored JSON list is concatenated with it.
 *
 * @original budget-delete.ts retire
 * ```ts
 * await db
 *   .insert(aprSettings)
 *   .values({ key: RETIRED_KEY, value: JSON.stringify([entry]) })
 *   .onConflictDoUpdate({ target: aprSettings.key, set: { value: sql`(apr_settings.value::jsonb || excluded.value::jsonb)::text`, updatedAt: new Date() } });
 * ```
 */
export async function appendRetiredBudgetValue(key: string, entryJson: string): Promise<void> {
  void key;
  void entryJson;
  return notConnectedWrite("budgets.appendRetiredBudgetValue");
}

/**
 * One request by id (null: it does not exist), to find out whether it is a (submitted) budget and which budget it belongs to.
 *
 * @original budget-delete.ts deleteBudget
 * ```ts
 * const [asked] = await db.select().from(aprRequests).where(eq(aprRequests.id, requestId));
 * ```
 */
export async function getRequestRow(requestId: string): Promise<AprRequest | null> {
  void requestId;
  return notConnectedRead("budgets.getRequestRow", null);
}

/**
 * The budget's versions: the original (id = originalId) and every revision pointing at it (parent_request_id = originalId).
 *
 * @original budget-delete.ts deleteBudget
 * ```ts
 * const versions = await db
 *   .select({ id: aprRequests.id, revisionNo: aprRequests.revisionNo, requestNo: aprRequests.requestNo, amountPaise: aprRequests.amountPaise, details: aprRequests.budgetDetails })
 *   .from(aprRequests)
 *   .where(sql`${aprRequests.id} = ${originalId} or ${aprRequests.parentRequestId} = ${originalId}`);
 * ```
 */
export async function listBudgetVersions(originalId: string): Promise<BudgetVersionRow[]> {
  void originalId;
  return notConnectedRead("budgets.listBudgetVersions", []);
}

/**
 * The storage keys (file ids) of the attachments of these requests, so the files can be deleted after them.
 *
 * @original budget-delete.ts deleteBudget
 * ```ts
 * const files = await db.select({ key: aprAttachments.storageKey }).from(aprAttachments).where(inArray(aprAttachments.requestId, ids));
 * ```
 */
export async function listAttachmentStorageKeys(requestIds: string[]): Promise<{ key: string }[]> {
  void requestIds;
  return notConnectedRead("budgets.listAttachmentStorageKeys", []);
}

/**
 * Deletes the history rows (apr_approval_events) of these requests. They hold the requests back (on delete restrict), so they go first.
 *
 * @original budget-delete.ts deleteBudget
 * ```ts
 * await db.delete(aprApprovalEvents).where(inArray(aprApprovalEvents.requestId, ids));
 * ```
 */
export async function deleteApprovalEventsOf(requestIds: string[]): Promise<void> {
  void requestIds;
  return notConnectedWrite("budgets.deleteApprovalEventsOf");
}

/**
 * Deletes the notifications (apr_notifications) about these requests.
 *
 * @original budget-delete.ts deleteBudget
 * ```ts
 * await db.delete(aprNotifications).where(inArray(aprNotifications.requestId, ids));
 * ```
 */
export async function deleteNotificationsOf(requestIds: string[]): Promise<void> {
  void requestIds;
  return notConnectedWrite("budgets.deleteNotificationsOf");
}

/**
 * Deletes the requests themselves (apr_requests); their approval steps, details and attachment rows go with them (cascade).
 *
 * @original budget-delete.ts deleteBudget
 * ```ts
 * await db.delete(aprRequests).where(inArray(aprRequests.id, ids));
 * ```
 */
export async function deleteRequestRows(requestIds: string[]): Promise<void> {
  void requestIds;
  return notConnectedWrite("budgets.deleteRequestRows");
}

/**
 * Deletes the stored files (apr_files, and their slices by cascade) with these ids.
 *
 * @original budget-delete.ts deleteBudget
 * ```ts
 * if (files.length) await db.delete(aprFiles).where(inArray(aprFiles.id, files.map((f) => f.key)));
 * ```
 */
export async function deleteFileRecords(fileIds: string[]): Promise<void> {
  void fileIds;
  return notConnectedWrite("budgets.deleteFileRecords");
}
