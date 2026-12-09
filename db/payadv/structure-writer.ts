/**
 * Departments, branches and designations of a Payment Desk organisation: add, rename, code,
 * reorder, switch on / off. Writers take `DB | Tx`, never import Next.js, throw UserFacingError for
 * anything a person can fix, and every statement is limited to the organisation given.
 */
import { and, asc, eq, ne, sql } from "drizzle-orm";
import type { z } from "zod";
import type { DB, Tx } from "../client";
import { UserFacingError } from "../quote-writer";
import { paBranches, paDepartments, paDesignations, paEmployees } from "../schema-payadv";
import { STRUCTURE_WORDS, structureSchema, type StructureInput, type StructureKind } from "../../lib/payadv/masters/validation";

/** Validates with a zod schema; the first problem becomes a message a person can act on. */
export function parseOrFail<S extends z.ZodType>(schema: S, input: unknown): z.output<S> {
  const r = schema.safeParse(input);
  if (!r.success) throw new UserFacingError(r.error.issues[0]?.message ?? "Please check the details.");
  return r.data;
}

/** The three tables share id, org_id, name, sort_order and is_active; only departments and branches have a code. */
const TABLES = { department: paDepartments, branch: paBranches, designation: paDesignations } as const;
type Common = typeof paBranches;
const tableOf = (kind: StructureKind) => TABLES[kind] as unknown as Common;

const notFound = (kind: StructureKind) => new UserFacingError(`This ${STRUCTURE_WORDS[kind].one} could not be found. Please refresh the page.`);

/** An employee of THIS organisation (a department head must be one). */
export async function assertEmployeeInOrg(db: DB | Tx, orgId: string, employeeId: string, opts: { mustBeActive?: boolean; what?: string } = {}) {
  const [e] = await db.select({ id: paEmployees.id, isActive: paEmployees.isActive }).from(paEmployees).where(and(eq(paEmployees.id, employeeId), eq(paEmployees.orgId, orgId)));
  const what = opts.what ?? "person";
  if (!e) throw new UserFacingError(`This ${what} could not be found in the staff roster. Please choose again.`);
  if (opts.mustBeActive && !e.isActive) throw new UserFacingError(`This ${what} is not active any more. Please choose someone who is.`);
}

export type StructureRow = typeof paDepartments.$inferSelect;

/** Adds (id = null) or changes one department / branch / designation. Returns the saved row. */
export async function saveStructureItem(db: DB | Tx, orgId: string, kind: StructureKind, id: string | null, input: StructureInput): Promise<StructureRow> {
  const v = parseOrFail(structureSchema, input);
  const name = v.name.replace(/\s+/g, " ");
  const w = STRUCTURE_WORDS[kind];
  const t = tableOf(kind);
  const wantsActive = (input as { isActive?: boolean }).isActive;

  return db.transaction(async (tx) => {
    // Serialise changes within one organisation's list, so two people adding at once can't pick the same position.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`pa-structure:${orgId}:${kind}`}))`);
    const clash = await tx
      .select({ id: t.id })
      .from(t)
      .where(and(eq(t.orgId, orgId), sql`lower(${t.name}) = lower(${name})`, id ? ne(t.id, id) : undefined));
    if (clash.length) throw new UserFacingError(`There is already a ${w.one} called "${name}".`);

    let current: StructureRow | undefined;
    if (id) {
      [current] = (await tx.select().from(t).where(and(eq(t.id, id), eq(t.orgId, orgId))).for("update")) as unknown as StructureRow[];
      if (!current) throw notFound(kind);
    }
    if (kind === "department" && v.headEmployeeId && v.headEmployeeId !== current?.headEmployeeId) {
      await assertEmployeeInOrg(tx, orgId, v.headEmployeeId, { mustBeActive: true, what: "head" });
    }
    const isActive = id ? (wantsActive ?? current!.isActive) : v.isActive;

    if (!id) {
      const [{ max }] = await tx.select({ max: sql<number>`coalesce(max(${t.sortOrder}), 0)` }).from(t).where(eq(t.orgId, orgId));
      const values =
        kind === "department"
          ? { orgId, name, code: v.code, headEmployeeId: v.headEmployeeId, sortOrder: Number(max) + 1, isActive }
          : kind === "branch"
            ? { orgId, name, code: v.code, sortOrder: Number(max) + 1, isActive }
            : { orgId, name, sortOrder: Number(max) + 1, isActive };
      const [row] = await tx.insert(TABLES[kind]).values(values as never).returning();
      return row as StructureRow;
    }
    const set =
      kind === "department" ? { name, code: v.code, headEmployeeId: v.headEmployeeId, isActive } : kind === "branch" ? { name, code: v.code, isActive } : { name, isActive };
    const [row] = await tx.update(TABLES[kind]).set(set as never).where(and(eq(t.id, id), eq(t.orgId, orgId))).returning();
    return row as StructureRow;
  });
}

/** Switches one on or off. Things already using it keep it; it is only left out of new choices. */
export async function setStructureActive(db: DB | Tx, orgId: string, kind: StructureKind, id: string, isActive: boolean): Promise<StructureRow> {
  const t = tableOf(kind);
  const [row] = await db.update(TABLES[kind]).set({ isActive } as never).where(and(eq(t.id, id), eq(t.orgId, orgId))).returning();
  if (!row) throw notFound(kind);
  return row as StructureRow;
}

/** Moves one place up or down in the organisation's list. The whole list is renumbered 1, 2, 3... first, so gaps and ties never matter. */
export async function moveStructureItem(db: DB | Tx, orgId: string, kind: StructureKind, id: string, direction: "up" | "down"): Promise<void> {
  const t = tableOf(kind);
  await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`pa-structure:${orgId}:${kind}`}))`);
    const rows = await tx.select({ id: t.id }).from(t).where(eq(t.orgId, orgId)).orderBy(asc(t.sortOrder), asc(t.name), asc(t.id)).for("update");
    const from = rows.findIndex((r) => r.id === id);
    if (from < 0) throw notFound(kind);
    const to = direction === "up" ? from - 1 : from + 1;
    const order = rows.map((r) => r.id);
    if (to >= 0 && to < order.length) [order[from], order[to]] = [order[to], order[from]];
    for (let i = 0; i < order.length; i++) {
      await tx.update(TABLES[kind]).set({ sortOrder: i + 1 } as never).where(and(eq(t.id, order[i]), eq(t.orgId, orgId)));
    }
  });
}
