/**
 * After an ERP list, user or supplier (or a Payment Desk vendor) changes: bring Payment Desk, Approvals and HR Studio in line, after the
 * response is sent. Never throws.
 */
import "server-only";
import { after } from "next/server";
import { db } from "@/db";
import { syncHrDirectory } from "@/lib/hrstudio/erp-directory";
import { syncApprovalsLists } from "./approvals-sync";
import { syncPaymentDeskLists } from "./sync";

export async function syncSharedListsNow(): Promise<void> {
  try {
    await syncPaymentDeskLists(db);
  } catch (error) {
    console.error("Shared lists: could not bring Payment Desk in line", error);
  }
  try {
    await syncApprovalsLists(db);
  } catch (error) {
    console.error("Shared lists: could not bring Approvals in line", error);
  }
  await syncHrDirectory();
}

export function syncSharedListsAfter(): void {
  runAfter();
}

/** Outside a request (a script or a test) there is nothing to run after: skipped. */
function runAfter() {
  try {
    after(syncSharedListsNow);
  } catch {
    // not inside a request
  }
}

const SOON_MS = 60 * 1000;
const globalForLists = globalThis as unknown as { __sharedListsAt?: number };

/** At most once a minute per server: for pages that show the shared lists (Payment Desk), in case something changed elsewhere. */
export function syncSharedListsSoon(): void {
  const now = Date.now();
  if (globalForLists.__sharedListsAt && now - globalForLists.__sharedListsAt < SOON_MS) return;
  globalForLists.__sharedListsAt = now;
  runAfter();
}
