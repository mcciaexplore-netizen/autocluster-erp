/**
 * The default report layout of each lab on the demo data (Issue #52 follow-up): the Rubber & Polymer lab (RPL) prints the sample-wise layout and
 * the Environmental lab (ENV) the consolidated one. The module demo loader (scripts/demo-lab.ts) makes the two settings only where a lab has none,
 * so the demo RPL report prints sample-wise: its first page has "Date of Report", "Sample Received on Date", "Sample Description" and the
 * disclaimer box. Run it on its OWN test database:
 *     TEST_DATABASE_URL=postgres://postgres@localhost:5432/acdri_test_lab_demo_layout npx vitest run --project db tests/lab-demo-report-layout.db.test.ts
 */
import { and, eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { setUpDemoUsers } from "@/db/demo-users";
import { getReportLayout } from "@/db/lab-report-format";
import * as s from "@/db/schema";
import "@/lib/activity";
import { setActorResolver } from "@/lib/auth/actor";
import { createAuth } from "@/lib/auth/better-auth";
import { buildGrants } from "@/lib/auth/can";
import type { CurrentUser } from "@/lib/auth/current-user";
import { DEFAULT_ROLES } from "@/lib/auth/permissions";
import { loadDemoData, wipe } from "@/scripts/demo-data";
import { loadModuleDemos } from "@/scripts/demo-modules";
import { clearWipeLeftovers, TEST_DB_URL, testDb } from "./helpers";

const skip = !!process.env.SKIP_DB_TESTS;
const { db, pool } = testDb();

let current: CurrentUser | null = null;
vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: async () => current }));
vi.mock("@/db", () => ({ get db() { return db; } }));
vi.mock("@/lib/auth/server", () => ({ auth: { api: {} } }));
vi.mock("next/server", async (importOriginal) => ({ ...(await importOriginal<typeof import("next/server")>()), connection: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, updateTag: () => {}, unstable_cache: <T,>(fn: T) => fn, cacheLife: () => {}, cacheTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));

const quiet = () => {};
let viewer: CurrentUser;
beforeEach(() => setActorResolver(async () => ({ userId: viewer.id, name: viewer.name, teamMemberId: viewer.teamMemberId! })));
afterEach(() => setActorResolver(async () => null));

/** Every piece of text a PDF document would print (function components are called, as the renderer does). */
function printedText(node: unknown, out: string[] = []): string[] {
  if (node === null || node === undefined || typeof node === "boolean") return out;
  if (typeof node === "string" || typeof node === "number") {
    out.push(String(node));
    return out;
  }
  if (Array.isArray(node)) {
    for (const n of node) printedText(n, out);
    return out;
  }
  const el = node as { type: unknown; props?: Record<string, unknown> };
  if (typeof el.type === "function") return printedText((el.type as (p: unknown) => unknown)(el.props ?? {}), out);
  return printedText(el.props?.children, out);
}

describe.skipIf(skip)("the default report layout of each lab, on the demo data", () => {
  beforeAll(async () => {
    delete process.env.BLOB_READ_WRITE_TOKEN; // never upload from tests
    process.env.DEMO_MODE = "true";
    await db.transaction(async (tx) => {
      await wipe(tx);
      await clearWipeLeftovers(tx);
      await tx.delete(s.labDeptReportSettings); // no lab has a layout setting yet, as on a new database
      await loadDemoData(tx, { quiet: true, orders: { blobFolder: "local" }, crm: true, inventory: true, planning: true });
    });
    await setUpDemoUsers(db, createAuth(db), { now: new Date("2026-12-20T06:00:00Z") });
    await loadModuleDemos(db, TEST_DB_URL, quiet, { fresh: true });
    const [u] = await db.select().from(s.appUsers).where(eq(s.appUsers.fullName, "Rohan Deshpande"));
    const r = DEFAULT_ROLES.find((x) => x.name === "Level 6: Execution Team")!;
    const scope = { allDepartments: true, departments: [] as string[] };
    viewer = { id: u.id, authUserId: "t", sessionId: "t", name: u.fullName, email: "t@example.com", mobile: null, teamMemberId: u.teamMemberId, mustChangePassword: false, isDemo: false, ...scope, roles: [{ id: 1, name: r.name }], grants: buildGrants([{ scopeOwnDepartments: r.scopeOwnDepartments, permissions: r.permissions as string[] }], scope) };
  }, 300_000);
  afterAll(async () => {
    delete process.env.DEMO_MODE;
    await pool.end();
  });

  it("the loader gives the polymer lab the sample-wise layout and the environmental lab the consolidated one, and nothing else about them", async () => {
    const rows = Object.fromEntries((await db.select().from(s.labDeptReportSettings)).map((r) => [r.deptCode, r]));
    expect(Object.keys(rows).sort()).toEqual(["ENV", "RPL"]);
    expect(rows.RPL).toMatchObject({ reportFormat: "SAMPLE_WISE", email: null });
    expect(rows.ENV).toMatchObject({ reportFormat: "CONSOLIDATED", email: null });
    expect((await getReportLayout(db, "RPL")).format).toBe("SAMPLE_WISE");
    expect((await getReportLayout(db, "ENV")).format).toBe("CONSOLIDATED");
  });

  it("a lab that already has a setting keeps it: the loader does not change a row somebody saved", async () => {
    await db.update(s.labDeptReportSettings).set({ reportFormat: "CONSOLIDATED", email: "rpl@demo.example" }).where(eq(s.labDeptReportSettings.deptCode, "RPL"));
    await loadModuleDemos(db, TEST_DB_URL, quiet, {});
    expect((await db.select().from(s.labDeptReportSettings).where(eq(s.labDeptReportSettings.deptCode, "RPL")))[0]).toMatchObject({ reportFormat: "CONSOLIDATED", email: "rpl@demo.example" });
    await db.update(s.labDeptReportSettings).set({ reportFormat: "SAMPLE_WISE", email: null }).where(eq(s.labDeptReportSettings.deptCode, "RPL"));
  });

  it("the demo polymer report prints sample-wise: page 1 has Date of Report, Sample Received on Date, Sample Description and the disclaimer box", async () => {
    const { getReportPage } = await import("@/lib/lab-report-data");
    const { estimatedPages, pagesOf } = await import("@/lib/lab-pdf-data");
    const { ReportPdf } = await import("@/lib/pdf/lab-report-pdf");
    const { renderToBuffer } = await import("@react-pdf/renderer");
    // The wording file (db/manual/2026-12-lab-report-wording.sql) fills the disclaimer on Preview; here it is set the same way a lab admin would.
    await db.update(s.labSettings).set({ reportDisclaimer: "Demo disclaimer wording." }).where(eq(s.labSettings.id, 1));
    const [issued] = await db.select().from(s.labReports).where(and(eq(s.labReports.deptCode, "RPL"), eq(s.labReports.status, "ISSUED")));
    expect(issued, "the demo has an issued polymer report").toBeTruthy();
    current = viewer;
    try {
      const r = (await getReportPage(issued.id))!;
      expect(r.layout.format).toBe("SAMPLE_WISE");
      const element = ReportPdf({ r, photos: {}, images: { logo: null, seal: null }, pages: estimatedPages(r) });
      const text = printedText(element).join("");
      for (const word of ["Date of Report", "Sample Received on Date", "Sample Description", "DISCLAIMER", "Demo disclaimer wording."]) expect(text, word).toContain(word);
      expect(text).not.toContain("Test Conclusion"); // the consolidated layout's title and field
      const pdf = new Uint8Array(await renderToBuffer(ReportPdf({ r, photos: {}, images: { logo: null, seal: null }, pages: estimatedPages(r) })));
      expect(await pagesOf(pdf)).toBe(estimatedPages(r));
    } finally {
      current = null;
    }
  }, 120_000);

  it("a polymer report made before the lab was set to sample-wise (its results in Annexure 1, no test box) prints sample-wise too, with its results, and nothing stored changes", async () => {
    const { getReportPage } = await import("@/lib/lab-report-data");
    const { estimatedPages } = await import("@/lib/lab-pdf-data");
    const { ReportPdf } = await import("@/lib/pdf/lab-report-pdf");
    const [issued] = await db.select().from(s.labReports).where(and(eq(s.labReports.deptCode, "RPL"), eq(s.labReports.status, "ISSUED")));
    const was = issued.content;
    const box = was.tests[0];
    expect(box, "the demo report has a test box").toBeTruthy();
    const old = { ...was, tests: [], annex1: { ...was.annex1, testName: box.name, date: box.date, equipment: box.equipment, table: box.table } };
    await db.update(s.labReports).set({ content: old }).where(eq(s.labReports.id, issued.id));
    current = viewer;
    try {
      const r = (await getReportPage(issued.id))!;
      expect(r.layout.format).toBe("SAMPLE_WISE");
      expect(r.content.tests).toHaveLength(1);
      expect(r.content.tests[0].name).toBe(box.name);
      const text = printedText(ReportPdf({ r, photos: {}, images: { logo: null, seal: null }, pages: estimatedPages(r) })).join("");
      for (const word of ["Date of Report", "Sample Received on Date", "Sample Description", box.name]) expect(text, word).toContain(word);
      expect((await db.select().from(s.labReports).where(eq(s.labReports.id, issued.id)))[0].content).toEqual(old); // shown converted, stored as it was
    } finally {
      current = null;
      await db.update(s.labReports).set({ content: was }).where(eq(s.labReports.id, issued.id));
    }
  }, 120_000);
});
