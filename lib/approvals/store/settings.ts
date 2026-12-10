import "server-only";
import type { AprSetting } from "../types";
import { notConnectedRead, notConnectedWrite } from "./not-connected";

/**
 * Store: the module's settings (table `apr_settings` in the original App Hub: one row per key, the value kept as text).
 * Used by lib/approvals/settings.ts. Every function is NOT CONNECTED (see not-connected.ts): reads answer "nothing stored", which makes
 * getSettings() return the defaults (as the original does until an admin saves a value); writes are refused with a 503.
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
  return notConnectedRead<AprSetting[]>("settings.listSettings", []);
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
  void key;
  void value;
  return notConnectedWrite("settings.upsertSetting");
}
