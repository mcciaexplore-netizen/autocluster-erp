/**
 * The staff roster (employees) and the Recommending Authorities of a Payment Desk organisation, and
 * which authorities apply to which employee. Writers take `DB | Tx`, never import Next.js, throw
 * UserFacingError for anything a person can fix, and every statement is limited to the organisation
 * given: an id that comes from the browser is only used together with `orgId`.
 *
 * Switching off a staff member or an authority that open requests still depend on follows the
 * original's warn-then-confirm rule: without `force` it throws DeactivationWarning (the screen asks
 * "Deactivate anyway?"), with `force: true` it goes ahead.
 */
import { and, asc, count, eq, inArray, ne, or, sql } from "drizzle-orm";
import type { DB, Tx } from "../client";
import { UserFacingError } from "../quote-writer";
import { paAuthorities, paBranches, paDepartments, paDesignations, paEmployeeAuthorities, paEmployees, paOrgMembers, paRefundRequests, paRefundReviews, paRequests } from "../schema-payadv";
import { IN_PROGRESS_STATUS, inProgressWarning } from "../../lib/payadv/masters/deactivation";
import { authoritySchema, staffSchema, type AuthorityInput, type StaffInput } from "../../lib/payadv/masters/validation";
import { assertEmployeeInOrg, parseOrFail } from "./structure-writer";

export type PaEmployeeRow = typeof paEmployees.$inferSelect;
export type PaAuthorityRow = typeof paAuthorities.$inferSelect;

/** Thrown instead of switching something off while open requests depend on it. The caller may repeat the call with `force`. */
export class DeactivationWarning extends UserFacingError {
  inProgressCount: number;
  constructor(message: string, inProgressCount: number) {
    super(message);
    this.inProgressCount = inProgressCount;
  }
}

export interface SaveOptions {
  /** The person confirmed "Deactivate anyway?". */
  force?: boolean;
}

// ---------------------------------------------------------------------------------------------
// Deactivation safety (ported from the original lib/advice/deactivation-safety.ts)
// ---------------------------------------------------------------------------------------------

/**
 * Requests still in progress that depend on a staff member: those they submitted. The original could
 * only match on the typed name (a best-effort, case-insensitive match); here it also matches the
 * request's email and the person's sign-in when they are linked to this employee.
 */
export async function countInProgressForEmployee(db: DB | Tx, orgId: string, employee: { id: string; fullName: string; email: string | null }): Promise<number> {
  const byName = sql`lower(trim(${paRequests.submittedByName})) = lower(trim(${employee.fullName}))`;
  const byEmail = employee.email ? sql`lower(trim(${paRequests.submittedByEmail})) = lower(trim(${employee.email}))` : undefined;
  const byMember = sql`${paRequests.submittedByMemberId} in (select ${paOrgMembers.id} from ${paOrgMembers} where ${paOrgMembers.orgId} = ${orgId} and ${paOrgMembers.employeeId} = ${employee.id})`;
  const [row] = await db
    .select({ count: count() })
    .from(paRequests)
    .where(and(eq(paRequests.orgId, orgId), eq(paRequests.status, IN_PROGRESS_STATUS), or(byName, byEmail, byMember)));
  return row?.count ?? 0;
}

/**
 * Requests still in progress that depend on an authority: those waiting on it (status SUBMITTED), plus
 * refunds addressed to it that it has not decided yet (the original did not count refunds).
 */
export async function countInProgressForAuthority(db: DB | Tx, orgId: string, authorityId: string): Promise<number> {
  const [advice] = await db
    .select({ count: count() })
    .from(paRequests)
    .where(and(eq(paRequests.orgId, orgId), eq(paRequests.recommendingAuthorityId, authorityId), eq(paRequests.status, IN_PROGRESS_STATUS)));
  const [refunds] = await db
    .select({ count: count() })
    .from(paRefundRequests)
    .where(and(eq(paRefundRequests.orgId, orgId), eq(paRefundRequests.authorityId, authorityId), sql`not exists (select 1 from ${paRefundReviews} where ${paRefundReviews.refundId} = ${paRefundRequests.id})`));
  return (advice?.count ?? 0) + (refunds?.count ?? 0);
}

// ---------------------------------------------------------------------------------------------
// Staff
// ---------------------------------------------------------------------------------------------

const employeeNotFound = () => new UserFacingError("This staff member could not be found. Please refresh the page.");
const authorityNotFound = () => new UserFacingError("This authority could not be found. Please refresh the page.");

/** Checks that a department / branch / designation belongs to this organisation and, when newly chosen, is still switched on. */
async function assertListed(
  db: DB | Tx,
  orgId: string,
  kind: "department" | "branch" | "designation",
  id: string | null,
  keep: string | null | undefined,
) {
  if (!id) return;
  const t = kind === "department" ? paDepartments : kind === "branch" ? paBranches : paDesignations;
  const [row] = await db.select({ isActive: t.isActive }).from(t).where(and(eq(t.id, id), eq(t.orgId, orgId)));
  if (!row) throw new UserFacingError(`Please choose the ${kind} from the list.`);
  if (!row.isActive && id !== keep) throw new UserFacingError(`This ${kind} is switched off. Please choose another one, or switch it on first.`);
}

/** Walks up from `managerId`; true if it reaches `employeeId` (they would end up reporting to each other). */
async function reportsUpTo(db: DB | Tx, orgId: string, managerId: string, employeeId: string): Promise<boolean> {
  let at: string | null = managerId;
  for (let i = 0; at && i < 500; i++) {
    if (at === employeeId) return true;
    const [row] = await db.select({ next: paEmployees.reportingManagerId }).from(paEmployees).where(and(eq(paEmployees.id, at), eq(paEmployees.orgId, orgId)));
    at = row?.next ?? null;
  }
  return false;
}

/**
 * Adds (id = null) or changes an employee, with department, branch, designation, reporting manager
 * and up to two Recommending Authorities in order (the first is pre-selected on the request form,
 * two = a choice; the original rule). The authorities are replaced as a whole, like the original.
 */
export async function saveEmployee(db: DB | Tx, orgId: string, id: string | null, input: StaffInput, opts: SaveOptions = {}): Promise<PaEmployeeRow> {
  const v = parseOrFail(staffSchema, input);
  const fullName = v.fullName.replace(/\s+/g, " ");
  const wantsActive = (input as { isActive?: boolean }).isActive;

  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`pa-staff:${orgId}`}))`);
    let current: PaEmployeeRow | undefined;
    if (id) {
      [current] = await tx.select().from(paEmployees).where(and(eq(paEmployees.id, id), eq(paEmployees.orgId, orgId))).for("update");
      if (!current) throw employeeNotFound();
    }
    const isActive = id ? (wantsActive ?? current!.isActive) : v.isActive;

    await assertListed(tx, orgId, "department", v.departmentId, current?.departmentId);
    await assertListed(tx, orgId, "branch", v.branchId, current?.branchId);
    await assertListed(tx, orgId, "designation", v.designationId, current?.designationId);
    if (v.reportingManagerId) {
      if (id && v.reportingManagerId === id) throw new UserFacingError("A person can't be their own reporting manager.");
      await assertEmployeeInOrg(tx, orgId, v.reportingManagerId, { mustBeActive: v.reportingManagerId !== current?.reportingManagerId, what: "reporting manager" });
      if (id && (await reportsUpTo(tx, orgId, v.reportingManagerId, id))) throw new UserFacingError("That person already reports to this one, so they can't be the reporting manager.");
    }

    // The authorities: normalised to 1, 2 (a second without a first becomes the first).
    const authorityIds = [v.firstAuthorityId, v.secondAuthorityId].filter((a): a is string => !!a);
    if (authorityIds.length) {
      const already = new Set(id ? (await tx.select({ a: paEmployeeAuthorities.authorityId }).from(paEmployeeAuthorities).where(and(eq(paEmployeeAuthorities.employeeId, id), eq(paEmployeeAuthorities.orgId, orgId)))).map((r) => r.a) : []);
      const found = await tx.select({ id: paAuthorities.id, isActive: paAuthorities.isActive }).from(paAuthorities).where(and(eq(paAuthorities.orgId, orgId), inArray(paAuthorities.id, authorityIds)));
      for (const a of authorityIds) {
        const row = found.find((f) => f.id === a);
        if (!row) throw new UserFacingError("Please choose the Recommending Authority from the list.");
        if (!row.isActive && !already.has(a)) throw new UserFacingError("This Recommending Authority is switched off. Please choose another one.");
      }
    }

    if (current && current.isActive && !isActive && !opts.force) {
      const n = await countInProgressForEmployee(tx, orgId, { id: current.id, fullName: current.fullName, email: current.email });
      if (n > 0) throw new DeactivationWarning(inProgressWarning("staff", n), n);
    }

    const values = { fullName, email: v.email, departmentId: v.departmentId, branchId: v.branchId, designationId: v.designationId, reportingManagerId: v.reportingManagerId, isActive };
    let row: PaEmployeeRow;
    if (id) {
      [row] = await tx.update(paEmployees).set({ ...values, updatedAt: new Date() }).where(and(eq(paEmployees.id, id), eq(paEmployees.orgId, orgId))).returning();
      await tx.delete(paEmployeeAuthorities).where(and(eq(paEmployeeAuthorities.employeeId, id), eq(paEmployeeAuthorities.orgId, orgId)));
    } else {
      [row] = await tx.insert(paEmployees).values({ orgId, ...values }).returning();
    }
    if (authorityIds.length) {
      await tx.insert(paEmployeeAuthorities).values(authorityIds.map((authorityId, i) => ({ orgId, employeeId: row.id, authorityId, sortOrder: i + 1 })));
    }
    return row;
  });
}

/** The quick Activate / Deactivate on the list (does not touch the person's authorities). */
export async function setEmployeeActive(db: DB | Tx, orgId: string, id: string, isActive: boolean, opts: SaveOptions = {}): Promise<PaEmployeeRow> {
  return db.transaction(async (tx) => {
    const [current] = await tx.select().from(paEmployees).where(and(eq(paEmployees.id, id), eq(paEmployees.orgId, orgId))).for("update");
    if (!current) throw employeeNotFound();
    if (current.isActive && !isActive && !opts.force) {
      const n = await countInProgressForEmployee(tx, orgId, { id: current.id, fullName: current.fullName, email: current.email });
      if (n > 0) throw new DeactivationWarning(inProgressWarning("staff", n), n);
    }
    const [row] = await tx.update(paEmployees).set({ isActive, updatedAt: new Date() }).where(and(eq(paEmployees.id, id), eq(paEmployees.orgId, orgId))).returning();
    return row;
  });
}

/** The authorities an employee has, in order (sort_order 1 first). */
export async function getEmployeeAuthorities(db: DB | Tx, orgId: string, employeeId: string) {
  return db
    .select({ authorityId: paEmployeeAuthorities.authorityId, sortOrder: paEmployeeAuthorities.sortOrder })
    .from(paEmployeeAuthorities)
    .where(and(eq(paEmployeeAuthorities.employeeId, employeeId), eq(paEmployeeAuthorities.orgId, orgId)))
    .orderBy(asc(paEmployeeAuthorities.sortOrder));
}

// ---------------------------------------------------------------------------------------------
// Recommending Authorities
// ---------------------------------------------------------------------------------------------

/** Adds (id = null) or changes a Recommending Authority. */
export async function saveAuthority(db: DB | Tx, orgId: string, id: string | null, input: AuthorityInput, opts: SaveOptions = {}): Promise<PaAuthorityRow> {
  const v = parseOrFail(authoritySchema, input);
  const name = v.name.replace(/\s+/g, " ");
  const wantsActive = (input as { isActive?: boolean }).isActive;

  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`pa-authorities:${orgId}`}))`);
    const clash = await tx
      .select({ id: paAuthorities.id })
      .from(paAuthorities)
      .where(and(eq(paAuthorities.orgId, orgId), sql`lower(${paAuthorities.name}) = lower(${name})`, id ? ne(paAuthorities.id, id) : undefined));
    if (clash.length) throw new UserFacingError(`There is already a Recommending Authority called "${name}".`);

    let current: PaAuthorityRow | undefined;
    if (id) {
      [current] = await tx.select().from(paAuthorities).where(and(eq(paAuthorities.id, id), eq(paAuthorities.orgId, orgId))).for("update");
      if (!current) throw authorityNotFound();
    }
    const isActive = id ? (wantsActive ?? current!.isActive) : v.isActive;
    if (v.employeeId) await assertEmployeeInOrg(tx, orgId, v.employeeId, { mustBeActive: v.employeeId !== current?.employeeId, what: "staff member" });

    if (current && current.isActive && !isActive && !opts.force) {
      const n = await countInProgressForAuthority(tx, orgId, current.id);
      if (n > 0) throw new DeactivationWarning(inProgressWarning("authority", n), n);
    }

    const values = { name, email: v.email, employeeId: v.employeeId, isExecutive: v.isExecutive, isActive };
    if (id) {
      const [row] = await tx.update(paAuthorities).set(values).where(and(eq(paAuthorities.id, id), eq(paAuthorities.orgId, orgId))).returning();
      return row;
    }
    const [row] = await tx.insert(paAuthorities).values({ orgId, ...values }).returning();
    return row;
  });
}

export async function setAuthorityActive(db: DB | Tx, orgId: string, id: string, isActive: boolean, opts: SaveOptions = {}): Promise<PaAuthorityRow> {
  return db.transaction(async (tx) => {
    const [current] = await tx.select().from(paAuthorities).where(and(eq(paAuthorities.id, id), eq(paAuthorities.orgId, orgId))).for("update");
    if (!current) throw authorityNotFound();
    if (current.isActive && !isActive && !opts.force) {
      const n = await countInProgressForAuthority(tx, orgId, current.id);
      if (n > 0) throw new DeactivationWarning(inProgressWarning("authority", n), n);
    }
    const [row] = await tx.update(paAuthorities).set({ isActive }).where(and(eq(paAuthorities.id, id), eq(paAuthorities.orgId, orgId))).returning();
    return row;
  });
}
