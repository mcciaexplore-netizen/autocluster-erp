/**
 * Payment Desk: the MSME email's two reference documents, uploaded by an administrator in the settings and kept in private
 * storage (an in-memory stand-in here). Until they are uploaded the email answers a plain "ask your administrator" message
 * (not a 500); once uploaded it attaches them from storage, and submitters download them through the signed-in route.
 */
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as s from "@/db/schema";
import * as pa from "@/db/schema-payadv";

const skip = !!process.env.SKIP_DB_TESTS;

const h = vi.hoisted(() => ({
  stored: new Map<string, Buffer>(),
  sent: [] as { attachments: { filename: string; content: Buffer }[] }[],
  gate: null as null | { perms: string[]; org: unknown; user: { id: string; name: string } },
}));
vi.mock("@/db", async () => ({ db: (await import("./shared-db")).db }));
vi.mock("@/lib/storage", () => ({
  put: async (path: string, body: Buffer) => {
    h.stored.set(path, Buffer.from(body));
    return { pathname: path, url: `memory://${path}` };
  },
  get: async (path: string) => {
    const b = h.stored.get(path);
    return b ? { statusCode: 200, stream: new Blob([new Uint8Array(b)]).stream(), blob: { size: b.length } } : null;
  },
  del: async (paths: string | string[]) => {
    for (const p of [paths].flat()) h.stored.delete(p);
  },
}));
vi.mock("@/lib/blob", async (orig) => ({ ...(await orig<typeof import("@/lib/blob")>()), blobConfigured: () => true, blobAuth: () => ({}), blobEnv: () => "local" }));
vi.mock("@/lib/payadv/email/notify", () => ({
  sendVendorMsmeRequestEmail: async (_org: unknown, _data: unknown, _to: string, _cc: string[], attachments: { filename: string; content: Buffer }[]) => {
    h.sent.push({ attachments });
    return { messageId: "m-1" };
  },
}));
// The person's Payment Desk rights: a stand-in for the real access layer (tested in payadv-guards / payadv-admin).
vi.mock("@/lib/payadv/context", () => ({
  routeAllowPa: async (perm: string | string[]) => {
    const g = h.gate;
    if (!g) return { denied: Response.json({ error: "Please sign in." }, { status: 401 }) };
    if (![perm].flat().some((p) => g.perms.includes(p))) return { denied: Response.json({ error: "Not allowed." }, { status: 403 }) };
    return { ctx: { org: g.org, user: g.user } };
  },
}));

const { db, pool } = await import("./shared-db");
const { saveOrgSettings } = await import("@/db/payadv/config-writer");
const { msmeDocumentProblem, readMsmeDocuments, saveMsmeDocument } = await import("@/lib/payadv/msme-documents");
const { msmeDocumentLinks, signedInEndpoints, tokenEndpoints } = await import("@/lib/payadv/form/load");
const { sendMsmeRequestEmail } = await import("@/lib/payadv/form/msme-email");
const { readOrgSettings } = await import("@/lib/payadv/org-settings");
const route = await import("@/app/api/payment-desk/msme-documents/[kind]/route");

afterAll(async () => {
  await pool.end();
});

const EMAIL = { vendorName: "Vendor Co", vendorEmail: "vendor@example.test", submitterName: "Asha", submitterEmail: "asha@org.test" };
const orgRow = async (id: string) => (await db.select().from(pa.paOrganizations).where(eq(pa.paOrganizations.id, id)))[0];
const ctx = (kind: string) => ({ params: Promise.resolve({ kind }) });
function uploadReq(kind: string, name: string, bytes: Uint8Array) {
  const form = new FormData();
  form.set("file", new File([bytes as BlobPart], name));
  return new Request(`http://localhost/api/payment-desk/msme-documents/${kind}`, { method: "POST", body: form });
}

describe.skipIf(skip)("MSME email documents (database)", () => {
  let orgId = "";
  beforeEach(async () => {
    h.stored.clear();
    h.sent.length = 0;
    const [org] = await db.insert(pa.paOrganizations).values({ name: "Acme Chamber", code: `MS${Math.floor(Math.random() * 1e6)}`, settings: { msmeCc: "accounts@acme.test" } }).returning();
    orgId = org.id;
    const [tm] = await db.insert(s.teamMembers).values({ name: "MSME Admin" }).returning();
    const [u] = await db.insert(s.appUsers).values({ teamMemberId: tm.id, fullName: "MSME Admin", email: `msme-${org.code.toLowerCase()}@org.test`, canSignIn: true }).returning();
    h.gate = { perms: ["org.settings", "submit.create"], org, user: { id: u.id, name: "MSME Admin" } };
  });

  it("file rules: the notification is a PDF, the template Word or PDF, up to 4 MB", () => {
    expect(msmeDocumentProblem("notification", { fileName: "mca.pdf", size: 1000 })).toBeNull();
    expect(msmeDocumentProblem("notification", { fileName: "mca.docx", size: 1000 })).toBe("The MCA notification must be a PDF file.");
    expect(msmeDocumentProblem("declaration", { fileName: "template.docx", size: 1000 })).toBeNull();
    expect(msmeDocumentProblem("declaration", { fileName: "template.exe", size: 1000 })).toMatch(/Word file/);
    expect(msmeDocumentProblem("declaration", { fileName: "big.pdf", size: 5 * 1024 * 1024 })).toBe("This file is larger than 4 MB. Please choose a smaller one.");
  });

  it("before upload: the email gives the plain message (not a 500), the form shows it, and the download says the same", async () => {
    const org = await orgRow(orgId);
    const r = await sendMsmeRequestEmail({ org, settings: readOrgSettings(org.settings), actorUserId: null, ip: null, body: EMAIL });
    expect(r).toEqual({ status: 409, body: { error: "Ask your administrator to upload the MCA notification in Payment Desk settings." } });
    expect(h.sent).toHaveLength(0);

    const links = msmeDocumentLinks(org.settings, signedInEndpoints("/x", false).msmeDocuments);
    expect(links.map((l) => [l.kind, l.url, l.missing])).toEqual([
      ["notification", null, "Ask your administrator to upload the MCA notification in Payment Desk settings."],
      ["declaration", null, "Ask your administrator to upload the Non-MSME declaration template in Payment Desk settings."],
    ]);
    const res = await route.GET(new Request("http://localhost/x"), ctx("notification"));
    expect(res.status).toBe(404);
    expect(await res.text()).toBe("Ask your administrator to upload the MCA notification in Payment Desk settings.");
  });

  it("an administrator uploads both; the email attaches them from storage; submitters download them; other settings are kept", async () => {
    const pdf = new TextEncoder().encode("%PDF-1.7 notification");
    const docx = new TextEncoder().encode("PK docx template");
    const up1 = await route.POST(uploadReq("notification", "MCA notification 2023.pdf", pdf), ctx("notification"));
    expect(up1.status).toBe(200);
    expect(await up1.json()).toMatchObject({ fileName: "MCA notification 2023.pdf", size: pdf.length });
    expect((await route.POST(uploadReq("declaration", "Declaration.docx", docx), ctx("declaration"))).status).toBe(200);

    const org = await orgRow(orgId);
    const docs = readMsmeDocuments(org.settings);
    expect(docs.notification?.path).toMatch(new RegExp(`^local/payment-desk/msme/${orgId}/notification-[0-9a-f-]{36}\\.pdf$`));
    expect(org.settings.msmeCc).toBe("accounts@acme.test");
    // The numeric settings screen saving afterwards doesn't lose them.
    await saveOrgSettings(db, orgId, { ...Object.fromEntries(Object.entries(readOrgSettings(org.settings)).map(([k, v]) => [k, String(v)])), staleAfterDays: "9" });
    const after = await orgRow(orgId);
    expect(readMsmeDocuments(after.settings).declaration?.fileName).toBe("Declaration.docx");
    expect(readOrgSettings(after.settings).staleAfterDays).toBe(9);

    const r = await sendMsmeRequestEmail({ org: after, settings: readOrgSettings(after.settings), actorUserId: null, ip: null, body: EMAIL });
    expect(r.status).toBe(200);
    expect(h.sent[0].attachments.map((a) => [a.filename, a.content.toString()])).toEqual([
      ["MCA-Notification.pdf", "%PDF-1.7 notification"],
      ["Non-MSME-Declaration-Template.docx", "PK docx template"],
    ]);

    // A submitter (no settings rights) downloads; the form links to the signed-in route, the emailed-link page has none.
    h.gate = { ...h.gate!, org: after, perms: ["submit.create"] };
    const dl = await route.GET(new Request("http://localhost/x"), ctx("declaration"));
    expect(dl.status).toBe(200);
    expect(dl.headers.get("content-disposition")).toContain('attachment; filename="Non-MSME-Declaration-Template.docx"');
    expect(await dl.text()).toBe("PK docx template");
    expect(msmeDocumentLinks(after.settings, signedInEndpoints("/x", false).msmeDocuments).map((l) => l.url)).toEqual([
      "/api/payment-desk/msme-documents/notification",
      "/api/payment-desk/msme-documents/declaration",
    ]);
    expect(msmeDocumentLinks(after.settings, tokenEndpoints("tok").msmeDocuments).map((l) => [l.url, l.missing])).toEqual([[null, null], [null, null]]);
    // ...but can't upload.
    expect((await route.POST(uploadReq("notification", "x.pdf", pdf), ctx("notification"))).status).toBe(403);
  });

  it("replacing a document removes the old file; wrong types and unknown kinds are refused", async () => {
    await route.POST(uploadReq("notification", "old.pdf", new Uint8Array([1, 2, 3])), ctx("notification"));
    const first = readMsmeDocuments((await orgRow(orgId)).settings).notification!.path;
    await route.POST(uploadReq("notification", "new.pdf", new Uint8Array([4, 5])), ctx("notification"));
    const second = readMsmeDocuments((await orgRow(orgId)).settings).notification!;
    expect(second.fileName).toBe("new.pdf");
    expect(h.stored.has(first)).toBe(false);
    expect(h.stored.has(second.path)).toBe(true);

    const bad = await route.POST(uploadReq("notification", "notes.docx", new Uint8Array([1])), ctx("notification"));
    expect(bad.status).toBe(400);
    expect((await bad.json()).error).toBe("The MCA notification must be a PDF file.");
    expect((await route.GET(new Request("http://localhost/x"), ctx("passport"))).status).toBe(404);
    await expect(saveMsmeDocument(db, orgId, "declaration", { fileName: "t.docx", bytes: Buffer.alloc(0) })).rejects.toThrow("This file is empty");
  });
});
