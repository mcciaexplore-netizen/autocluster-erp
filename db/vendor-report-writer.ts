/**
 * The report a vendor sends back with an outsourced job. It is kept on the project (never on the customer's side by itself), attached when the
 * material comes back: on the challan in, on the goods receipt (GRN), or later on the project. Taken off with a reason; History keeps its name.
 * Kept free of Next.js imports.
 */
import { and, asc, eq, inArray, isNull, or } from "drizzle-orm";
import { cleanReason } from "@/lib/reason";
import type { DB, Tx } from "./client";
import { checkLabFiles } from "./lab-common";
import { doerOf, recordEvent } from "./project-writer";
import { UserFacingError } from "./quote-writer";
import { files, projectChallans, projects, projectVendorReports } from "./schema";
import { purGrns, purOrders, purRequests } from "./schema-purchase";

const MAX_FILES = 20;

export interface VendorReportFile {
  id: string;
  fileId: string;
  name: string;
  /** "Challan in ..." or "GRN ...": where it came with; null when it was added on the project. */
  cameWith: string | null;
  addedByName: string;
  addedAt: string;
}

/** The vendor reports of a project that have not been taken off. */
export async function vendorReportsOf(db: DB | Tx, projectId: string): Promise<VendorReportFile[]> {
  const rows = await db
    .select({ r: projectVendorReports, name: files.fileName, challan: projectChallans.number, grn: purGrns.grnNo })
    .from(projectVendorReports)
    .innerJoin(files, eq(files.id, projectVendorReports.fileId))
    .leftJoin(projectChallans, eq(projectChallans.id, projectVendorReports.challanId))
    .leftJoin(purGrns, eq(purGrns.id, projectVendorReports.grnId))
    .where(and(eq(projectVendorReports.projectId, projectId), isNull(projectVendorReports.removedAt)))
    .orderBy(asc(projectVendorReports.addedAt), asc(files.fileName));
  return rows.map(({ r, name, challan, grn }) => ({ id: r.id, fileId: r.fileId, name, cameWith: challan ? `challan in ${challan}` : grn ? `GRN ${grn}` : null, addedByName: r.addedByName, addedAt: r.addedAt.toISOString() }));
}

export async function addVendorReports(db: DB | Tx, input: { projectId: string; fileIds: string[]; challanId?: string | null; grnId?: string | null }, userId: string): Promise<{ added: number }> {
  const ids = [...new Set(input.fileIds)];
  if (!ids.length) throw new UserFacingError("Please choose the vendor's report to add.");
  return db.transaction(async (tx) => {
    const [p] = await tx.select().from(projects).where(eq(projects.id, input.projectId)).for("update");
    if (!p) throw new UserFacingError("This project could not be found.");
    if (p.status === "CANCELLED") throw new UserFacingError("This project was cancelled.");
    if (!p.isOutsourced) throw new UserFacingError("Only an outsourced project keeps a vendor's report.");
    const have = new Set((await tx.select({ id: projectVendorReports.fileId }).from(projectVendorReports).where(and(eq(projectVendorReports.projectId, p.id), isNull(projectVendorReports.removedAt)))).map((r) => r.id));
    const fresh = ids.filter((id) => !have.has(id));
    if (!fresh.length) throw new UserFacingError("This file is already with the project.");
    if (have.size + fresh.length > MAX_FILES) throw new UserFacingError(`A project keeps up to ${MAX_FILES} vendor report files.`);
    await checkLabFiles(tx, fresh, "The vendor's report could not be found. Please upload it again.");
    const by = await doerOf(tx, userId);
    await tx.insert(projectVendorReports).values(fresh.map((fileId) => ({ projectId: p.id, fileId, challanId: input.challanId ?? null, grnId: input.grnId ?? null, addedBy: userId, addedByName: by.name })));
    const names = (await tx.select({ n: files.fileName }).from(files).where(inArray(files.id, fresh))).map((f) => f.n).join(", ");
    await recordEvent(tx, p.id, { kind: "CHALLAN", summary: `The vendor's report was added: ${names}.`, by, data: { files: fresh.length } });
    return { added: fresh.length };
  });
}

export async function removeVendorReport(db: DB, id: string, userId: string, reason: string): Promise<{ projectId: string }> {
  const why = cleanReason(reason);
  if (!why.ok) throw new UserFacingError(why.message);
  return db.transaction(async (tx) => {
    const [r] = await tx.select().from(projectVendorReports).where(eq(projectVendorReports.id, id)).for("update");
    if (!r || r.removedAt) throw new UserFacingError("This file is not with the project any more.");
    await tx.update(projectVendorReports).set({ removedAt: new Date(), removedReason: why.reason }).where(eq(projectVendorReports.id, id));
    const [f] = await tx.select({ n: files.fileName }).from(files).where(eq(files.id, r.fileId));
    await recordEvent(tx, r.projectId, { kind: "CHALLAN", summary: `The vendor's report ${f?.n ?? "file"} was taken off. Reason: ${why.reason}`, by: await doerOf(tx, userId) });
    return { projectId: r.projectId };
  });
}

/** The outsourced project a goods receipt belongs to: its order's request names the project, or the enquiry the project came from. */
export async function projectOfGrn(db: DB | Tx, grnId: string): Promise<{ id: string; ref: string } | null> {
  const [row] = await db
    .select({ id: projects.id, ref: projects.ref })
    .from(purGrns)
    .innerJoin(purOrders, eq(purOrders.id, purGrns.orderId))
    .innerJoin(purRequests, eq(purRequests.id, purOrders.requestId))
    .innerJoin(projects, or(eq(projects.id, purRequests.projectId), eq(projects.leadId, purRequests.leadId)))
    .where(and(eq(purGrns.id, grnId), eq(projects.isOutsourced, true)))
    .limit(1);
  return row ?? null;
}
