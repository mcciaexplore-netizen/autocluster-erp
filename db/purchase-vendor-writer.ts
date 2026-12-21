/**
 * Vendors (Module 8, part A). The vendors table stays the one vendor list; this adds the supplier registration (pur_vendor_profiles)
 * and the services a vendor may provide (pur_vendor_services), and the approval of both through the approval table's row 16
 * ("vendor_registration"). Nothing is deleted: a vendor is deactivated, with a reason, and can be activated again.
 *
 * Who may do what is decided by the actions (lib/actions/purchase-vendors.ts); this file keeps the rules of the data. Free of Next.js
 * imports so scripts and tests can use it.
 */
import { and, asc, desc, eq, inArray, ne, sql } from "drizzle-orm";
import { cleanServices, changedFields, cleanVendorInput, listWords, readyForApproval, type VendorInput, type VendorService, type VendorValues } from "@/lib/purchase/vendors";
import type { DB, Tx } from "./client";
import { raiseFlow } from "./flow-writer";
import { checkPurchaseFiles, needReason, nameOf, plain, purLog, VENDOR_ENTITY, VENDOR_SUBJECT } from "./purchase-common";
import { UserFacingError } from "./quote-writer";
import { flowRequests, flowSteps, invCategories, invSuppliers, vendors, type FlowRequest } from "./schema";
import { purOrders, purVendorProfiles, purVendorServices, type PurVendorProfile } from "./schema-purchase";

const link = (id: string) => `/purchase/vendors/${id}`;
const NOT_FOUND = "This vendor could not be found.";

async function lockVendor(tx: Tx, id: string) {
  const [v] = await tx.select().from(vendors).where(eq(vendors.id, id)).for("update");
  if (!v) throw new UserFacingError(NOT_FOUND);
  const [p] = await tx.select().from(purVendorProfiles).where(eq(purVendorProfiles.vendorId, id));
  return { v, p: p ?? null };
}

async function servicesOf(tx: DB | Tx, vendorId: string): Promise<VendorService[]> {
  const rows = await tx.select().from(purVendorServices).where(eq(purVendorServices.vendorId, vendorId)).orderBy(asc(purVendorServices.label));
  return rows.map((r) => ({ label: r.label, categoryId: r.categoryId }));
}

/** A service picked from an item group must be a real one; the label stays whatever the person left it as. */
async function checkCategories(tx: DB | Tx, list: VendorService[]) {
  const ids = [...new Set(list.map((s) => s.categoryId).filter((x): x is string => !!x))];
  if (!ids.length) return;
  const found = await tx.select({ id: invCategories.id }).from(invCategories).where(inArray(invCategories.id, ids));
  if (found.length !== ids.length) throw new UserFacingError("An item group could not be found. Please choose it again.");
}

async function writeServices(tx: Tx, vendorId: string, list: VendorService[]) {
  await tx.delete(purVendorServices).where(eq(purVendorServices.vendorId, vendorId));
  if (list.length) await tx.insert(purVendorServices).values(list.map((s) => ({ vendorId, label: s.label, categoryId: s.categoryId })));
}

const sameServices = (a: VendorService[], b: VendorService[]) => {
  const key = (l: VendorService[]) => l.map((s) => s.label.toLowerCase()).sort().join("\u0001");
  return key(a) === key(b);
};

async function nameTaken(tx: DB | Tx, name: string, exceptId: string | null): Promise<boolean> {
  const rows = await tx
    .select({ id: vendors.id })
    .from(vendors)
    .where(exceptId ? and(sql`lower(${vendors.name}) = ${name.toLowerCase()}`, ne(vendors.id, exceptId)) : sql`lower(${vendors.name}) = ${name.toLowerCase()}`)
    .limit(1);
  return rows.length > 0;
}

const profileColumns = (x: VendorValues) => ({
  contactPerson: x.contactPerson, designation: x.designation, mobile: x.mobile, landline: x.landline, turnover: x.turnover, employees: x.employees,
  scopeOfSupply: x.scopeOfSupply, certification: x.certification, pan: x.pan, cin: x.cin, gstin: x.gstin, customerDetails: x.customerDetails,
  machineryDetails: x.machineryDetails, termsPayment: x.termsPayment, termsDelivery: x.termsDelivery, termsForwarding: x.termsForwarding,
  termsTesting: x.termsTesting, termsOther: x.termsOther, auditObservation: x.auditObservation, qualitySystem: x.qualitySystem,
  orderHandling: x.orderHandling, materialHandling: x.materialHandling, postAuditScore: x.postAuditScore, approvalComments: x.approvalComments,
  auditedBy: x.auditedBy, agreementSignedOn: x.agreementSignedOn, agreementFileId: x.agreementFileId,
});

/**
 * Registers a new vendor, or saves the registration of an existing one (a vendor Projects already knows has no registration yet: the
 * first save makes it). A registration waiting for approval is not changed (withdraw it first); an approved vendor keeps its services
 * unless the change is approved too (askServicesChange).
 */
export async function saveVendorProfile(db: DB, vendorId: string | null, raw: Partial<VendorInput>, rawServices: Partial<VendorService>[] | null, userId: string): Promise<{ id: string }> {
  const x = plain(() => cleanVendorInput(raw));
  const services = rawServices ? plain(() => cleanServices(rawServices)) : null;
  return db.transaction(async (tx) => {
    if (await nameTaken(tx, x.name, vendorId)) throw new UserFacingError("There is already a vendor with this name.");
    await checkCategories(tx, services ?? []);
    if (x.agreementFileId) await checkPurchaseFiles(tx, [x.agreementFileId], "The agreement file could not be found. Please upload it again.");
    const by = await nameOf(tx, userId);
    if (!vendorId) {
      const [v] = await tx.insert(vendors).values({ name: x.name, phone: x.phone, email: x.email, address: x.address, isActive: true }).returning({ id: vendors.id });
      await tx.insert(purVendorProfiles).values({ vendorId: v.id, status: "DRAFT", registeredBy: userId, ...profileColumns(x) });
      if (services?.length) await writeServices(tx, v.id, services);
      await purLog(tx, { type: VENDOR_ENTITY, id: v.id }, "registered", `${by} added vendor ${x.name} (a draft, not yet approved).`);
      return { id: v.id };
    }
    const { v, p } = await lockVendor(tx, vendorId);
    if (p?.status === "ASKED") throw new UserFacingError("This vendor is waiting for approval, so it cannot be changed now. Withdraw the request first (My approvals).");
    const oldServices = await servicesOf(tx, vendorId);
    const approved = p?.status === "APPROVED";
    if (approved && services && !sameServices(services, oldServices)) {
      throw new UserFacingError("The services of an approved vendor change only when the approval table says so. Use \"Ask to change the services\".");
    }
    await tx.update(vendors).set({ name: x.name, phone: x.phone, email: x.email, address: x.address, updatedAt: new Date() }).where(eq(vendors.id, vendorId));
    if (p) await tx.update(purVendorProfiles).set({ ...profileColumns(x), updatedAt: new Date() }).where(eq(purVendorProfiles.vendorId, vendorId));
    else await tx.insert(purVendorProfiles).values({ vendorId, status: "DRAFT", registeredBy: userId, ...profileColumns(x) });
    const newServices = approved || !services ? oldServices : services;
    if (!approved && services) await writeServices(tx, vendorId, services);
    const before: Partial<Record<keyof VendorValues, unknown>> = { name: v.name, phone: v.phone, email: v.email, address: v.address, ...(p ?? {}) };
    const changed = changedFields(before, x);
    if (!sameServices(oldServices, newServices)) changed.push("services");
    if (!p) {
      await purLog(tx, { type: VENDOR_ENTITY, id: vendorId }, "registration started", `${by} started the registration of vendor ${x.name}.`);
    } else if (changed.length) {
      await purLog(tx, { type: VENDOR_ENTITY, id: vendorId }, "changed", `${by} changed ${listWords(changed)} of vendor ${x.name}.`);
    }
    return { id: vendorId };
  });
}

/** Sends the registration for approval (row 16). Draft or not-approved vendors only. */
export async function askVendorApproval(db: DB, vendorId: string, userId: string, reason: string): Promise<{ requestId: string }> {
  const why = needReason(reason);
  return db.transaction(async (tx) => {
    const { v, p } = await lockVendor(tx, vendorId);
    if (!p) throw new UserFacingError("Please fill in and save the registration first.");
    if (p.status === "ASKED") throw new UserFacingError("This vendor is already waiting for approval.");
    if (p.status === "APPROVED") throw new UserFacingError("This vendor is already approved.");
    if (!v.isActive) throw new UserFacingError("This vendor is inactive. Make it active again first.");
    const services = await servicesOf(tx, vendorId);
    const problem = readyForApproval({ name: v.name, services, contact: v.phone || v.email || p.mobile });
    if (problem) throw new UserFacingError(problem);
    const req = await raiseFlow(tx, {
      ruleKey: "vendor_registration",
      subjectKind: VENDOR_SUBJECT,
      subjectId: vendorId,
      subjectLabel: `Vendor ${v.name}`,
      link: link(vendorId),
      summary: `Registration of vendor ${v.name} and the services they may provide`,
      reason: why,
      payload: { kind: "REGISTER" },
      requestedBy: userId,
    });
    await tx.update(purVendorProfiles).set({ status: "ASKED", updatedAt: new Date() }).where(eq(purVendorProfiles.vendorId, vendorId));
    await purLog(tx, { type: VENDOR_ENTITY, id: vendorId }, "asked", `${await nameOf(tx, userId)} asked for approval of vendor ${v.name}.`, why);
    return { requestId: req.id };
  });
}

/** An approved vendor's services change only through the same approval: the new list waits in the request until it is approved. */
export async function askServicesChange(db: DB, vendorId: string, rawServices: Partial<VendorService>[], userId: string, reason: string): Promise<{ requestId: string }> {
  const why = needReason(reason);
  const services = plain(() => cleanServices(rawServices));
  if (!services.length) throw new UserFacingError("Please list at least one service or item group.");
  return db.transaction(async (tx) => {
    const { v, p } = await lockVendor(tx, vendorId);
    if (p?.status !== "APPROVED") throw new UserFacingError("Only an approved vendor's services are changed this way. For any other vendor, change the list and save.");
    await checkCategories(tx, services);
    if (sameServices(services, await servicesOf(tx, vendorId))) throw new UserFacingError("The list is the same as it is now.");
    const req = await raiseFlow(tx, {
      ruleKey: "vendor_registration",
      subjectKind: VENDOR_SUBJECT,
      subjectId: vendorId,
      subjectLabel: `Vendor ${v.name}`,
      link: link(vendorId),
      summary: `Change of the services vendor ${v.name} may provide`,
      reason: why,
      payload: { kind: "SERVICES", services },
      requestedBy: userId,
    });
    await purLog(tx, { type: VENDOR_ENTITY, id: vendorId }, "services asked", `${await nameOf(tx, userId)} asked to change the services of vendor ${v.name} to: ${services.map((s) => s.label).join(", ")}.`, why);
    return { requestId: req.id };
  });
}

// ---- Active or not -------------------------------------------------------------------------------------------------------------------------

/** Orders that are still going to the vendor (not closed, cancelled or refused). */
export const OPEN_ORDER_STATUSES = ["DRAFT", "ASKED", "APPROVED"] as const;

/** A vendor is never deleted. Deactivating needs a reason; it is refused while an order to this vendor is still open. */
export async function setVendorActive(db: DB, vendorId: string, active: boolean, userId: string, reason: string) {
  const why = needReason(reason);
  return db.transaction(async (tx) => {
    const { v, p } = await lockVendor(tx, vendorId);
    if (v.isActive === active) throw new UserFacingError(active ? "This vendor is already active." : "This vendor is already inactive.");
    if (!active) {
      const open = await tx.select({ no: purOrders.poNo }).from(purOrders).where(and(eq(purOrders.vendorId, vendorId), inArray(purOrders.status, [...OPEN_ORDER_STATUSES]))).limit(3);
      if (open.length) throw new UserFacingError(`This vendor still has open purchase orders (${open.map((o) => o.no).join(", ")}). Close or cancel them first.`);
    }
    await tx.update(vendors).set({ isActive: active, updatedAt: new Date() }).where(eq(vendors.id, vendorId));
    if (p) await tx.update(purVendorProfiles).set({ inactiveReason: active ? null : why, updatedAt: new Date() }).where(eq(purVendorProfiles.vendorId, vendorId));
    else await tx.insert(purVendorProfiles).values({ vendorId, status: "DRAFT", registeredBy: userId, inactiveReason: active ? null : why });
    await purLog(tx, { type: VENDOR_ENTITY, id: vendorId }, active ? "activated" : "deactivated", `${await nameOf(tx, userId)} ${active ? "made vendor " + v.name + " active again" : "made vendor " + v.name + " inactive"}.`, why);
  });
}

// ---- Can an order go to this vendor? --------------------------------------------------------------------------------------------------------

const standingOf = async (db: DB | Tx, vendorId: string) =>
  (await db.select({ name: vendors.name, isActive: vendors.isActive, status: purVendorProfiles.status }).from(vendors).leftJoin(purVendorProfiles, eq(purVendorProfiles.vendorId, vendors.id)).where(eq(vendors.id, vendorId)))[0];

/** Why goods cannot be received from this vendor without an order (an emergency receipt), or null when they can: the same standard as an order, active and approved. */
export async function vendorReceiptProblem(db: DB | Tx, vendorId: string): Promise<string | null> {
  const v = await standingOf(db, vendorId);
  if (!v) return NOT_FOUND;
  if (!v.isActive) return `${v.name} is inactive, so goods cannot be received from them.`;
  if (v.status !== "APPROVED") return `${v.name} is not an approved vendor yet, so an emergency receipt cannot be made out to them. Register them and get the registration approved first (Purchase > Vendors).`;
  return null;
}

/** Why an order cannot go to this vendor (plain words), or null when it can: it must be active and approved. */
export async function vendorOrderProblem(db: DB | Tx, vendorId: string): Promise<string | null> {
  const v = await standingOf(db, vendorId);
  if (!v) return NOT_FOUND;
  if (!v.isActive) return `${v.name} is inactive, so an order cannot go to them.`;
  if (v.status !== "APPROVED") return `${v.name} is not an approved vendor yet. Register them and get the registration approved first (Purchase > Vendors).`;
  return null;
}

// ---- The answer from the approval table -------------------------------------------------------------------------------------------------

async function lastDecision(tx: Tx, requestId: string) {
  const [s] = await tx.select().from(flowSteps).where(and(eq(flowSteps.requestId, requestId), inArray(flowSteps.action, ["APPROVE", "REJECT", "CANCEL"]))).orderBy(desc(flowSteps.id)).limit(1);
  return s ?? null;
}

const kindOf = (req: FlowRequest) => (req.payload as { kind?: string } | null)?.kind;

/** Links Inventory's supplier of the same name (not yet linked) to this vendor, so one company is one record. */
export async function linkSuppliersByName(tx: DB | Tx, vendorId: string, name: string): Promise<number> {
  const r = await tx
    .update(invSuppliers)
    .set({ vendorId })
    .where(and(sql`lower(btrim(${invSuppliers.name})) = ${name.trim().toLowerCase()}`, sql`${invSuppliers.vendorId} is null`))
    .returning({ id: invSuppliers.id });
  return r.length;
}

export async function applyVendorApproved(tx: Tx, req: FlowRequest) {
  if (!req.subjectId) return;
  const { v, p } = await lockVendor(tx, req.subjectId);
  const last = await lastDecision(tx, req.id);
  const approver = last ? await nameOf(tx, last.userId) : "";
  if (kindOf(req) === "SERVICES") {
    const list = cleanServices(((req.payload as { services?: VendorService[] } | null)?.services) ?? []);
    await checkCategories(tx, list);
    await writeServices(tx, v.id, list);
    await purLog(tx, { type: VENDOR_ENTITY, id: v.id }, "services approved", `The change of services of vendor ${v.name} was approved. They may now provide: ${list.map((s) => s.label).join(", ")}.`);
    return;
  }
  const now = new Date();
  if (p) await tx.update(purVendorProfiles).set({ status: "APPROVED", approvedAt: now, approvedByName: approver || null, updatedAt: now }).where(eq(purVendorProfiles.vendorId, v.id));
  else await tx.insert(purVendorProfiles).values({ vendorId: v.id, status: "APPROVED", approvedAt: now, approvedByName: approver || null });
  const linked = await linkSuppliersByName(tx, v.id, v.name);
  await purLog(tx, { type: VENDOR_ENTITY, id: v.id }, "approved", `Vendor ${v.name} was approved${linked ? ` and linked to ${linked} Inventory supplier${linked > 1 ? "s" : ""} of the same name` : ""}.`);
}

export async function vendorRequestEnded(tx: Tx, req: FlowRequest, why: "rejected" | "withdrawn") {
  if (!req.subjectId) return;
  const [v] = await tx.select().from(vendors).where(eq(vendors.id, req.subjectId));
  if (!v) return;
  const last = await lastDecision(tx, req.id);
  if (kindOf(req) === "SERVICES") {
    await purLog(tx, { type: VENDOR_ENTITY, id: v.id }, why === "rejected" ? "services refused" : "services withdrawn", `The change of services of vendor ${v.name} was ${why}. The list stays as it was.`, last?.reason);
    return;
  }
  const [p] = await tx.select().from(purVendorProfiles).where(eq(purVendorProfiles.vendorId, v.id));
  if (p?.status === "ASKED") {
    await tx.update(purVendorProfiles).set({ status: why === "rejected" ? "REJECTED" : "DRAFT", updatedAt: new Date() }).where(eq(purVendorProfiles.vendorId, v.id));
  }
  await purLog(tx, { type: VENDOR_ENTITY, id: v.id }, why === "rejected" ? "not approved" : "withdrawn", `The registration of vendor ${v.name} was ${why === "rejected" ? "not approved" : "withdrawn"}.`, last?.reason);
}

/** The waiting request (if any) for a vendor: who it waits for is read by the page through the flow line. */
export async function openVendorRequest(db: DB | Tx, vendorId: string) {
  const [r] = await db
    .select({ id: flowRequests.id, payload: flowRequests.payload })
    .from(flowRequests)
    .where(and(eq(flowRequests.subjectKind, VENDOR_SUBJECT), eq(flowRequests.subjectId, vendorId), eq(flowRequests.status, "WAITING")))
    .orderBy(desc(flowRequests.requestedAt))
    .limit(1);
  return r ?? null;
}

export type { PurVendorProfile };
