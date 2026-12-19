/**
 * Events: registered in the ERP, shown on the main website's Events page by themselves.
 * - an event registered in the ERP is in the public feed straight away; one switched off for the website never is;
 * - upcoming / past / cancelled show as they should, a cancelled event stays on the page marked cancelled;
 * - only people with "events.edit" can register, change, cancel, hide or delete (the permission matrix checks every role);
 * - the website address of an event (slug) is unique and does not change when the name does;
 * - the feed answers any website (CORS) and reads nothing but the website's events.
 */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createEvent, deleteEvent, setEventStatus, setEventWebsite, updateEvent } from "@/db/event-writer";
import { ensureDefaultRoles } from "@/db/role-writer";
import * as s from "@/db/schema";
import { buildGrants } from "@/lib/auth/can";
import type { CurrentUser } from "@/lib/auth/current-user";
import { DEFAULT_ROLES } from "@/lib/auth/permissions";
import { todayInIndia, addDays } from "@/lib/tickets";
import { EMPTY_EVENT_FORM, type EventFormValues } from "@/lib/validation/events";
import { loadDemoData, wipe } from "@/scripts/demo-data";
import { testDb } from "./helpers";

const skip = !!process.env.SKIP_DB_TESTS;
const { db, pool } = testDb();

let current: CurrentUser | null = null;
vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: async () => current }));
vi.mock("@/db", () => ({ db }));
vi.mock("next/server", () => ({ connection: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));

const today = () => todayInIndia();
const form = (over: Partial<EventFormValues> = {}): EventFormValues => ({ ...EMPTY_EVENT_FORM, title: "Design Expo", startDate: addDays(today(), 10), ...over });

let userId = "";
const as = (role: string): CurrentUser => {
  const r = DEFAULT_ROLES.find((x) => x.name === role)!;
  const grants = buildGrants([{ scopeOwnDepartments: r.scopeOwnDepartments, permissions: r.permissions as string[] }], { allDepartments: true, departments: [] });
  return { id: userId, authUserId: "t", sessionId: "t", name: `Test ${role}`, email: "t@example.com", mobile: null, teamMemberId: "00000000-0000-4000-8000-0000000000bb", mustChangePassword: false, isDemo: false, allDepartments: true, departments: [], roles: [{ id: 1, name: role }], grants };
};

async function feed(query = "") {
  const { GET } = await import("@/app/api/public/events/route");
  const res = await GET(new Request(`http://localhost/api/public/events${query}`));
  return { res, body: (await res.json()) as { events: { title: string; slug: string; status: string; timing: string }[]; count: number } };
}

describe.skipIf(skip)("events", () => {
  beforeAll(async () => {
    await db.transaction(async (tx) => {
      await wipe(tx);
      await loadDemoData(tx, { quiet: true });
    });
    await ensureDefaultRoles(db);
    // A real person to register events as (events.created_by_id points at app_users).
    const [member] = await db.insert(s.teamMembers).values({ name: "Events Tester" }).returning({ id: s.teamMembers.id });
    [{ id: userId }] = await db.insert(s.appUsers).values({ teamMemberId: member.id, fullName: "Events Tester", email: "events-tester@example.com" }).returning({ id: s.appUsers.id });
  }, 180_000);
  afterAll(() => pool.end());

  it("an event registered in the ERP is in the public feed straight away, with ready-to-show dates", async () => {
    current = as("Manager");
    const { saveEventAction } = await import("@/lib/actions/events");
    const r = await saveEventAction(null, form({ title: "Design Expo 2027", category: "Exhibition", startDate: addDays(today(), 10), endDate: addDays(today(), 12), startTime: "10:00", endTime: "17:00", venue: "Exhibition Centre", registrationUrl: "https://example.com/register" }));
    expect(r.ok).toBe(true);
    const { res, body } = await feed();
    expect(res.status).toBe(200);
    expect(body.events.map((e) => e.title)).toContain("Design Expo 2027");
    const e = body.events.find((x) => x.title === "Design Expo 2027")!;
    expect(e).toMatchObject({ status: "scheduled", timing: "upcoming", category: "Exhibition", timeLabel: "10:00 am – 5:00 pm", placeLabel: "Exhibition Centre", registrationUrl: "https://example.com/register" });
    // And it is the event, by its address.
    const { GET } = await import("@/app/api/public/events/[slug]/route");
    const one = await GET(new Request("http://localhost/x"), { params: Promise.resolve({ slug: e.slug }) } as never);
    expect(one.status).toBe(200);
    expect(((await one.json()) as { event: { title: string } }).event.title).toBe("Design Expo 2027");
  });

  it("an event switched off for the website is never in the feed, whatever it is asked", async () => {
    current = as("Manager");
    const { saveEventAction } = await import("@/lib/actions/events");
    const hidden = await saveEventAction(null, form({ title: "Board review", showOnWebsite: false }));
    expect(hidden.ok).toBe(true);
    for (const q of ["", "?when=all", "?when=past", "?category=Meeting&when=all", "?limit=500&when=all"]) {
      const { body } = await feed(q);
      expect(body.events.map((e) => e.title), q).not.toContain("Board review");
    }
    const [row] = await db.select().from(s.events).where(eq(s.events.title, "Board review"));
    const { GET } = await import("@/app/api/public/events/[slug]/route");
    expect((await GET(new Request("http://localhost/x"), { params: Promise.resolve({ slug: row.slug }) } as never)).status).toBe(404);
    // Switching it on puts it there, off takes it away again.
    const { setEventWebsiteAction } = await import("@/lib/actions/events");
    expect((await setEventWebsiteAction(row.id, true)).ok).toBe(true);
    expect((await feed()).body.events.map((e) => e.title)).toContain("Board review");
    expect((await setEventWebsiteAction(row.id, false)).ok).toBe(true);
    expect((await feed()).body.events.map((e) => e.title)).not.toContain("Board review");
  });

  it("with Events switched off (Settings > Modules) the feed, an event, its page, its poster and the widget all answer 404", async () => {
    current = as("Manager");
    const { saveEventAction } = await import("@/lib/actions/events");
    expect((await saveEventAction(null, form({ title: "Switched-off check" }))).ok).toBe(true);
    const [row] = await db.select().from(s.events).where(eq(s.events.title, "Switched-off check"));
    const params = { params: Promise.resolve({ slug: row.slug }) } as never;
    const one = await import("@/app/api/public/events/[slug]/route");
    const page = await import("@/app/api/public/events/[slug]/page/route");
    const poster = await import("@/app/api/public/events/[slug]/poster/route");
    const widget = await import("@/app/api/public/events-widget/route");
    const list = await import("@/app/api/public/events/route");
    expect((await one.GET(new Request("http://localhost/x"), params)).status).toBe(200);
    expect((await widget.GET()).status).toBe(200);
    await db.update(s.settings).set({ disabledModules: ["events"] }).where(eq(s.settings.id, 1));
    try {
      expect((await list.GET(new Request("http://localhost/api/public/events?when=all"))).status).toBe(404);
      expect((await one.GET(new Request("http://localhost/x"), params)).status).toBe(404);
      expect((await page.GET(new Request("http://localhost/x"), params)).status).toBe(404);
      expect((await poster.GET(new Request("http://localhost/x"), params)).status).toBe(404);
      expect((await widget.GET()).status).toBe(404);
    } finally {
      await db.update(s.settings).set({ disabledModules: [] }).where(eq(s.settings.id, 1));
    }
    expect((await one.GET(new Request("http://localhost/x"), params)).status).toBe(200);
  });

  it("upcoming, going on today and past are told apart; a cancelled event stays, marked cancelled", async () => {
    await createEvent(db, form({ title: "Last month's open house", startDate: addDays(today(), -30) }), userId);
    await createEvent(db, form({ title: "Three-day fair", startDate: addDays(today(), -1), endDate: addDays(today(), 1) }), userId);
    const cancelled = await createEvent(db, form({ title: "CNC workshop", startDate: addDays(today(), 20) }), userId);
    await setEventStatus(db, cancelled.id, "CANCELLED");

    const upcoming = (await feed()).body.events;
    expect(upcoming.map((e) => e.title)).not.toContain("Last month's open house");
    expect(upcoming.find((e) => e.title === "Three-day fair")?.timing).toBe("today");
    expect(upcoming.find((e) => e.title === "CNC workshop")?.status).toBe("cancelled");
    // soonest first
    const dates = upcoming.map((e) => e.title);
    expect(dates.indexOf("Three-day fair")).toBeLessThan(dates.indexOf("Design Expo 2027"));

    const past = (await feed("?when=past")).body.events;
    expect(past.map((e) => e.title)).toEqual(["Last month's open house"]);
    expect(past[0].timing).toBe("past");

    expect((await feed("?when=all")).body.count).toBeGreaterThanOrEqual(4);
    expect((await feed("?limit=1")).body.events).toHaveLength(1);
    // The type filter matches the whole word only: a % is not a wildcard.
    expect((await feed("?category=%25")).body.events).toHaveLength(0);
    expect((await feed("?category=exhibition")).body.events.map((e) => e.title)).toEqual(["Design Expo 2027"]);

    // Reinstated: scheduled again.
    await setEventStatus(db, cancelled.id, "SCHEDULED");
    expect((await feed()).body.events.find((e) => e.title === "CNC workshop")?.status).toBe("scheduled");
  });

  it("gives every event its own website address and keeps it when the name changes", async () => {
    const a = await createEvent(db, form({ title: "Same name", startDate: "2031-05-01" }), userId);
    const b = await createEvent(db, form({ title: "Same name", startDate: "2031-05-01" }), userId);
    expect(a.slug).toBe("same-name-2031-05-01");
    expect(b.slug).toBe("same-name-2031-05-01-2");
    const changed = await updateEvent(db, a.id, form({ title: "A better name", startDate: "2031-06-01" }));
    expect(changed.slug).toBe(a.slug);
    const [row] = await db.select().from(s.events).where(eq(s.events.id, a.id));
    expect(row).toMatchObject({ title: "A better name", startDate: "2031-06-01", endDate: "2031-06-01" });
  });

  it("keeps the fee and a poster picture uploaded with the event, and serves the picture to the website", async () => {
    const png = Buffer.from("89504e470d0a1a0a0000000d4948445200000001000000010806000000", "hex");
    const day = addDays(today(), 40);
    const a = await createEvent(db, form({ title: "Poster fair", startDate: day, feeKind: "paid", feeAmount: "4000" }), userId, { kind: "set", contentType: "image/png", data: png.toString("base64") });
    let [row] = await db.select().from(s.events).where(eq(s.events.id, a.id));
    expect(row.price).toBe(4000);
    expect(row.posterUrl).toMatch(new RegExp(`^/api/public/events/${a.slug}/poster\\?v=\\d+$`));

    // The feed gives a full address for it, with the fee as a label; the picture is served to anyone.
    const { body } = await feed();
    const inFeed = body.events.find((e) => e.slug === a.slug) as unknown as { posterUrl: string; priceLabel: string; cardDate: string };
    expect(inFeed.posterUrl).toBe(`http://localhost${row.posterUrl}`);
    expect(inFeed.priceLabel).toBe("₹4000");
    const { GET } = await import("@/app/api/public/events/[slug]/poster/route");
    const res = await GET(new Request("http://localhost/x"), { params: Promise.resolve({ slug: a.slug }) } as never);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(Buffer.from(await res.arrayBuffer()).equals(png)).toBe(true);

    // Saving the event again without touching the picture keeps it (even though the form's link box is empty).
    await updateEvent(db, a.id, form({ title: "Poster fair", startDate: day, feeKind: "free" }));
    [row] = await db.select().from(s.events).where(eq(s.events.id, a.id));
    expect(row.price).toBe(0);
    expect(row.posterUrl).toContain("/poster?v=");
    expect(await db.select().from(s.eventPosters).where(eq(s.eventPosters.eventId, a.id))).toHaveLength(1);

    // A typed link replaces the uploaded picture (and drops it).
    await updateEvent(db, a.id, form({ title: "Poster fair", startDate: day, posterUrl: "https://example.com/p.jpg" }));
    [row] = await db.select().from(s.events).where(eq(s.events.id, a.id));
    expect(row.posterUrl).toBe("https://example.com/p.jpg");
    expect(row.price).toBeNull();
    expect(await db.select().from(s.eventPosters).where(eq(s.eventPosters.eventId, a.id))).toHaveLength(0);

    // Upload again, then remove it: no poster at all.
    await updateEvent(db, a.id, form({ title: "Poster fair", startDate: day }), { kind: "set", contentType: "image/png", data: png.toString("base64") });
    await updateEvent(db, a.id, form({ title: "Poster fair", startDate: day }), { kind: "remove" });
    [row] = await db.select().from(s.events).where(eq(s.events.id, a.id));
    expect(row.posterUrl).toBeNull();
    expect(await db.select().from(s.eventPosters).where(eq(s.eventPosters.eventId, a.id))).toHaveLength(0);
    const gone = await GET(new Request("http://localhost/x"), { params: Promise.resolve({ slug: a.slug }) } as never);
    expect(gone.status).toBe(404);

    // A hidden event's uploaded picture is not served; deleting the event takes the picture with it.
    const b = await createEvent(db, form({ title: "Hidden poster", startDate: day, showOnWebsite: false }), userId, { kind: "set", contentType: "image/png", data: png.toString("base64") });
    expect((await GET(new Request("http://localhost/x"), { params: Promise.resolve({ slug: b.slug }) } as never)).status).toBe(404);
    await deleteEvent(db, b.id);
    expect(await db.select().from(s.eventPosters).where(eq(s.eventPosters.eventId, b.id))).toHaveLength(0);
  });

  it("refuses a poster that is not a real picture and saves nothing", async () => {
    current = as("Admin");
    const { saveEventAction } = await import("@/lib/actions/events");
    const before = (await db.select().from(s.events)).length;
    const r = await saveEventAction(null, form({ title: "Bad poster" }), "data:image/png;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+");
    expect(r).toMatchObject({ ok: false, message: expect.stringContaining("not a real") });
    expect((await db.select().from(s.events)).length).toBe(before);
  });

  it("two events saved at the same moment both get an address", async () => {
    const made = await Promise.all([1, 2, 3].map(() => createEvent(db, form({ title: "Rush", startDate: "2032-01-01" }), userId)));
    expect(new Set(made.map((m) => m.slug)).size).toBe(3);
  });

  it("only people who may edit events can register, change, hide, cancel or delete; everyone can see", async () => {
    const actions = await import("@/lib/actions/events");
    const [any] = await db.select().from(s.events).limit(1);
    for (const role of ["Sales", "Accounts", "Planner", "Operator", "Store", "Viewer"]) {
      current = as(role);
      for (const r of [await actions.saveEventAction(null, form({ title: `By ${role}` })), await actions.setEventWebsiteAction(any.id, false), await actions.setEventCancelledAction(any.id, true), await actions.deleteEventAction(any.id)]) {
        expect(r.ok, role).toBe(false);
        expect((r as { message: string }).message, role).toMatch(/^You don't have permission to/);
      }
    }
    expect(await db.select().from(s.events).where(eq(s.events.title, "By Sales"))).toHaveLength(0);
    // The list (staff side) is open to every role that sees events, and refuses a role that does not have the permission.
    const { listEvents } = await import("@/lib/events-data");
    current = as("Viewer");
    expect((await listEvents("all", "")).rows.length).toBeGreaterThan(0);
    current = { ...as("Viewer"), grants: {} };
    await expect(listEvents("all", "")).rejects.toMatchObject({ digest: "NEXT_HTTP_ERROR_FALLBACK;403" });
  });

  it("refuses a bad form with a plain message and registers nothing", async () => {
    current = as("Admin");
    const { saveEventAction } = await import("@/lib/actions/events");
    const before = (await db.select().from(s.events)).length;
    const bad = await saveEventAction(null, form({ title: "ab" }));
    expect(bad).toMatchObject({ ok: false });
    expect((await saveEventAction(null, form({ endDate: addDays(today(), 1) }))).ok).toBe(false);
    expect((await saveEventAction(null, form({ registrationUrl: "javascript:alert(1)" }))).ok).toBe(false);
    expect((await db.select().from(s.events)).length).toBe(before);
    // Changing or deleting one that is gone says so.
    const gone = await saveEventAction("00000000-0000-4000-8000-000000000000", form());
    expect(gone).toMatchObject({ ok: false, message: expect.stringContaining("could not be found") });
  });

  it("deleting an event takes it off the website; the Activity log records what was done", async () => {
    current = as("Admin");
    const { saveEventAction, deleteEventAction } = await import("@/lib/actions/events");
    const made = await saveEventAction(null, form({ title: "Short-lived", startDate: "2033-01-01" }));
    expect(made.ok).toBe(true);
    const id = (made as { data: { id: string } }).data.id;
    expect((await feed("?when=all")).body.events.map((e) => e.title)).toContain("Short-lived");
    expect((await deleteEventAction(id)).ok).toBe(true);
    expect((await feed("?when=all")).body.events.map((e) => e.title)).not.toContain("Short-lived");
    const log = (await db.select().from(s.activityLog).where(eq(s.activityLog.area, "Events"))).map((l) => l.summary);
    expect(log.some((x) => x.startsWith("Registered event Short-lived"))).toBe(true);
    expect(log).toContain("Deleted event Short-lived");
  });

  it("answers any website: CORS on the feed, on the preflight and on errors; cached for a minute", async () => {
    const { res } = await feed();
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    expect(res.headers.get("cache-control")).toContain("s-maxage=60");
    const { OPTIONS } = await import("@/app/api/public/events/route");
    const pre = OPTIONS();
    expect(pre.status).toBe(204);
    expect(pre.headers.get("access-control-allow-origin")).toBe("*");
    const { GET } = await import("@/app/api/public/events/[slug]/route");
    const missing = await GET(new Request("http://localhost/x"), { params: Promise.resolve({ slug: "no-such-event" }) } as never);
    expect(missing.status).toBe(404);
    expect(missing.headers.get("access-control-allow-origin")).toBe("*");
  });

  it("the feed carries nothing internal", async () => {
    const { body } = await feed("?when=all");
    for (const e of body.events) for (const k of ["showOnWebsite", "createdById", "createdAt", "updatedAt"]) expect(Object.keys(e), k).not.toContain(k);
    // setEventWebsite / deleteEvent on something missing say so (used by the actions above).
    await expect(setEventWebsite(db, "00000000-0000-4000-8000-000000000000", true)).rejects.toThrow(/could not be found/);
    await expect(deleteEvent(db, "00000000-0000-4000-8000-000000000000")).rejects.toThrow(/could not be found/);
  });
});
