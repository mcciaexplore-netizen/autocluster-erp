/**
 * Auto Cluster Media's server side against the local test database: saving a correction (validation, the version rule, the
 * audit entry, the two published-upload rules) and reading the lists. Ported from the original's tests/corrections.test.mjs
 * (which ran against SQLite); the editor key became the ERP1 permission, so "who may save" is checked in routes.test.ts.
 */
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TEST_DB_URL } from "./db-setup";
import { testDb } from "./helpers";

const skip = !!process.env.SKIP_DB_TESTS;
const { db: testDatabase, pool } = testDb();
const origin = "http://localhost:3000";
const me = { name: "Authenticated team member" } as never;
const post = (body: unknown, headers: Record<string, string> = {}) => new Request(`${origin}/api/auto-cluster-media/corrections`, { method: "POST", headers: { origin, "content-type": "application/json", ...headers }, body: JSON.stringify(body) });

type Server = typeof import("@/lib/autocluster-media/server");
let server: Server;

const seedUpload = (id: string, status = "Auto-published", reviewed = 0, uploadedAt = "2025-01-01") =>
  testDatabase.execute(sql`INSERT INTO acmedia.clipping_uploads (id,sha256,uploaded_at,original_filename,original_key,enhanced_key,original_content_type,enhanced_content_type,original_size,enhanced_size,width,height,publisher,publication_date,language,headline,ocr_text,ocr_languages,presence,status,reviewed,notes)
    VALUES (${id},${"hash-" + id},${uploadedAt},'clip.png','file','file','image/png','image/png',1,1,1,1,'Sakal','2025-01-01','English','Title','Text','auto','Mention',${status},${reviewed},'')`);

describe.skipIf(skip)("Auto Cluster Media (database)", () => {
  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB_URL; // the app's own connection, pointed at the test database
    server = await import("@/lib/autocluster-media/server");
    const store = await import("@/lib/autocluster-media/store");
    await store.ensureSchema();
    await testDatabase.execute(sql`TRUNCATE acmedia.metadata_corrections, acmedia.metadata_correction_audit, acmedia.clipping_uploads, acmedia.source_monitoring`);
    await seedUpload("AUTO-CORRECTION-TEST");
  }, 60_000);
  afterAll(() => pool.end());

  it("creates its own schema and four tables, and nothing in ERP1's tables", async () => {
    const r = await testDatabase.execute<{ table_name: string }>(sql`select table_name from information_schema.tables where table_schema = 'acmedia' order by 1`);
    expect(r.rows.map((x) => x.table_name)).toEqual(["clipping_uploads", "metadata_correction_audit", "metadata_corrections", "source_monitoring"]);
  });

  it("corrections validate, keep an audit entry with the signed-in person's name, and reject a stale version", async () => {
    const value = { id: "AUTO-CORRECTION-TEST", title: "Corrected test headline", date: "2025-07-12", reason: "Checked against the source clipping", actor: "Forged actor" };
    expect((await server.correctionsPost(post({ ...value, date: "2099-01-01" }), me)).status).toBe(400);
    expect((await server.correctionsPost(post({ ...value, id: "UNKNOWN" }), me)).status).toBe(400);
    expect((await server.correctionsPost(post(value, { origin: "https://elsewhere.example" }), me)).status).toBe(403);
    const saved = await server.correctionsPost(post(value), me);
    expect(saved.status).toBe(200);
    expect((await saved.json()).patch.year).toBe(2025);
    const audit = await testDatabase.execute<{ actor: string; reason: string }>(sql`select actor, reason from acmedia.metadata_correction_audit where record_id = 'AUTO-CORRECTION-TEST'`);
    expect(audit.rows).toEqual([{ actor: "Authenticated team member", reason: "Checked against the source clipping" }]);
    expect((await server.correctionsPost(post(value), me)).status).toBe(409);
    const view = await (await server.correctionsGet(new Request(`${origin}/api/auto-cluster-media/corrections`))).json();
    expect(view.records[0].patch.title).toBe(value.title);
    expect(JSON.stringify(view).includes("Checked against")).toBe(false);
  });

  it("a second save with the version from the first goes through, and two saves at once cannot both win", async () => {
    const first = await (await server.correctionsGet(new Request(`${origin}/x`))).json();
    const version = first.records[0].updatedAt as string;
    const body = (title: string) => ({ id: "AUTO-CORRECTION-TEST", title, reason: "Second pass over the same article", version });
    const [a, b] = await Promise.all([server.correctionsPost(post(body("Headline A")), me), server.correctionsPost(post(body("Headline B")), me)]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const audit = await testDatabase.execute<{ n: string }>(sql`select count(*)::text as n from acmedia.metadata_correction_audit where record_id = 'AUTO-CORRECTION-TEST'`);
    expect(audit.rows[0].n).toBe("2");
  });

  it("published uploads use the correction workflow; unpublished or withdrawn uploads cannot be corrected", async () => {
    await seedUpload("AUTO-CORRECTION", "Auto-published");
    await seedUpload("REVIEWED-CORRECTION", "Published", 1);
    await seedUpload("UNREVIEWED-UPLOAD", "Published", 0);
    await seedUpload("WITHDRAWN-UPLOAD", "Withdrawn", 0);
    for (const id of ["AUTO-CORRECTION", "REVIEWED-CORRECTION"]) {
      const r = await server.correctionsPost(post({ id, title: "Repaired clipping title", reason: "Verified against original publication" }), me);
      expect(r.status, id).toBe(200);
    }
    for (const id of ["UNREVIEWED-UPLOAD", "WITHDRAWN-UPLOAD"]) {
      const r = await server.correctionsPost(post({ id, title: "Repaired clipping title", reason: "Verified against original publication" }), me);
      expect(r.status, id).toBe(400);
    }
  });

  it("lists published uploads only, newest first, a page at a time", async () => {
    const page1 = await (await server.uploadsGet(new Request(`${origin}/x?limit=2`))).json();
    expect(page1.records).toHaveLength(2);
    expect(page1.nextCursor).toBeTruthy();
    const page2 = await (await server.uploadsGet(new Request(`${origin}/x?limit=2&cursor=${encodeURIComponent(page1.nextCursor)}`))).json();
    const ids = [...page1.records, ...page2.records].map((r: { id: string }) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual(expect.arrayContaining(["AUTO-CORRECTION-TEST", "AUTO-CORRECTION", "REVIEWED-CORRECTION"]));
    expect(ids).not.toContain("UNREVIEWED-UPLOAD");
    expect(ids).not.toContain("WITHDRAWN-UPLOAD");
  });

  it("lists monitored sources that name the Auto Cluster, a page at a time, and leaves out the rest", async () => {
    const add = (id: string, title: string, at: string) =>
      testDatabase.execute(sql`INSERT INTO acmedia.source_monitoring (id,discovered_at,publisher,title,language,presence,topic,source_url,discovery_type,link_status,verification_status,notes,updated_at)
        VALUES (${id},${at},'Test News',${title},'English','Mention','Industry',${"https://example.test/" + id},'News search','Link works','Headline-confirmed','',${at})`);
    await add("SRC-1", "ACDRI Auto Cluster Chinchwad opens a new testing lab", "2026-01-01T00:00:00Z");
    await add("SRC-2", "Weather in Pune today", "2026-01-02T00:00:00Z");
    await add("SRC-3", "Auto Cluster Chinchwad Pune supplier meet", "2026-01-03T00:00:00Z");
    const first = await (await server.sourceMonitoringGet(new Request(`${origin}/x?limit=1`))).json();
    expect(first.records.map((r: { id: string }) => r.id)).toEqual(["SRC-3"]);
    const rest = await (await server.sourceMonitoringGet(new Request(`${origin}/x?limit=100`))).json();
    expect(rest.records.map((r: { id: string }) => r.id)).toEqual(["SRC-3", "SRC-1"]);
    expect(rest.records[0]).toMatchObject({ type: "Article", sourceDataset: "Automated source monitoring" });
  });

  it("answers a bad page cursor with an error, not a crash", async () => {
    expect((await server.correctionsGet(new Request(`${origin}/x?cursor=not-a-cursor`))).status).toBe(503);
  });
});
