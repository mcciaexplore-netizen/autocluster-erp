import "server-only";
import { and, asc, eq, inArray, isNotNull } from "drizzle-orm";
import type { AprWatcher, AprWatcherForm } from "../types";
import { aprCategories, aprWatchers, db } from "./db";

/**
 * Store: the watching rules (apr_watchers): which approval types (and expense categories) a person watches, and whose requests they watch.
 * Used by lib/approvals/watchers.ts.
 *
 * The original reads can fail with Postgres 42P01 / 42703 (table or column missing, migrations 0042/0043/0047 not run) and the service
 * code handles that (notMigrated); that handling is kept in the service.
 */

/** One of this person's rules as watchRules() needs it. */
export type WatchRuleRecord = { form: AprWatcherForm | null; categoryId: string | null; watchedUserId: string | null };

/**
 * This person's rules, by type and by watched user (needs the watched_user_id column of migration 0047).
 *
 * @original watchers.ts watchRules
 * ```ts
 * return await db.select({ form: aprWatchers.formType, categoryId: aprWatchers.category, watchedUserId: aprWatchers.watchedUserId }).from(aprWatchers).where(eq(aprWatchers.userId, userId));
 * ```
 */
export async function listWatchRules(userId: string): Promise<WatchRuleRecord[]> {
  return db
    .select({ form: aprWatchers.formType, categoryId: aprWatchers.category, watchedUserId: aprWatchers.watchedUserId })
    .from(aprWatchers)
    .where(eq(aprWatchers.userId, userId));
}

/**
 * This person's rules by type only (the fallback of watchRules when the watched_user_id column does not exist yet).
 *
 * @original watchers.ts watchRules
 * ```ts
 * // Without 0047 (no watched_user_id column yet): the rules by type, as before.
 * return await db.select({ form: aprWatchers.formType, categoryId: aprWatchers.category }).from(aprWatchers).where(eq(aprWatchers.userId, userId));
 * ```
 */
export async function listWatchRulesByType(userId: string): Promise<{ form: AprWatcherForm | null; categoryId: string | null }[]> {
  return db.select({ form: aprWatchers.formType, categoryId: aprWatchers.category }).from(aprWatchers).where(eq(aprWatchers.userId, userId));
}

/**
 * Everyone with a rule on one approval type: who, and the expense category the rule names (null: all categories).
 *
 * @original watchers.ts watcherIdsFor
 * ```ts
 * rows = await db.select({ userId: aprWatchers.userId, categoryId: aprWatchers.category }).from(aprWatchers).where(eq(aprWatchers.formType, form));
 * ```
 */
export async function listWatchersOfForm(form: AprWatcherForm): Promise<{ userId: string; categoryId: string | null }[]> {
  return db.select({ userId: aprWatchers.userId, categoryId: aprWatchers.category }).from(aprWatchers).where(eq(aprWatchers.formType, form));
}

/**
 * Everyone who watches all the requests one person submits (rules with watched_user_id = that person).
 *
 * @original watchers.ts watcherIdsFor
 * ```ts
 * byUser = (await db.select({ userId: aprWatchers.userId }).from(aprWatchers).where(eq(aprWatchers.watchedUserId, requesterId))).map((r) => r.userId);
 * ```
 */
export async function listWatchersOfRequester(requesterId: string): Promise<{ userId: string }[]> {
  return db.select({ userId: aprWatchers.userId }).from(aprWatchers).where(eq(aprWatchers.watchedUserId, requesterId));
}

/**
 * A person's rules by approval type, oldest first (rows with a form_type), for their page in Administrator > Users. The rows without a
 * form_type are the "watch this person" rules and are filtered out by the caller.
 *
 * @original watchers.ts listRulesOf
 * ```ts
 * rows = await db.select({ id: aprWatchers.id, form: aprWatchers.formType, categoryId: aprWatchers.category }).from(aprWatchers).where(eq(aprWatchers.userId, userId)).orderBy(asc(aprWatchers.createdAt));
 * ```
 */
export async function listRuleRowsOf(userId: string): Promise<{ id: string; form: AprWatcherForm | null; categoryId: string | null }[]> {
  return db
    .select({ id: aprWatchers.id, form: aprWatchers.formType, categoryId: aprWatchers.category })
    .from(aprWatchers)
    .where(eq(aprWatchers.userId, userId))
    .orderBy(asc(aprWatchers.createdAt));
}

/**
 * The names of some categories (apr_categories), for the rules table.
 *
 * @original watchers.ts listRulesOf
 * ```ts
 * (await db.select({ id: aprCategories.id, name: aprCategories.name }).from(aprCategories).where(inArray(aprCategories.id, ids)))
 * ```
 */
export async function listCategoryNames(ids: string[]): Promise<{ id: string; name: string }[]> {
  return db.select({ id: aprCategories.id, name: aprCategories.name }).from(aprCategories).where(inArray(aprCategories.id, ids));
}

/**
 * A person's "watch everything this person submits" rules, oldest first (rows with a watched_user_id; needs migration 0047).
 *
 * @original watchers.ts listRulesOf
 * ```ts
 * userRows = await db.select({ id: aprWatchers.id, watchedUserId: aprWatchers.watchedUserId }).from(aprWatchers).where(and(eq(aprWatchers.userId, userId), isNotNull(aprWatchers.watchedUserId))).orderBy(asc(aprWatchers.createdAt));
 * ```
 */
export async function listUserRuleRowsOf(userId: string): Promise<{ id: string; watchedUserId: string | null }[]> {
  return db
    .select({ id: aprWatchers.id, watchedUserId: aprWatchers.watchedUserId })
    .from(aprWatchers)
    .where(and(eq(aprWatchers.userId, userId), isNotNull(aprWatchers.watchedUserId)))
    .orderBy(asc(aprWatchers.createdAt));
}

/**
 * The active expense categories an Expenditure rule can name, by name.
 *
 * @original watchers.ts watchableCategories
 * ```ts
 * return db.select({ id: aprCategories.id, name: aprCategories.name }).from(aprCategories).where(eq(aprCategories.active, true)).orderBy(asc(aprCategories.name));
 * ```
 */
export async function listActiveCategoryNames(): Promise<{ id: string; name: string }[]> {
  return db.select({ id: aprCategories.id, name: aprCategories.name }).from(aprCategories).where(eq(aprCategories.active, true)).orderBy(asc(aprCategories.name));
}

/**
 * One category's name and whether it is active (null: it does not exist), to check a rule's category.
 *
 * @original watchers.ts addRule
 * ```ts
 * const [c] = await db.select({ name: aprCategories.name, active: aprCategories.active }).from(aprCategories).where(eq(aprCategories.id, category));
 * ```
 */
export async function getCategoryNameAndActive(categoryId: string): Promise<{ name: string; active: boolean } | null> {
  const [c] = await db.select({ name: aprCategories.name, active: aprCategories.active }).from(aprCategories).where(eq(aprCategories.id, categoryId));
  return c ?? null;
}

/**
 * One category's name (null: it does not exist), for the audit line of a removed rule.
 *
 * @original watchers.ts removeRule
 * ```ts
 * db.select({ name: aprCategories.name }).from(aprCategories).where(eq(aprCategories.id, rule.category)).then((r) => r[0]?.name ?? null)
 * ```
 */
export async function getCategoryName(categoryId: string): Promise<string | null> {
  const [c] = await db.select({ name: aprCategories.name }).from(aprCategories).where(eq(aprCategories.id, categoryId));
  return c?.name ?? null;
}

/**
 * Adds a rule. The same rule twice changes nothing (on conflict do nothing: unique apr_watchers_rule_uq on (form_type, user_id,
 * coalesce(category, '')) and apr_watchers_user_rule_uq on (user_id, watched_user_id)); returns the id of the row added, or nothing when
 * the rule already existed. A rule is either an approval type (formType, with category for Expenditure) or a person (watchedUserId, formType null).
 *
 * @original watchers.ts addRule, addUserRule
 * ```ts
 * const added = await db.insert(aprWatchers).values({ formType: form, userId, category, addedById: actor.id }).onConflictDoNothing().returning({ id: aprWatchers.id });
 * // addUserRule:
 * const added = await db.insert(aprWatchers).values({ formType: null, userId, category: null, watchedUserId, addedById: actor.id }).onConflictDoNothing().returning({ id: aprWatchers.id });
 * ```
 */
export async function insertWatcher(
  row: { formType: AprWatcherForm | null; userId: string; category: string | null; watchedUserId?: string | null; addedById: string },
): Promise<{ id: string }[]> {
  return db
    .insert(aprWatchers)
    .values({ formType: row.formType, userId: row.userId, category: row.category, watchedUserId: row.watchedUserId, addedById: row.addedById })
    .onConflictDoNothing()
    .returning({ id: aprWatchers.id });
}

/**
 * Deletes one of a person's rules (it must be theirs) and returns the rule as it was; nothing when there was no such rule.
 *
 * @original watchers.ts removeRule
 * ```ts
 * gone = await db.delete(aprWatchers).where(and(eq(aprWatchers.id, id), eq(aprWatchers.userId, userId))).returning();
 * ```
 */
export async function deleteWatcher(id: string, userId: string): Promise<AprWatcher[]> {
  return db.delete(aprWatchers).where(and(eq(aprWatchers.id, id), eq(aprWatchers.userId, userId))).returning();
}
