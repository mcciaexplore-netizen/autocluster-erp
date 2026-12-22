"use server";

/**
 * Purchase, Vendors (Module 8): register a vendor, list the services they may provide, send the registration for approval (row 16),
 * change an approved vendor's services (also through row 16), and make a vendor inactive or active again. Nothing is deleted.
 */
import "@/db/flow-hooks";
import { z } from "zod";
import { db } from "@/db";
import { askServicesChange, askVendorApproval, saveVendorProfile, setVendorActive } from "@/db/purchase-vendor-writer";
import { runAction, uuid } from "@/lib/actions/run-action";
import type { VendorInput, VendorService } from "@/lib/purchase/vendors";

const FIELDS = [
  "name", "phone", "email", "address", "contactPerson", "designation", "mobile", "landline", "turnover", "employees", "scopeOfSupply",
  "certification", "pan", "cin", "gstin", "customerDetails", "machineryDetails", "termsPayment", "termsDelivery", "termsForwarding",
  "termsTesting", "termsOther", "auditObservation", "qualitySystem", "orderHandling", "materialHandling", "postAuditScore",
  "approvalComments", "auditedBy", "agreementSignedOn",
] as const;
const text = z.string().max(4000);
const vendorInput = z.object({
  ...(Object.fromEntries(FIELDS.map((f) => [f, text.optional()])) as Record<(typeof FIELDS)[number], z.ZodOptional<z.ZodString>>),
  agreementFileId: uuid.nullable().optional(),
});
const service = z.object({ label: z.string().max(400), categoryId: uuid.nullable().optional() });
const services = z.array(service).max(200);
const why = z.string().max(2000);

/** Registers a vendor (id empty) or saves a vendor's registration. The services are the vendor's list (not sent for an approved vendor). */
export async function savePurchaseVendorAction(id: string | null, input: z.input<typeof vendorInput>, list: z.input<typeof services> | null) {
  return runAction(
    "purchase.vendors",
    async (me) => {
      const vendorId = id ? uuid.parse(id) : null;
      const data = vendorInput.parse(input) as Partial<VendorInput>;
      const l = list === null ? null : (services.parse(list) as Partial<VendorService>[]);
      return saveVendorProfile(db, vendorId, data, l, me.id);
    },
    { module: "purchase" },
  );
}

/** Sends the registration for approval (the approval table's row 16). */
export async function askVendorApprovalAction(id: string, reason: string) {
  return runAction("purchase.vendors", async (me) => askVendorApproval(db, uuid.parse(id), me.id, why.parse(reason)), { module: "purchase" });
}

/** Asks to change the services an approved vendor may provide (also row 16); the vendor keeps the old list until it is approved. */
export async function askServicesChangeAction(id: string, list: z.input<typeof services>, reason: string) {
  return runAction("purchase.vendors", async (me) => askServicesChange(db, uuid.parse(id), services.parse(list) as Partial<VendorService>[], me.id, why.parse(reason)), { module: "purchase" });
}

/** Makes a vendor inactive (a reason is needed) or active again. Vendors are never deleted. */
export async function setVendorActiveAction(id: string, active: boolean, reason: string) {
  return runAction("purchase.vendors", async (me) => setVendorActive(db, uuid.parse(id), z.boolean().parse(active), me.id, why.parse(reason)), { module: "purchase" });
}
