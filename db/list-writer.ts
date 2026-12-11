/**
 * Shared lists (Settings > Lists): the ERP's departments, branches and designations, the single source for every module
 * (Payment Desk, HR Studio, Approvals). Add, rename, switch on / off, move up / down. Never deleted: things already using an item
 * keep it; a switched-off item is only left out of new choices.
 * Writers take `DB | Tx`, never import Next.js, and throw UserFacingError for anything a person can fix.
 */
import { and, asc, eq, ne, sql } from "drizzle-orm";
import type { DB, Tx } from "./client";
import { UserFacingError } from "./quote-writer";
import { branches, departments, designations } from "./schema";

export type ListKind = "department" | "branch" | "designation";
export const LIST_WORDS: Record<ListKind, { one: string; many: string }> = {
  department: { one: "department", many: "departments" },
  branch: { one: "branch", many: "branches" },
  designation: { one: "designation", many: "designations" },
};

export interface ListItemInput {
  name: string;
  /** Departments: a short code (new ones only; it never changes). Branches: an optional code. */
  code?: string | null;
  isActive?: boolean;
  /** Departments only: a lab department (offers tests and services; shown in the lab screens). */
  isLab?: boolean;
}

const cleanName = (name: string, kind: ListKind) => {
  const n = name.trim().replace(/\s+/g, " ");
  if (n.length < 2) throw new UserFacingError(`Please enter the ${LIST_WORDS[kind].one}'s name.`);
  if (n.length > 80) throw new UserFacingError("Keep the name under 80 characters.");
  return n;
};

/** Adds (key = null) or changes one item. Departments are keyed by code, the others by id. Returns the key. */
export async function saveListItem(db: DB, kind: ListKind, key: string | null, input: ListItemInput): Promise<string> {
  const name = cleanName(input.name, kind);
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`erp-list:${kind}`}))`);
    if (kind === "department") {
      const clash = await tx.select({ code: departments.code }).from(departments).where(and(sql`lower(${departments.name}) = lower(${name})`, key ? ne(departments.code, key) : undefined));
      if (clash.length) throw new UserFacingError(`There is already a department called "${name}".`);
      if (key) {
        const [row] = await tx
          .update(departments)
          .set({ name, ...(input.isActive === undefined ? {} : { isActive: input.isActive }), ...(input.isLab === undefined ? {} : { isLab: input.isLab }) })
          .where(eq(departments.code, key))
          .returning();
        if (!row) throw new UserFacingError("This department could not be found. Please refresh the page.");
        return row.code;
      }
      const code = (input.code ?? "").trim().toUpperCase();
      if (!/^[A-Z][A-Z0-9]{1,9}$/.test(code)) throw new UserFacingError("Give the department a short code: 2 to 10 letters or digits, starting with a letter, e.g. HR.");
      const [taken] = await tx.select({ code: departments.code }).from(departments).where(eq(departments.code, code));
      if (taken) throw new UserFacingError(`The code ${code} is already used. Please choose another.`);
      const [{ max }] = await tx.select({ max: sql<number>`coalesce(max(${departments.sortOrder}), 0)` }).from(departments);
      await tx.insert(departments).values({ code, name, description: "", sortOrder: Number(max) + 1, isActive: input.isActive ?? true, isLab: input.isLab ?? false });
      return code;
    }
    const t = kind === "branch" ? branches : designations;
    const clash = await tx.select({ id: t.id }).from(t).where(and(sql`lower(${t.name}) = lower(${name})`, key ? ne(t.id, key) : undefined));
    if (clash.length) throw new UserFacingError(`There is already a ${LIST_WORDS[kind].one} called "${name}".`);
    const code = kind === "branch" ? (input.code ?? "").trim().toUpperCase() || null : undefined;
    if (code && !/^[A-Z0-9-]{1,10}$/.test(code)) throw new UserFacingError("The branch code: up to 10 letters, digits or dashes, e.g. PUNE.");
    if (key) {
      const [row] = await tx
        .update(t)
        .set({ name, ...(kind === "branch" ? { code } : {}), ...(input.isActive === undefined ? {} : { isActive: input.isActive }) } as never)
        .where(eq(t.id, key))
        .returning({ id: t.id });
      if (!row) throw new UserFacingError(`This ${LIST_WORDS[kind].one} could not be found. Please refresh the page.`);
      return row.id;
    }
    const [{ max }] = await tx.select({ max: sql<number>`coalesce(max(${t.sortOrder}), 0)` }).from(t);
    const [row] = await tx
      .insert(t)
      .values({ name, ...(kind === "branch" ? { code } : {}), sortOrder: Number(max) + 1, isActive: input.isActive ?? true } as never)
      .returning({ id: t.id });
    return row.id;
  });
}

/** Moves one place up or down. The whole list is renumbered 1, 2, 3... so gaps and ties never matter. */
export async function moveListItem(db: DB | Tx, kind: ListKind, key: string, direction: "up" | "down"): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`erp-list:${kind}`}))`);
    const rows =
      kind === "department"
        ? (await tx.select({ key: departments.code }).from(departments).orderBy(asc(departments.sortOrder), asc(departments.name)))
        : await (async () => {
            const t = kind === "branch" ? branches : designations;
            return tx.select({ key: t.id }).from(t).orderBy(asc(t.sortOrder), asc(t.name));
          })();
    const order = rows.map((r) => r.key);
    const from = order.indexOf(key);
    if (from < 0) throw new UserFacingError("This item could not be found. Please refresh the page.");
    const to = direction === "up" ? from - 1 : from + 1;
    if (to < 0 || to >= order.length) return;
    [order[from], order[to]] = [order[to], order[from]];
    for (let i = 0; i < order.length; i++) {
      if (kind === "department") await tx.update(departments).set({ sortOrder: i + 1 }).where(eq(departments.code, order[i]));
      else await tx.update(kind === "branch" ? branches : designations).set({ sortOrder: i + 1 }).where(eq((kind === "branch" ? branches : designations).id, order[i]));
    }
  });
}

export interface SharedLists {
  departments: { key: string; name: string; code: string; isActive: boolean; isLab: boolean }[];
  branches: { key: string; name: string; code: string | null; isActive: boolean }[];
  designations: { key: string; name: string; code: null; isActive: boolean }[];
}

export async function readSharedLists(db: DB | Tx): Promise<SharedLists> {
  const [d, b, g] = await Promise.all([
    db.select().from(departments).orderBy(asc(departments.sortOrder), asc(departments.name)),
    db.select().from(branches).orderBy(asc(branches.sortOrder), asc(branches.name)),
    db.select().from(designations).orderBy(asc(designations.sortOrder), asc(designations.name)),
  ]);
  return {
    departments: d.map((x) => ({ key: x.code, name: x.name, code: x.code, isActive: x.isActive, isLab: x.isLab })),
    branches: b.map((x) => ({ key: x.id, name: x.name, code: x.code, isActive: x.isActive })),
    designations: g.map((x) => ({ key: x.id, name: x.name, code: null, isActive: x.isActive })),
  };
}
