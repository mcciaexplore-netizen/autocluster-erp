/**
 * Phase 9: job openings. Add (draft or published), change, publish, take off, retire; the website
 * reads only published ones, in order, through the signed API; only openings.manage can change them.
 */
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as s from "@/db/schema";
import { publishedOpenings, saveOpening, setOpeningStatus } from "@/db/openings-writer";
import { DEFAULT_ROLES } from "@/lib/auth/permissions";
import { handlePublicRequest, ok } from "@/lib/public-api/server";
import { signedHeaders } from "@/lib/public-api/signing";
import { freshDemoData } from "./helpers";
import { db, pool } from "./shared-db";

const skip = !!process.env.SKIP_DB_TESTS;
vi.mock("@/db", async () => ({ db: (await import("./shared-db")).db }));
afterAll(() => pool.end());

const KEY = { keyId: "website-test", secret: "z".repeat(48) };
const get = (path: string, key = KEY) =>
  new Request(`http://erp.test${path}`, { method: "GET", headers: signedHeaders(key.keyId, key.secret, { method: "GET", path, timestamp: Math.floor(Date.now() / 1000), visitorIp: "10.9.0.1", idempotencyKey: "", body: "" }) });
const base = { qualification: "ITI", experience: "2 years", summary: "Runs the wire EDM machine and keeps its log.", vacancies: 1 };

describe.skipIf(skip)("Job openings (database)", () => {
  beforeEach(async () => {
    await freshDemoData(db);
  });

  it("the demo has every state; the website gets the published ones, in order", async () => {
    const all = await db.select().from(s.jobOpenings);
    expect(all.map((o) => o.status).sort()).toEqual(["DRAFT", "PUBLISHED", "PUBLISHED", "PUBLISHED", "PUBLISHED", "PUBLISHED", "RETIRED"]);
    const pub = await publishedOpenings(db);
    expect(pub).toHaveLength(5);
    expect(pub[0].title).toBe("Enquiry & Documentation Executive");
    expect(Object.keys(pub[0]).sort()).toEqual(["experience", "id", "publishedAt", "qualification", "summary", "title", "vacancies"]);
  });

  it("add as draft, publish, change, take off, retire, publish again; nothing is deleted", async () => {
    const { row } = await saveOpening(db, { id: null, title: "Wire EDM Operator", ...base, publish: false }, "Kavita");
    expect([row.status, row.publishedAt]).toEqual(["DRAFT", null]);
    expect((await publishedOpenings(db)).some((o) => o.id === row.id)).toBe(false);
    const pubd = await setOpeningStatus(db, row.id, "PUBLISHED", "Kavita");
    expect(pubd.publishedAt).not.toBeNull();
    expect((await publishedOpenings(db)).at(-1)!.id).toBe(row.id); // new ones go last
    const changed = (await saveOpening(db, { id: row.id, title: "Wire EDM Operator", ...base, vacancies: 3, publish: true }, "Sunita")).row;
    expect([changed.vacancies, changed.status, changed.updatedBy, changed.publishedAt?.getTime()]).toEqual([3, "PUBLISHED", "Sunita", pubd.publishedAt?.getTime()]);
    expect((await setOpeningStatus(db, row.id, "DRAFT", "Kavita")).status).toBe("DRAFT");
    const retired = await setOpeningStatus(db, row.id, "RETIRED", "Kavita");
    expect(retired.retiredAt).not.toBeNull();
    expect((await setOpeningStatus(db, row.id, "PUBLISHED", "Kavita")).retiredAt).toBeNull();
    expect((await db.select().from(s.jobOpenings).where(eq(s.jobOpenings.id, row.id))).length).toBe(1);
  });

  it("plain messages for missing details; an unknown opening is refused", async () => {
    await expect(saveOpening(db, { id: null, title: "X", ...base, publish: false }, "K")).rejects.toThrow("Enter the job title.");
    await expect(saveOpening(db, { id: null, title: "Fitter", ...base, summary: "short", publish: false }, "K")).rejects.toThrow("Write a line or two");
    await expect(saveOpening(db, { id: null, title: "Fitter", ...base, vacancies: 0, publish: false }, "K")).rejects.toThrow("Posts: 1 or more");
    await expect(setOpeningStatus(db, "00000000-0000-4000-8000-000000000001", "RETIRED", "K")).rejects.toThrow("could not be found");
  });

  it("GET /openings is a signed read: a wrong key gets nothing", async () => {
    const run = (req: Request, key = KEY) => handlePublicRequest(db, { endpoint: "GET /openings", limit: "read" }, async () => ok({ openings: await publishedOpenings(db) }), req, {}, new Date(), key);
    const good = await run(get("/api/public/v1/openings"));
    expect(good.status).toBe(200);
    expect(((await good.json()) as { openings: unknown[] }).openings).toHaveLength(5);
    expect((await run(get("/api/public/v1/openings", { keyId: "website-test", secret: "w".repeat(48) }))).status).toBe(401);
  });

  it("who may manage openings: Admin, Manager, Marketing and HR", () => {
    expect(DEFAULT_ROLES.filter((r) => r.permissions.includes("openings.manage")).map((r) => r.name)).toEqual(["Admin", "Manager", "Marketing", "HR"]);
  });
});
