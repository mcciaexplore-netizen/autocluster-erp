import "server-only";
import { and, asc, eq, sql } from "drizzle-orm";
import type { AprBranch, AprCategory, AprDepartment, AprHrCategory, AprPublication, AprPublicationType } from "../types";
import {
  aprBranches, aprCategories, aprDepartments, aprExpenditureDetails, aprHrCategories, aprPublicationTypes, aprPublications, db,
} from "./db";

/**
 * Store: the admin-managed lists behind the form dropdowns (categories, HR categories, departments, branches, publication types and
 * publications), read from and written to the apr_* tables (apr_categories, apr_hr_categories, apr_departments, apr_branches,
 * apr_publication_types, apr_publications).
 * Used by lib/approvals/masters.ts and lib/approvals/departments.ts.
 */

/** The lists that share one column shape (id, name, active, sort): one set of queries serves them all (`SIMPLE` in the original masters.ts). */
export type SimpleMasterKind = "hr-categories" | "branches" | "publication-types" | "departments";
export type SimpleMasterRow = AprHrCategory | AprBranch | AprPublicationType | AprDepartment;

/** `SIMPLE` in the original masters.ts. The four tables share the columns used here (apr_departments / apr_branches also carry erp_code /
 * erp_id, which these queries neither read nor write), so one table type serves them all. */
const SIMPLE = {
  "hr-categories": aprHrCategories,
  branches: aprBranches,
  "publication-types": aprPublicationTypes,
  departments: aprDepartments,
} as const;
const simpleTable = (kind: SimpleMasterKind) => SIMPLE[kind] as unknown as typeof aprHrCategories;
/** The columns of a simple-shape row (the declared row type, nothing more). */
const simpleCols = (t: typeof aprHrCategories) => ({ id: t.id, name: t.name, active: t.active, sort: t.sort, createdAt: t.createdAt });
const departmentCols = {
  id: aprDepartments.id, name: aprDepartments.name, active: aprDepartments.active, sort: aprDepartments.sort, createdAt: aprDepartments.createdAt,
};

/* ---------------------------------------------------------------- reads of the lists */

/**
 * All categories (apr_categories), or the active ones only, in order: sort, then name.
 *
 * @original masters.ts listMaster
 * ```ts
 * const rows = await db.select().from(aprCategories).where(includeInactive ? undefined : eq(aprCategories.active, true)).orderBy(asc(aprCategories.sort), asc(aprCategories.name));
 * ```
 */
export async function listCategoryRows(includeInactive: boolean): Promise<AprCategory[]> {
  return db
    .select()
    .from(aprCategories)
    .where(includeInactive ? undefined : eq(aprCategories.active, true))
    .orderBy(asc(aprCategories.sort), asc(aprCategories.name));
}

/**
 * All publications (apr_publications), or the active ones only, in order of name.
 *
 * @original masters.ts listMaster
 * ```ts
 * const rows = await db.select().from(aprPublications).where(includeInactive ? undefined : eq(aprPublications.active, true)).orderBy(asc(aprPublications.name));
 * ```
 */
export async function listPublicationRows(includeInactive: boolean): Promise<AprPublication[]> {
  return db
    .select()
    .from(aprPublications)
    .where(includeInactive ? undefined : eq(aprPublications.active, true))
    .orderBy(asc(aprPublications.name));
}

/**
 * One of the four lists of the simple shape (apr_hr_categories, apr_branches, apr_publication_types, apr_departments), all or the active ones
 * only, in order: sort, then name.
 *
 * @original masters.ts listMaster (with SIMPLE = { "hr-categories": aprHrCategories, branches: aprBranches, "publication-types": aprPublicationTypes, departments: aprDepartments })
 * ```ts
 * const t = SIMPLE[kind];
 * const rows = await db.select().from(t).where(includeInactive ? undefined : eq(t.active, true)).orderBy(asc(t.sort), asc(t.name));
 * ```
 */
export async function listSimpleMasterRows(kind: SimpleMasterKind, includeInactive: boolean): Promise<SimpleMasterRow[]> {
  const t = simpleTable(kind);
  return db.select(simpleCols(t)).from(t).where(includeInactive ? undefined : eq(t.active, true)).orderBy(asc(t.sort), asc(t.name));
}

/* ---------------------------------------------------------------- creating items */

/**
 * Adds a category; the row is returned as stored.
 *
 * @original masters.ts createMaster
 * ```ts
 * const [r] = await db
 *   .insert(aprCategories)
 *   .values({ name: input.name, sort: input.sort ?? 0, aliases: input.aliases ?? [], duplicateGroup: input.duplicateGroup || null })
 *   .returning();
 * ```
 */
export async function insertCategory(input: { name: string; sort: number; aliases: string[]; duplicateGroup: string | null }): Promise<AprCategory> {
  const [r] = await db
    .insert(aprCategories)
    .values({ name: input.name, sort: input.sort ?? 0, aliases: input.aliases ?? [], duplicateGroup: input.duplicateGroup || null })
    .returning();
  return r;
}

/**
 * Looks a publication type up by id (null: it does not exist). Read before adding a publication.
 *
 * @original masters.ts createMaster
 * ```ts
 * const [type] = await db.select({ id: aprPublicationTypes.id }).from(aprPublicationTypes).where(eq(aprPublicationTypes.id, input.publicationTypeId));
 * ```
 */
export async function findPublicationTypeId(id: string): Promise<{ id: string } | null> {
  const [type] = await db.select({ id: aprPublicationTypes.id }).from(aprPublicationTypes).where(eq(aprPublicationTypes.id, id));
  return type ?? null;
}

/**
 * Adds a publication under a publication type; the row is returned as stored.
 *
 * @original masters.ts createMaster
 * ```ts
 * const [r] = await db.insert(aprPublications).values({ name: input.name, publicationTypeId: input.publicationTypeId }).returning();
 * ```
 */
export async function insertPublication(input: { name: string; publicationTypeId: string }): Promise<AprPublication> {
  const [r] = await db.insert(aprPublications).values({ name: input.name, publicationTypeId: input.publicationTypeId }).returning();
  return r;
}

/**
 * Adds an item to one of the lists of the simple shape; the row is returned as stored.
 *
 * @original masters.ts createMaster
 * ```ts
 * const [r] = await db.insert(SIMPLE[kind]).values({ name: input.name, sort: input.sort ?? 0 }).returning();
 * ```
 */
export async function insertSimpleMaster(kind: SimpleMasterKind, input: { name: string; sort: number }): Promise<SimpleMasterRow> {
  const t = simpleTable(kind);
  const [r] = await db.insert(t).values({ name: input.name, sort: input.sort ?? 0 }).returning(simpleCols(t));
  return r;
}

/* ---------------------------------------------------------------- changing items */

/**
 * Changes a category and returns it as stored. A field left out (undefined) is not touched (Drizzle skips undefined values in `set`).
 *
 * @original masters.ts updateMaster
 * ```ts
 * const [r] = await db
 *   .update(aprCategories)
 *   .set({ name: patch.name, active: patch.active, sort: patch.sort, aliases: patch.aliases, duplicateGroup: patch.duplicateGroup })
 *   .where(eq(aprCategories.id, id))
 *   .returning();
 * ```
 */
export async function updateCategory(
  id: string, patch: Partial<{ name: string; active: boolean; sort: number; aliases: string[]; duplicateGroup: string | null }>,
): Promise<AprCategory> {
  const [r] = await db
    .update(aprCategories)
    .set({ name: patch.name, active: patch.active, sort: patch.sort, aliases: patch.aliases, duplicateGroup: patch.duplicateGroup })
    .where(eq(aprCategories.id, id))
    .returning();
  return r;
}

/**
 * Changes a publication and returns it as stored. A field left out (undefined) is not touched.
 *
 * @original masters.ts updateMaster
 * ```ts
 * const [r] = await db.update(aprPublications).set({ name: patch.name, active: patch.active }).where(eq(aprPublications.id, id)).returning();
 * ```
 */
export async function updatePublication(id: string, patch: Partial<{ name: string; active: boolean }>): Promise<AprPublication> {
  const [r] = await db.update(aprPublications).set({ name: patch.name, active: patch.active }).where(eq(aprPublications.id, id)).returning();
  return r;
}

/**
 * Changes an item of one of the lists of the simple shape and returns it as stored. A field left out (undefined) is not touched.
 *
 * @original masters.ts updateMaster
 * ```ts
 * const t = SIMPLE[kind];
 * const [r] = await db.update(t).set({ name: patch.name, active: patch.active, sort: patch.sort }).where(eq(t.id, id)).returning();
 * ```
 */
export async function updateSimpleMaster(
  kind: SimpleMasterKind, id: string, patch: Partial<{ name: string; active: boolean; sort: number }>,
): Promise<SimpleMasterRow> {
  const t = simpleTable(kind);
  const [r] = await db.update(t).set({ name: patch.name, active: patch.active, sort: patch.sort }).where(eq(t.id, id)).returning(simpleCols(t));
  return r;
}

/* ---------------------------------------------------------------- merging categories */

/**
 * One category by id (null: it does not exist).
 *
 * @original masters.ts mergeCategories
 * ```ts
 * const [source] = await db.select().from(aprCategories).where(eq(aprCategories.id, sourceId));
 * const [target] = await db.select().from(aprCategories).where(eq(aprCategories.id, targetId));
 * // ... and, after the merge:
 * const [after] = await db.select().from(aprCategories).where(eq(aprCategories.id, targetId));
 * ```
 */
export async function getCategory(id: string): Promise<AprCategory | null> {
  const [r] = await db.select().from(aprCategories).where(eq(aprCategories.id, id));
  return r ?? null;
}

/**
 * Moves every expenditure request of one category to another (apr_expenditure_details.category_id). Part of a merge; safe to repeat.
 *
 * @original masters.ts mergeCategories
 * ```ts
 * await db.update(aprExpenditureDetails).set({ categoryId: targetId }).where(eq(aprExpenditureDetails.categoryId, sourceId));
 * ```
 */
export async function repointExpenditureCategory(sourceId: string, targetId: string): Promise<void> {
  await db.update(aprExpenditureDetails).set({ categoryId: targetId }).where(eq(aprExpenditureDetails.categoryId, sourceId));
}

/**
 * Sets a category's aliases (the whole list). Part of a merge: the target takes the source's name and aliases.
 *
 * @original masters.ts mergeCategories
 * ```ts
 * await db.update(aprCategories).set({ aliases }).where(eq(aprCategories.id, targetId));
 * ```
 */
export async function setCategoryAliases(id: string, aliases: string[]): Promise<void> {
  await db.update(aprCategories).set({ aliases }).where(eq(aprCategories.id, id));
}

/**
 * Deactivates the merged (source) category, points it at the target and clears its duplicate group. Part of a merge.
 *
 * @original masters.ts mergeCategories
 * ```ts
 * await db.update(aprCategories).set({ active: false, mergedIntoId: targetId, duplicateGroup: null }).where(eq(aprCategories.id, sourceId));
 * ```
 */
export async function markCategoryMerged(sourceId: string, targetId: string): Promise<void> {
  await db.update(aprCategories).set({ active: false, mergedIntoId: targetId, duplicateGroup: null }).where(eq(aprCategories.id, sourceId));
}

/**
 * The ids of the active categories left in a duplicate group. A group with one member left is no longer a duplicate.
 *
 * @original masters.ts mergeCategories
 * ```ts
 * const left = await db.select({ id: aprCategories.id }).from(aprCategories).where(and(eq(aprCategories.duplicateGroup, source.duplicateGroup), eq(aprCategories.active, true)));
 * ```
 */
export async function listActiveCategoryIdsInGroup(group: string): Promise<{ id: string }[]> {
  return db
    .select({ id: aprCategories.id })
    .from(aprCategories)
    .where(and(eq(aprCategories.duplicateGroup, group), eq(aprCategories.active, true)));
}

/**
 * Clears the duplicate group of every category in it (the group has a single member left).
 *
 * @original masters.ts mergeCategories
 * ```ts
 * await db.update(aprCategories).set({ duplicateGroup: null }).where(eq(aprCategories.duplicateGroup, source.duplicateGroup));
 * ```
 */
export async function clearDuplicateGroup(group: string): Promise<void> {
  await db.update(aprCategories).set({ duplicateGroup: null }).where(eq(aprCategories.duplicateGroup, group));
}

/* ---------------------------------------------------------------- the Budget form's departments (apr_departments) */

/**
 * The Approval System's own active departments, id and name. The original catches Postgres 42P01 (table missing) in the caller.
 *
 * @original departments.ts departmentOptions
 * ```ts
 * db.select({ id: aprDepartments.id, name: aprDepartments.name }).from(aprDepartments).where(eq(aprDepartments.active, true))
 * ```
 */
export async function listActiveOwnDepartments(): Promise<{ id: string; name: string }[]> {
  return db.select({ id: aprDepartments.id, name: aprDepartments.name }).from(aprDepartments).where(eq(aprDepartments.active, true));
}

/**
 * One of the Approval System's own departments by id (null: none).
 *
 * @original departments.ts resolveDepartment
 * ```ts
 * const [d] = await db.select().from(aprDepartments).where(eq(aprDepartments.id, value));
 * ```
 */
export async function getOwnDepartment(id: string): Promise<AprDepartment | null> {
  const [d] = await db.select(departmentCols).from(aprDepartments).where(eq(aprDepartments.id, id));
  return d ?? null;
}

/**
 * One of the Approval System's own departments by name, active or not: the match is on the name in lower case, `key` being the name already
 * trimmed, single-spaced and lower-cased by the caller (the same name, in any capitals or spacing, is never added twice).
 *
 * @original departments.ts addDepartmentNow
 * ```ts
 * const findOwn = async () => (await db.select().from(aprDepartments).where(sql`lower(${aprDepartments.name}) = ${key(name)}`))[0];
 * ```
 */
export async function findOwnDepartmentByKey(key: string): Promise<AprDepartment | null> {
  const [d] = await db.select(departmentCols).from(aprDepartments).where(sql`lower(${aprDepartments.name}) = ${key}`);
  return d ?? null;
}

/**
 * Brings a retired department back (active = true).
 *
 * @original departments.ts addDepartmentNow
 * ```ts
 * await db.update(aprDepartments).set({ active: true }).where(eq(aprDepartments.id, own.id));
 * ```
 */
export async function reactivateDepartment(id: string): Promise<void> {
  await db.update(aprDepartments).set({ active: true }).where(eq(aprDepartments.id, id));
}

/**
 * Adds a department typed into the Budget form; the row is returned as stored. If the insert fails, the caller looks the name up again
 * (someone may have added the same name at the same moment) before giving up.
 *
 * @original departments.ts addDepartmentNow
 * ```ts
 * const [row] = await db.insert(aprDepartments).values({ name }).returning();
 * ```
 */
export async function insertDepartment(name: string): Promise<AprDepartment> {
  const [row] = await db.insert(aprDepartments).values({ name }).returning(departmentCols);
  return row;
}
