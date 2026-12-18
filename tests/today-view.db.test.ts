/**
 * Home "Today's activities" and the due-today / overdue numbers: everyone sees only tasks assigned to
 * them; Admin and Manager (who may change the pipeline stages) can switch to everyone's, and the
 * choice is kept per person.
 */
import { and, eq, isNull, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import * as s from "@/db/schema";
import { buildGrants } from "@/lib/auth/can";
import type { CurrentUser } from "@/lib/auth/current-user";
import { DEFAULT_ROLES } from "@/lib/auth/permissions";
import { loadDemoData, wipe } from "@/scripts/demo-data";
import { testDb } from "./helpers";

const skip = !!process.env.SKIP_DB_TESTS;
const { db, pool } = testDb();

let current: CurrentUser | null = null;
vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: async () => current }));
vi.mock("@/db", () => ({ db }));
vi.mock("next/server", () => ({ connection: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));

const ROLE_OF: Record<string, string> = { "Pooja Bhide": "Venue manager", "Demo Admin": "Admin" }; // anyone else: Sales
const people = new Map<string, CurrentUser>();

/** A person as the app sees them signed in: a real user row (the switch is saved on it), with their default role. */
async function as(name: string): Promise<CurrentUser> {
  if (people.has(name)) return people.get(name)!;
  // A demo team member keeps their own tasks; the others are new people.
  let [tm] = await db.select().from(s.teamMembers).where(eq(s.teamMembers.name, name));
  tm ??= (await db.insert(s.teamMembers).values({ name, sortOrder: 50 }).returning())[0];
  let [u] = await db.select().from(s.appUsers).where(eq(s.appUsers.teamMemberId, tm.id));
  u ??= (await db.insert(s.appUsers).values({ teamMemberId: tm.id, fullName: name, canSignIn: true, allDepartments: true }).returning())[0];
  const role = DEFAULT_ROLES.find((r) => r.name === (ROLE_OF[name] ?? "Sales"))!;
  const p: CurrentUser = {
    id: u.id,
    authUserId: "test",
    sessionId: "test",
    name,
    email: "",
    mobile: null,
    teamMemberId: tm.id,
    mustChangePassword: false,
    isDemo: false,
    allDepartments: true,
    departments: [],
    roles: [],
    grants: buildGrants([{ scopeOwnDepartments: role.scopeOwnDepartments, permissions: role.permissions as string[] }], { allDepartments: true, departments: [] }),
  };
  people.set(name, p);
  return p;
}

const today = sql`(now() at time zone 'Asia/Kolkata')::date`;
async function openTasks(memberId?: string) {
  const rows = await db
    .select({ due: s.crmActivities.dueDate, isToday: sql<boolean>`${s.crmActivities.dueDate} = ${today}` })
    .from(s.crmActivities)
    .innerJoin(s.leads, and(eq(s.leads.id, s.crmActivities.leadId), isNull(s.leads.deletedAt)))
    .where(and(isNull(s.crmActivities.doneAt), sql`${s.crmActivities.dueDate} <= ${today}`, memberId ? eq(s.crmActivities.assignedTo, memberId) : undefined));
  return { all: rows.length, dueToday: rows.filter((r) => r.isToday).length, overdue: rows.filter((r) => !r.isToday).length };
}

describe.skipIf(skip)("Today's activities: mine or everyone's (database)", () => {
  beforeAll(async () => {
    await db.transaction(async (tx) => {
      await wipe(tx);
      await loadDemoData(tx, { quiet: true, orders: { blobFolder: "local" }, crm: true });
    });
  }, 120_000);
  afterAll(() => pool.end());

  it("by default a person sees only tasks assigned to them, and the numbers match", async () => {
    const { getTodaysActivities, getCrmHomeStats, getTodayView } = await import("@/lib/crm-data");
    current = await as("Pooja Bhide"); // Venue manager: may see every enquiry
    const everyone = await openTasks();
    expect(everyone.all).toBeGreaterThan(0); // the demo has tasks due, none of them Pooja's
    expect(await getTodayView()).toEqual({ canSwitch: false, everyone: false });
    const mine = await openTasks(current.teamMemberId);
    expect((await getTodaysActivities()).length).toBe(mine.all);
    expect(await getCrmHomeStats()).toMatchObject({ dueToday: mine.dueToday, overdue: mine.overdue });

    // A demo team member with tasks due sees exactly their own.
    const [owner] = await db
      .select({ name: s.teamMembers.name })
      .from(s.crmActivities)
      .innerJoin(s.teamMembers, eq(s.teamMembers.id, s.crmActivities.assignedTo))
      .where(and(isNull(s.crmActivities.doneAt), sql`${s.crmActivities.dueDate} <= ${today}`))
      .limit(1);
    current = await as(owner.name);
    const nehas = await openTasks(current.teamMemberId);
    expect(nehas.all).toBeGreaterThan(0);
    const items = await getTodaysActivities();
    expect(items.length).toBe(nehas.all);
    expect(items.every((a) => a.assignedTo === current!.teamMemberId)).toBe(true);
  });

  it("Admin and Manager switch to Everyone; the choice is kept for that person only", async () => {
    const { getTodaysActivities, getCrmHomeStats, getTodayView } = await import("@/lib/crm-data");
    const { setTodayViewAction } = await import("@/lib/actions/crm");
    const everyone = await openTasks();

    current = await as("Demo Admin");
    expect(await getTodayView()).toEqual({ canSwitch: true, everyone: false });
    const adminMine = await openTasks(current.teamMemberId);
    expect((await getTodaysActivities()).length).toBe(adminMine.all);

    expect(await setTodayViewAction("EVERYONE")).toEqual({ ok: true });
    expect(await getTodayView()).toEqual({ canSwitch: true, everyone: true });
    expect((await getTodaysActivities()).length).toBe(everyone.all);
    expect(await getCrmHomeStats()).toMatchObject({ dueToday: everyone.dueToday, overdue: everyone.overdue });
    const [saved] = await db.select({ v: s.appUsers.todayView }).from(s.appUsers).where(eq(s.appUsers.id, current.id));
    expect(saved.v).toBe("EVERYONE");

    // Someone else's view is unchanged, and a person without the switch can't change theirs.
    current = await as("Pooja Bhide");
    expect(await getTodayView()).toEqual({ canSwitch: false, everyone: false });
    expect((await setTodayViewAction("EVERYONE")).ok).toBe(false);

    current = await as("Demo Admin");
    expect(await setTodayViewAction("MINE")).toEqual({ ok: true });
    expect((await getTodaysActivities()).length).toBe(adminMine.all);
  });
});
