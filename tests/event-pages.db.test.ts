/**
 * Event pages: the text staff write for an event's page on the website (Events > Page).
 * - saving stores the CLEANED page (no scripts, handlers or unsafe links), keeps formatting, and says what it left out;
 * - the public page and its feed answer only for an event that is on the website and has a page, and never carry anything unclean;
 * - only people who may edit events can save a page; people who may see events can read it in the editor;
 * - a page is replaced, not duplicated; it goes when its event goes; it is too long past the limit;
 * - the existing events feed is exactly as before (no page in it).
 */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createEvent, deleteEvent, setEventWebsite } from "@/db/event-writer";
import { saveEventPage } from "@/db/event-page-writer";
import { ensureDefaultRoles } from "@/db/role-writer";
import * as s from "@/db/schema";
import { buildGrants } from "@/lib/auth/can";
import type { CurrentUser } from "@/lib/auth/current-user";
import { DEFAULT_ROLES } from "@/lib/auth/permissions";
import { MAX_PAGE_HTML } from "@/lib/events/page-html";
import { addDays, todayInIndia } from "@/lib/tickets";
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

const form = (over: Partial<EventFormValues> = {}): EventFormValues => ({ ...EMPTY_EVENT_FORM, title: "Lean Workshop", startDate: addDays(todayInIndia(), 10), ...over });

let userId = "";
const as = (role: string): CurrentUser => {
  const r = DEFAULT_ROLES.find((x) => x.name === role)!;
  const grants = buildGrants([{ scopeOwnDepartments: r.scopeOwnDepartments, permissions: r.permissions as string[] }], { allDepartments: true, departments: [] });
  return { id: userId, authUserId: "t", sessionId: "t", name: `Test ${role}`, email: "t@example.com", mobile: null, teamMemberId: "00000000-0000-4000-8000-0000000000cc", mustChangePassword: false, isDemo: false, allDepartments: true, departments: [], roles: [{ id: 1, name: role }], grants };
};

const PAGE = '<h2 style="text-align: center; color: #00a651">Toyota Production System</h2><p>4<sup>th</sup> module</p><script>alert(1)</script><p onclick="x()">Hello <a href="javascript:alert(2)">link</a></p>';

async function publicPage(slug: string) {
  const { GET } = await import("@/app/api/public/events/[slug]/page/route");
  const res = await GET(new Request("http://localhost/x"), { params: Promise.resolve({ slug }) } as never);
  return { res, body: (await res.json()) as { slug?: string; title?: string; html?: string; updatedAt?: string; error?: string } };
}

describe.skipIf(skip)("event pages", () => {
  beforeAll(async () => {
    await db.transaction(async (tx) => {
      await wipe(tx);
      await loadDemoData(tx, { quiet: true });
    });
    await ensureDefaultRoles(db);
    const [member] = await db.insert(s.teamMembers).values({ name: "Pages Tester" }).returning({ id: s.teamMembers.id });
    [{ id: userId }] = await db.insert(s.appUsers).values({ teamMemberId: member.id, fullName: "Pages Tester", email: "pages-tester@example.com" }).returning({ id: s.appUsers.id });
  }, 180_000);
  afterAll(() => pool.end());

  it("saves a cleaned page, keeps the formatting, says what it left out, and serves it to the website", async () => {
    current = as("Manager");
    const ev = await createEvent(db, form({ title: "Lean Workshop" }), userId);
    const { saveEventPageAction } = await import("@/lib/actions/event-pages");
    const r = await saveEventPageAction(ev.id, "html", PAGE);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.html).toBe('<h2 style="text-align: center; color: #00a651">Toyota Production System</h2><p>4<sup>th</sup> module</p><p>Hello <a>link</a></p>');
    expect(r.data.removed.join(" ")).toMatch(/Scripts were removed/);
    expect(r.data.removed.join(" ")).toMatch(/onclick/);
    expect(r.data.removed.join(" ")).toMatch(/not allowed/);

    // what is stored is what came back
    const [row] = await db.select().from(s.eventPages).where(eq(s.eventPages.eventId, ev.id));
    expect(row).toMatchObject({ mode: "html", html: r.data.html, updatedById: userId });

    // the website reads it by the event's address
    const { res, body } = await publicPage(ev.slug);
    expect(res.status).toBe(200);
    expect(body).toMatchObject({ slug: ev.slug, title: "Lean Workshop", html: r.data.html });
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    expect(res.headers.get("cache-control")).toContain("s-maxage=60");
    expect(body.html).not.toMatch(/script|onclick|javascript:/i);

    // and the staff editor loads it back, with the mode it was written in
    const { getEventPageForEditor } = await import("@/lib/event-pages-data");
    const loaded = await getEventPageForEditor(ev.id);
    expect(loaded?.page).toMatchObject({ mode: "html", html: r.data.html });
    expect(loaded?.preview).toMatchObject({ title: "Lean Workshop", slug: ev.slug });
  });

  it("an event that is hidden from the website, or has no page, answers 404 on the public page", async () => {
    current = as("Manager");
    const hidden = await createEvent(db, form({ title: "Board review", showOnWebsite: false }), userId);
    const none = await createEvent(db, form({ title: "No page yet" }), userId);
    const empty = await createEvent(db, form({ title: "Blank page" }), userId);
    const { saveEventPageAction } = await import("@/lib/actions/event-pages");
    expect((await saveEventPageAction(hidden.id, "visual", "<p>Secret plans</p>")).ok).toBe(true);
    expect((await saveEventPageAction(empty.id, "visual", "<p><br></p>")).ok).toBe(true);
    for (const e of [hidden, none, empty]) {
      const { res, body } = await publicPage(e.slug);
      expect(res.status, e.slug).toBe(404);
      expect(JSON.stringify(body), e.slug).not.toContain("Secret plans");
    }
    // switching the event on puts its page on the website; off takes it away again
    await setEventWebsite(db, hidden.id, true);
    expect((await publicPage(hidden.slug)).body.html).toBe("<p>Secret plans</p>");
    await setEventWebsite(db, hidden.id, false);
    expect((await publicPage(hidden.slug)).res.status).toBe(404);
    // the public page itself, as a function: nothing for a hidden event, "" html for a blank page
    const { publicEventPage } = await import("@/lib/event-pages-data");
    expect(await publicEventPage(hidden.slug)).toBeNull();
    expect((await publicEventPage(empty.slug))?.html).toBe("");
    expect(await publicEventPage("no-such-event")).toBeNull();
    expect(await publicEventPage("../../etc/passwd")).toBeNull();
  });

  it("saving again replaces the page (one row per event) and remembers the editor used", async () => {
    current = as("Admin");
    const ev = await createEvent(db, form({ title: "Replace me" }), userId);
    const { saveEventPageAction } = await import("@/lib/actions/event-pages");
    expect((await saveEventPageAction(ev.id, "visual", "<p>First</p>")).ok).toBe(true);
    expect((await saveEventPageAction(ev.id, "html", "<p>Second</p>")).ok).toBe(true);
    const rows = await db.select().from(s.eventPages).where(eq(s.eventPages.eventId, ev.id));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ mode: "html", html: "<p>Second</p>" });
    expect((await publicPage(ev.slug)).body.html).toBe("<p>Second</p>");
    const log = (await db.select().from(s.activityLog).where(eq(s.activityLog.area, "Events"))).map((l) => l.summary);
    expect(log).toContain("Edited the page of event Replace me");
  });

  it("only people who may edit events can save a page; people who may see events can open it", async () => {
    const ev = await createEvent(db, form({ title: "Permissions" }), userId);
    const { saveEventPageAction } = await import("@/lib/actions/event-pages");
    for (const role of ["Sales", "Accounts", "Planner", "Operator", "Store", "Viewer"]) {
      current = as(role);
      const r = await saveEventPageAction(ev.id, "visual", `<p>By ${role}</p>`);
      expect(r.ok, role).toBe(false);
      expect((r as { message: string }).message, role).toMatch(/^You don't have permission to/);
    }
    expect(await db.select().from(s.eventPages).where(eq(s.eventPages.eventId, ev.id))).toHaveLength(0);
    const { getEventPageForEditor } = await import("@/lib/event-pages-data");
    current = as("Viewer");
    expect((await getEventPageForEditor(ev.id))?.event.title).toBe("Permissions");
    current = { ...as("Viewer"), grants: {} };
    await expect(getEventPageForEditor(ev.id)).rejects.toMatchObject({ digest: "NEXT_HTTP_ERROR_FALLBACK;403" });
  });

  it("refuses a page that is too long, a bad mode or a missing event, and stores nothing", async () => {
    current = as("Admin");
    const ev = await createEvent(db, form({ title: "Limits" }), userId);
    const { saveEventPageAction } = await import("@/lib/actions/event-pages");
    const long = await saveEventPageAction(ev.id, "visual", "<p>" + "x".repeat(MAX_PAGE_HTML) + "</p>");
    expect(long).toMatchObject({ ok: false, message: expect.stringContaining("too long") });
    expect(await saveEventPageAction(ev.id, "wysiwyg" as never, "<p>x</p>")).toMatchObject({ ok: false });
    expect(await saveEventPageAction("not-an-id", "visual", "<p>x</p>")).toMatchObject({ ok: false });
    expect(await saveEventPageAction("00000000-0000-4000-8000-000000000000", "visual", "<p>x</p>")).toMatchObject({ ok: false, message: expect.stringContaining("could not be found") });
    expect(await db.select().from(s.eventPages).where(eq(s.eventPages.eventId, ev.id))).toHaveLength(0);
  });

  it("the writer cleans by itself, so nothing unclean reaches the database whoever calls it", async () => {
    const ev = await createEvent(db, form({ title: "Direct write" }), userId);
    const r = await saveEventPage(db, ev.id, { mode: "html", html: '<img src="x" onerror="alert(1)"><svg onload="alert(2)"></svg><iframe src="https://evil.example"></iframe><style>*{display:none}</style><p>ok</p>' }, userId);
    expect(r.html).toBe('<img src="x" alt=""><p>ok</p>');
    const [row] = await db.select().from(s.eventPages).where(eq(s.eventPages.eventId, ev.id));
    expect(row.html).toBe('<img src="x" alt=""><p>ok</p>');
  });

  it("a page goes when its event goes, and the existing events feed does not carry pages", async () => {
    current = as("Admin");
    const ev = await createEvent(db, form({ title: "Goes away" }), userId);
    const { saveEventPageAction } = await import("@/lib/actions/event-pages");
    expect((await saveEventPageAction(ev.id, "visual", "<p>Bye</p>")).ok).toBe(true);
    // the list feed and the one-event feed are unchanged: no page text, no page fields
    const { GET: list } = await import("@/app/api/public/events/route");
    const text = await (await list(new Request("http://localhost/api/public/events?when=all"))).text();
    expect(text).not.toContain("Bye");
    expect(text).not.toMatch(/"html"|pageHtml/);
    const { GET: one } = await import("@/app/api/public/events/[slug]/route");
    const detail = await (await one(new Request("http://localhost/x"), { params: Promise.resolve({ slug: ev.slug }) } as never)).text();
    expect(detail).not.toContain("Bye");
    await deleteEvent(db, ev.id);
    expect(await db.select().from(s.eventPages).where(eq(s.eventPages.eventId, ev.id))).toHaveLength(0);
    expect((await publicPage(ev.slug)).res.status).toBe(404);
  });

  it("answers any website on the page feed: CORS on the preflight and on errors", async () => {
    const { OPTIONS } = await import("@/app/api/public/events/[slug]/page/route");
    const pre = OPTIONS();
    expect(pre.status).toBe(204);
    expect(pre.headers.get("access-control-allow-origin")).toBe("*");
    const missing = await publicPage("no-such-event");
    expect(missing.res.status).toBe(404);
    expect(missing.res.headers.get("access-control-allow-origin")).toBe("*");
    expect(missing.res.headers.get("cache-control")).toBe("no-store");
  });
});
