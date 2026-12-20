/**
 * What the Purchase screens read (Module 8): the signed-in person is checked first (a switched-off module has no permissions, so
 * every loader refuses), then each loader reads one screen's data and what this person may do with it.
 */
import "server-only";
import { asc, eq } from "drizzle-orm";
import { connection } from "next/server";
import { db } from "@/db";
import { flowLineFor, mayAsk } from "@/db/flow-writer";
import { masterChoices } from "@/db/purchase-item-writer";
import { openVendorRequest } from "@/db/purchase-vendor-writer";
import { files, invCategories, invSuppliers, vendors } from "@/db/schema";
import { purVendorProfiles, purVendorServices } from "@/db/schema-purchase";
import { can } from "@/lib/auth/can";
import { need } from "@/lib/auth/guard";
import { emptyVendorInput, type VendorState, type VendorStatus } from "@/lib/purchase/vendors";
import type { PurchaseSettingsView, VendorListView, VendorView } from "@/lib/purchase/views";

export const isUuid = (v: string | null | undefined): v is string => !!v && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);
const str = (v: string | number | null | undefined) => (v == null ? "" : String(v));

// ---- Vendors ------------------------------------------------------------------------------------------------------------------------------

export async function getVendorList(): Promise<VendorListView> {
  await connection();
  const me = await need("purchase.view");
  const [rows, services] = await Promise.all([
    db.select({ v: vendors, p: purVendorProfiles }).from(vendors).leftJoin(purVendorProfiles, eq(purVendorProfiles.vendorId, vendors.id)).orderBy(asc(vendors.name)),
    db.select({ vendorId: purVendorServices.vendorId, label: purVendorServices.label }).from(purVendorServices).orderBy(asc(purVendorServices.label)),
  ]);
  const byVendor = new Map<string, string[]>();
  for (const s of services) byVendor.set(s.vendorId, [...(byVendor.get(s.vendorId) ?? []), s.label]);
  return {
    can: { edit: can(me, "purchase.vendors") },
    rows: rows.map(({ v, p }) => ({
      id: v.id,
      name: v.name,
      state: (p?.status as VendorStatus | undefined) ?? "NONE",
      isActive: v.isActive,
      inactiveReason: p?.inactiveReason ?? null,
      services: byVendor.get(v.id) ?? [],
      phone: v.phone,
      email: v.email,
      postAuditScore: p?.postAuditScore ?? null,
      agreementSignedOn: p?.agreementSignedOn ?? null,
      hasAgreement: !!p?.agreementFileId,
    })),
  };
}

/** One vendor to read or edit; id "new" gives the empty form. Null when there is no such vendor. */
export async function getVendorPage(id: string): Promise<VendorView | null> {
  await connection();
  const me = await need("purchase.view");
  const categories = (await db.select({ id: invCategories.id, name: invCategories.name }).from(invCategories).where(eq(invCategories.isActive, true)).orderBy(asc(invCategories.sortOrder), asc(invCategories.name)));
  const canEdit = can(me, "purchase.vendors");
  if (id === "new") {
    if (!canEdit) return null;
    return { id: "new", state: "NONE", isActive: true, inactiveReason: null, approvedAt: null, approvedByName: null, values: emptyVendorInput(), services: [], agreementFile: null, categories, waiting: null, suppliers: [], can: { edit: true, ask: false } };
  }
  if (!isUuid(id)) return null;
  const [row] = await db.select({ v: vendors, p: purVendorProfiles }).from(vendors).leftJoin(purVendorProfiles, eq(purVendorProfiles.vendorId, vendors.id)).where(eq(vendors.id, id));
  if (!row) return null;
  const { v, p } = row;
  const [services, suppliers, open, agreement] = await Promise.all([
    db.select().from(purVendorServices).where(eq(purVendorServices.vendorId, id)).orderBy(asc(purVendorServices.label)),
    db.select({ id: invSuppliers.id, name: invSuppliers.name }).from(invSuppliers).where(eq(invSuppliers.vendorId, id)).orderBy(asc(invSuppliers.name)),
    openVendorRequest(db, id),
    p?.agreementFileId ? db.select({ id: files.id, name: files.fileName }).from(files).where(eq(files.id, p.agreementFileId)) : Promise.resolve([]),
  ]);
  const line = open ? await flowLineFor(db, open.id, me.id) : null;
  const payload = (open?.payload ?? null) as { kind?: string; services?: { label: string }[] } | null;
  const state: VendorState = (p?.status as VendorStatus | undefined) ?? "NONE";
  return {
    id,
    state,
    isActive: v.isActive,
    inactiveReason: p?.inactiveReason ?? null,
    approvedAt: iso(p?.approvedAt),
    approvedByName: p?.approvedByName ?? null,
    values: {
      name: v.name, phone: str(v.phone), email: str(v.email), address: str(v.address), contactPerson: str(p?.contactPerson), designation: str(p?.designation),
      mobile: str(p?.mobile), landline: str(p?.landline), turnover: str(p?.turnover), employees: str(p?.employees), scopeOfSupply: str(p?.scopeOfSupply),
      certification: str(p?.certification), pan: str(p?.pan), cin: str(p?.cin), gstin: str(p?.gstin), customerDetails: str(p?.customerDetails),
      machineryDetails: str(p?.machineryDetails), termsPayment: str(p?.termsPayment), termsDelivery: str(p?.termsDelivery), termsForwarding: str(p?.termsForwarding),
      termsTesting: str(p?.termsTesting), termsOther: str(p?.termsOther), auditObservation: str(p?.auditObservation), qualitySystem: str(p?.qualitySystem),
      orderHandling: str(p?.orderHandling), materialHandling: str(p?.materialHandling), postAuditScore: str(p?.postAuditScore), approvalComments: str(p?.approvalComments),
      auditedBy: str(p?.auditedBy), agreementSignedOn: str(p?.agreementSignedOn), agreementFileId: p?.agreementFileId ?? null,
    },
    services: services.map((s) => ({ label: s.label, categoryId: s.categoryId })),
    agreementFile: agreement[0] ?? null,
    categories,
    waiting: open && line ? { kind: payload?.kind === "SERVICES" ? "SERVICES" : "REGISTER", line: line.waitingFor, requestId: open.id, services: payload?.services?.map((s) => s.label) ?? null } : null,
    suppliers,
    can: { edit: canEdit, ask: canEdit && (await mayAsk(db, "vendor_registration", me.id)) },
  };
}

// ---- Settings > Purchase ----------------------------------------------------------------------------------------------------------------

export async function getPurchaseSettingsPage(): Promise<PurchaseSettingsView> {
  await connection();
  const me = await need(["purchase.settings", "purchase.import"]);
  return { can: { settings: can(me, "purchase.settings"), import: can(me, "purchase.import") }, choices: await masterChoices(db) };
}
