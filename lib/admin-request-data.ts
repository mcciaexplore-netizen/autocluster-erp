/**
 * What the maintenance requests screens read (stage A6). A head of department or anyone in Admin who holds the right sees the requests they raised; the Admin
 * department (admin.manage in Admin) sees them all. Everything refuses when the Admin module is switched off. Reads only. A server file.
 */
import "server-only";
import { eq, inArray, sql } from "drizzle-orm";
import { forbidden } from "next/navigation";
import { db } from "@/db";
import { requestRows } from "@/db/admin-request-writer";
import { files } from "@/db/schema";
import { admRequestLists, admRequests } from "@/db/schema-admin";
import { canAdmin } from "@/lib/admin/access";
import { requestCounts, requestNo } from "@/lib/admin/requests";
import type { RequestListsView, RequestsPageData } from "@/lib/admin/request-views";
import { can } from "@/lib/auth/can";
import { need, signedInUser } from "@/lib/auth/guard";
import { blobEnv } from "@/lib/blob";
import { moduleOn } from "@/lib/module-switches";
import { todayInIndia } from "@/lib/tickets";

/** /admin-requests: all the requests for the Admin department; for a person who raised some, theirs. Anyone else gets the no-access page. */
export async function getRequestsPage(): Promise<RequestsPageData> {
  const me = await signedInUser();
  if (!me) forbidden();
  if (!(await moduleOn("admin"))) forbidden();
  const handler = canAdmin(me, "admin.manage");
  const canRaise = handler || can(me, "admin.request");
  if (!canRaise) forbidden();
  const rows = await requestRows(db, handler ? {} : { raisedBy: me.id });
  const fileIds = rows.map((r) => r.fileId).filter((x): x is string => !!x);
  const names = new Map((fileIds.length ? await db.select({ id: files.id, name: files.fileName }).from(files).where(inArray(files.id, fileIds)) : []).map((f) => [f.id, f.name]));
  const lists = await db.select({ id: admRequestLists.id, kind: admRequestLists.kind, name: admRequestLists.name }).from(admRequestLists).where(eq(admRequestLists.isActive, true)).orderBy(admRequestLists.name);
  return {
    handler,
    canRaise,
    today: todayInIndia(),
    categories: lists.filter((l) => l.kind === "CATEGORY").map(({ id, name }) => ({ id, name })),
    places: lists.filter((l) => l.kind === "PLACE").map(({ id, name }) => ({ id, name })),
    rows: rows.map((r) => ({
      id: r.id,
      code: requestNo(r.no),
      category: r.category,
      place: r.place,
      whereText: r.whereText,
      title: r.title,
      description: r.description,
      status: r.status,
      actionTaken: r.actionTaken,
      doneOn: r.doneOn,
      file: r.fileId ? { id: r.fileId, name: names.get(r.fileId) ?? "File" } : null,
      raisedByName: r.raisedByName,
      raisedAt: r.raisedAt,
      mine: r.raisedBy === me.id,
      history: r.history,
    })),
    counts: requestCounts(rows.map((r) => r.status)),
    uploadEnv: blobEnv(),
  };
}

/** The two lists for Settings > Admin (Admin only), with how many requests use each entry. */
export async function getRequestListsView(): Promise<RequestListsView> {
  await need("admin.settings");
  if (!(await moduleOn("admin"))) forbidden();
  const rows = await db
    .select({ id: admRequestLists.id, kind: admRequestLists.kind, name: admRequestLists.name, isActive: admRequestLists.isActive, uses: sql<number>`count(${admRequests.id})::int` })
    .from(admRequestLists)
    .leftJoin(admRequests, sql`${admRequests.categoryId} = ${admRequestLists.id} or ${admRequests.placeId} = ${admRequestLists.id}`)
    .groupBy(admRequestLists.id)
    .orderBy(admRequestLists.name);
  const pick = (kind: string) => rows.filter((r) => r.kind === kind).map(({ id, name, isActive, uses }) => ({ id, name, isActive, uses }));
  return { categories: pick("CATEGORY"), places: pick("PLACE") };
}
