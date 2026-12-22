/**
 * Purchase requests (Module 8, part C). A HOD (or Admin, for urgent procurement) writes a request: department, the items (from the item
 * master or typed text), quantity, unit, the estimated amount, why, how urgent, the required-by date, an optional link to a project or
 * enquiry (outsourced work) and files. It is sent for approval through the approval table's row 12 (Accounts first, then the AGM). A
 * request is never deleted: it ends Rejected, or Order made. Free of Next.js imports.
 */
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { cleanRequestInput, readyToAsk, type RequestInput } from "@/lib/purchase/requests";
import { todayInIndia } from "@/lib/tickets";
import type { DB, Tx } from "./client";
import { raiseFlow, whoIs } from "./flow-writer";
import { loadDirectory } from "./org-writer";
import { checkPurchaseFiles, needReason, nameOf, plain, purLog, REQUEST_ENTITY, REQUEST_SUBJECT } from "./purchase-common";
import { takeNumber } from "./purchase-numbers";
import { UserFacingError } from "./quote-writer";
import { appUsers, departments, flowRequests, flowSteps, invItems, invUnits, leads, projects, roles, userRoles, vendors, type FlowRequest } from "./schema";
import { purRequestFiles, purRequestLines, purRequestVendors, purRequests, type PurRequest } from "./schema-purchase";

const link = (id: string) => `/purchase/requests/${id}`;
const NOT_FOUND = "This purchase request could not be found.";
/** Admin is authority level 10 (lib/org/authority-levels.ts). */
const ADMIN_LEVEL = 10;

/** The roles that make someone "Admin" for an urgent purchase: the built-in Admin role and the Level 10 role. */
const ADMIN_ROLE_NAMES = ["Admin", "Level 10: Admin"];

/**
 * Is this person Admin, for urgent buying (issue #66)? Level 10 in Settings > Organisation, or the Admin role, or the Level 10 role.
 * Admin writes and sends the urgent purchase requests; the head of the department writes the others.
 */
export async function isUrgentRaiser(db: DB | Tx, userId: string): Promise<boolean> {
  if (whoIs(userId, await loadDirectory(db)).levels.includes(ADMIN_LEVEL)) return true;
  const held = await db.select({ n: roles.name }).from(userRoles).innerJoin(roles, eq(roles.id, userRoles.roleId)).where(and(eq(userRoles.userId, userId), inArray(roles.name, ADMIN_ROLE_NAMES))).limit(1);
  return held.length > 0;
}

/** True when this person is Admin and the purchase is urgent: the one case where Admin asks although the table lists the HOD. */
export async function adminMayAskUrgent(db: DB | Tx, userId: string, urgency: string): Promise<boolean> {
  if (urgency !== "URGENT") return false;
  return isUrgentRaiser(db, userId);
}

export async function lockRequest(tx: Tx, id: string): Promise<PurRequest> {
  const [r] = await tx.select().from(purRequests).where(eq(purRequests.id, id)).for("update");
  if (!r) throw new UserFacingError(NOT_FOUND);
  return r;
}

/** The department of a request, so an action can check the person's scope first; undefined when there is no such request. */
export async function requestDept(db: DB | Tx, id: string): Promise<string | undefined> {
  const [r] = await db.select({ d: purRequests.deptCode }).from(purRequests).where(eq(purRequests.id, id));
  return r?.d;
}

/** What an action needs to decide who may change a request: its department, how urgent it is and who wrote it; undefined when there is no such request. */
export async function requestInfo(db: DB | Tx, id: string): Promise<{ deptCode: string; urgency: string; requestedBy: string | null } | undefined> {
  const [r] = await db.select({ deptCode: purRequests.deptCode, urgency: purRequests.urgency, requestedBy: purRequests.requestedBy }).from(purRequests).where(eq(purRequests.id, id));
  return r;
}

/** A project reference or an enquiry number typed on the form, found exactly (capital letters ignored). */
async function resolveLink(tx: DB | Tx, text: string | null): Promise<{ projectId: string | null; leadId: string | null }> {
  if (!text) return { projectId: null, leadId: null };
  const [p] = await tx.select({ id: projects.id, leadId: projects.leadId }).from(projects).where(sql`lower(${projects.ref}) = ${text.toLowerCase()}`).limit(1);
  if (p) return { projectId: p.id, leadId: p.leadId };
  const [l] = await tx.select({ id: leads.id }).from(leads).where(sql`lower(${leads.leadNo}) = ${text.toLowerCase()}`).limit(1);
  if (l) return { projectId: null, leadId: l.id };
  throw new UserFacingError("No project or enquiry has this reference. Please check it, or leave it empty.");
}

/** Item lines: an item must exist; its name and unit fill what was left empty. */
async function checkLines(tx: DB | Tx, lines: { itemId: string | null; description: string; quantity: string; unit: string }[]) {
  const ids = [...new Set(lines.map((l) => l.itemId).filter((x): x is string => !!x))];
  const found = ids.length ? await tx.select({ id: invItems.id, name: invItems.name, unit: invUnits.name }).from(invItems).innerJoin(invUnits, eq(invUnits.id, invItems.unitId)).where(inArray(invItems.id, ids)) : [];
  if (found.length !== ids.length) throw new UserFacingError("An item could not be found in the item list. Please choose it again, or type what is needed.");
  const byId = new Map(found.map((f) => [f.id, f]));
  return lines.map((l) => {
    const item = l.itemId ? byId.get(l.itemId) : undefined;
    return { ...l, description: l.description || item?.name || "", unit: l.unit || (item?.unit ?? "") };
  });
}

/**
 * The preferred vendors must be real vendors that are still active. A vendor the request already named stays allowed even if it was
 * deactivated since (so changing something else on an old draft does not fail).
 */
async function checkPreferredVendors(tx: Tx, ids: string[], requestId: string | null) {
  const found = await tx.select({ id: vendors.id, isActive: vendors.isActive }).from(vendors).where(inArray(vendors.id, ids));
  if (found.length !== ids.length) throw new UserFacingError("A preferred vendor could not be found. Please choose it again.");
  const inactive = found.filter((f) => !f.isActive).map((f) => f.id);
  if (!inactive.length) return;
  const had = requestId ? new Set((await tx.select({ id: purRequestVendors.vendorId }).from(purRequestVendors).where(eq(purRequestVendors.requestId, requestId))).map((r) => r.id)) : new Set<string>();
  if (inactive.some((x) => !had.has(x))) throw new UserFacingError("A preferred vendor has been deactivated. Please choose another one.");
}

/** Writes a request (a new draft, or a change to a draft or a rejected request, which becomes a draft again). */
export async function saveRequest(db: DB, id: string | null, raw: Partial<RequestInput>, userId: string, opts: { via?: string } = {}): Promise<{ id: string; requestNo: string }> {
  const v = plain(() => cleanRequestInput(raw));
  const today = todayInIndia();
  return db.transaction(async (tx) => {
    const [dept] = await tx.select({ code: departments.code }).from(departments).where(eq(departments.code, v.deptCode));
    if (!dept) throw new UserFacingError("This department could not be found.");
    const before = id ? await lockRequest(tx, id) : null;
    if (before && before.status !== "DRAFT" && before.status !== "REJECTED") {
      throw new UserFacingError(before.status === "ASKED" ? "This request is waiting for approval, so it cannot be changed now. Withdraw it first (My approvals)." : before.status === "APPROVED" ? "This request is approved, so it cannot be changed. Ask Purchase to record quotations for it." : "An order was made from this request, so it cannot be changed.");
    }
    if (v.requiredBy && v.requiredBy < today && (!before || before.requiredBy !== v.requiredBy)) throw new UserFacingError("The required-by date is in the past. Please choose today or a later day.");
    const links = await resolveLink(tx, v.link);
    const lines = await checkLines(tx, v.lines);
    if (v.fileIds.length) await checkPurchaseFiles(tx, v.fileIds, "A file could not be found. Please upload it again.");
    if (v.vendorIds.length) await checkPreferredVendors(tx, v.vendorIds, before?.id ?? null);
    const by = await nameOf(tx, userId);
    const row = { deptCode: v.deptCode, title: v.title, reason: v.reason, urgency: v.urgency, requiredBy: v.requiredBy, estimatedPaise: v.estimatedPaise, projectId: links.projectId, leadId: links.leadId };
    let rid = id;
    let requestNo = before?.requestNo ?? "";
    if (before && id) {
      await tx.update(purRequests).set({ ...row, status: "DRAFT", updatedAt: new Date() }).where(eq(purRequests.id, id));
      await tx.delete(purRequestLines).where(eq(purRequestLines.requestId, id));
      await tx.delete(purRequestFiles).where(eq(purRequestFiles.requestId, id));
      await tx.delete(purRequestVendors).where(eq(purRequestVendors.requestId, id));
      await purLog(tx, { type: REQUEST_ENTITY, id }, "changed", `${by} changed purchase request ${requestNo}${before.status === "REJECTED" ? " (it is a draft again)" : ""}.`);
    } else {
      requestNo = await takeNumber(tx, "REQUEST", v.deptCode, today);
      const [made] = await tx.insert(purRequests).values({ ...row, requestNo, requestedBy: userId, requestedByName: by, status: "DRAFT" }).returning({ id: purRequests.id });
      rid = made.id;
      // `via`: somebody else made the draft for this person (the Reorder list's "Send to Purchase"): History says who, and whose list it waits in.
      const madeBy = opts.via ? await nameOf(tx, opts.via) : null;
      await purLog(tx, { type: REQUEST_ENTITY, id: rid }, "created", madeBy ? `${madeBy} sent the Reorder list to Purchase: draft purchase request ${requestNo} for ${v.deptCode} waits in the list of ${by}: ${v.title}.` : `${by} wrote purchase request ${requestNo} for ${v.deptCode}: ${v.title}.`);
    }
    if (lines.length) await tx.insert(purRequestLines).values(lines.map((l, i) => ({ requestId: rid!, lineNo: i + 1, itemId: l.itemId, description: l.description, quantity: l.quantity, unit: l.unit })));
    if (v.fileIds.length) await tx.insert(purRequestFiles).values(v.fileIds.map((fileId) => ({ requestId: rid!, fileId })));
    if (v.vendorIds.length) await tx.insert(purRequestVendors).values(v.vendorIds.map((vendorId) => ({ requestId: rid!, vendorId })));
    return { id: rid!, requestNo };
  });
}

/**
 * Sends the request for approval (row 12). The approval table lets a HOD ask; Admin may also ask for an urgent purchase (urgent
 * procurement is Admin's); the first approval is Accounts, the final one the AGM.
 */
export async function askRequest(db: DB, id: string, userId: string, reason: string): Promise<{ requestId: string }> {
  const why = needReason(reason);
  return db.transaction(async (tx) => {
    const r = await lockRequest(tx, id);
    if (r.status !== "DRAFT") throw new UserFacingError(r.status === "ASKED" ? "This request is already waiting for approval." : "Only a draft request is sent for approval.");
    const lines = await tx.select().from(purRequestLines).where(eq(purRequestLines.requestId, id));
    const problem = readyToAsk({ lines, estimatedPaise: r.estimatedPaise, reason: r.reason });
    if (problem) throw new UserFacingError(problem);
    if (r.requiredBy && r.requiredBy < todayInIndia()) throw new UserFacingError("The required-by date is in the past. Please change it first.");
    // The table's "asked by" column lists the HOD. Admin asks only for an urgent purchase.
    const adminUrgent = await adminMayAskUrgent(tx, userId, r.urgency);
    const req = await raiseFlow(tx, {
      ruleKey: "purchase_request",
      subjectKind: REQUEST_SUBJECT,
      subjectId: id,
      subjectLabel: `Purchase request ${r.requestNo}`,
      link: link(id),
      deptCode: r.deptCode,
      summary: `Purchase request ${r.requestNo}: ${r.title}`,
      reason: why,
      payload: { kind: "REQUEST", requestNo: r.requestNo, urgency: r.urgency, estimatedPaise: r.estimatedPaise, adminUrgent },
      requestedBy: userId,
      checkRequester: !adminUrgent,
    });
    await tx.update(purRequests).set({ status: "ASKED", askedAt: new Date(), updatedAt: new Date() }).where(eq(purRequests.id, id));
    await purLog(tx, { type: REQUEST_ENTITY, id }, "asked", `${await nameOf(tx, userId)} sent purchase request ${r.requestNo} for approval${adminUrgent ? " as an urgent purchase (Admin)" : ""}.`, why);
    return { requestId: req.id };
  });
}

// ---- The answer from the approval table -----------------------------------------------------------------------------------------------

async function lastDecision(tx: Tx, requestId: string) {
  const [s] = await tx.select().from(flowSteps).where(and(eq(flowSteps.requestId, requestId), inArray(flowSteps.action, ["APPROVE", "REJECT", "CANCEL"]))).orderBy(desc(flowSteps.id)).limit(1);
  return s ?? null;
}

export async function applyRequestApproved(tx: Tx, req: FlowRequest) {
  if (!req.subjectId) return;
  const r = await lockRequest(tx, req.subjectId);
  await tx.update(purRequests).set({ status: "APPROVED", decidedAt: new Date(), updatedAt: new Date() }).where(eq(purRequests.id, r.id));
  const last = await lastDecision(tx, req.id);
  await purLog(tx, { type: REQUEST_ENTITY, id: r.id }, "approved", `Purchase request ${r.requestNo} was approved.`, last?.reason);
}

export async function requestEnded(tx: Tx, req: FlowRequest, why: "rejected" | "withdrawn") {
  if (!req.subjectId) return;
  const [r] = await tx.select().from(purRequests).where(eq(purRequests.id, req.subjectId));
  if (!r) return;
  const last = await lastDecision(tx, req.id);
  if (r.status === "ASKED") await tx.update(purRequests).set({ status: why === "rejected" ? "REJECTED" : "DRAFT", decidedAt: why === "rejected" ? new Date() : null, updatedAt: new Date() }).where(eq(purRequests.id, r.id));
  await purLog(tx, { type: REQUEST_ENTITY, id: r.id }, why === "rejected" ? "rejected" : "withdrawn", `Purchase request ${r.requestNo} was ${why}. ${why === "rejected" ? "It can be changed and sent again." : "It is a draft again."}`, last?.reason);
}

/** The last answer given on a request (who, what and why), for the request page. Null when it has not been answered. */
export async function lastRequestAnswer(db: DB | Tx, requestId: string): Promise<{ action: "APPROVE" | "REJECT" | "CANCEL"; reason: string; by: string; at: Date } | null> {
  const [f] = await db.select({ id: flowRequests.id }).from(flowRequests).where(and(eq(flowRequests.subjectKind, REQUEST_SUBJECT), eq(flowRequests.subjectId, requestId))).orderBy(desc(flowRequests.requestedAt)).limit(1);
  if (!f) return null;
  const [s] = await db
    .select({ action: flowSteps.action, reason: flowSteps.reason, by: appUsers.fullName, at: flowSteps.at })
    .from(flowSteps)
    .innerJoin(appUsers, eq(appUsers.id, flowSteps.userId))
    .where(and(eq(flowSteps.requestId, f.id), inArray(flowSteps.action, ["APPROVE", "REJECT", "CANCEL"])))
    .orderBy(desc(flowSteps.id))
    .limit(1);
  return s ? { action: s.action as "APPROVE" | "REJECT" | "CANCEL", reason: s.reason ?? "", by: s.by, at: s.at } : null;
}

/** The waiting approval request of a purchase request (if any). */
export async function openRequestFlow(db: DB | Tx, requestId: string) {
  const [r] = await db
    .select({ id: flowRequests.id })
    .from(flowRequests)
    .where(and(eq(flowRequests.subjectKind, REQUEST_SUBJECT), eq(flowRequests.subjectId, requestId), eq(flowRequests.status, "WAITING")))
    .orderBy(desc(flowRequests.requestedAt))
    .limit(1);
  return r ?? null;
}
