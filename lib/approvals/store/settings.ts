import "server-only";
import type { AprSetting } from "../types";
import { aprSettings, db } from "./db";

/**
 * Store: the module's settings (table `apr_settings`: one row per key, the value kept as text).
 * Used by lib/approvals/settings.ts. A key with no row takes its default (as the original does until an admin saves a value).
 */

/**
 * Every saved setting row (key and text value).
 *
 * @original lib/approvals/settings.ts, getSettings():
 * ```ts
 * const rows = await db.select().from(aprSettings);
 * ```
 */
export async function listSettings(): Promise<AprSetting[]> {
  return db.select().from(aprSettings);
}

/**
 * Saves one setting: inserts the key, or updates its value and `updatedAt` when the key already exists (upsert on the unique key).
 *
 * @original lib/approvals/settings.ts, saveSettings():
 * ```ts
 * await db
 *   .insert(aprSettings)
 *   .values({ key: KEYS[k], value: String(input[k]) })
 *   .onConflictDoUpdate({ target: aprSettings.key, set: { value: String(input[k]), updatedAt: new Date() } });
 * ```
 */
export async function upsertSetting(key: string, value: string): Promise<void> {
  await db.insert(aprSettings).values({ key, value }).onConflictDoUpdate({ target: aprSettings.key, set: { value, updatedAt: new Date() } });
}
