"use server";

/** Admin's monthly rent bills (stage A3): make the month's drafts, add or leave out a missing electricity line, link a tenant to a company, and the rent bill settings. */
import { z } from "zod";
import { db } from "@/db";
import { saveBillSettings } from "@/db/admin-bill-settings";
import { linkTenantCompany } from "@/db/admin-party-company";
import { addElectricityToBill, leaveElectricityOut, makeRentDrafts, refreshRentBill } from "@/db/admin-rent-bill-writer";
import { runAction, uuid } from "@/lib/actions/run-action";
import { runAdmin } from "@/lib/admin/run";

export async function makeRentDraftsAction(data: unknown) {
  return runAdmin(async (me) => {
    const v = z.object({ month: z.string().regex(/^\d{4}-\d{2}-01$/, "Please choose a month.") }).parse(data);
    return makeRentDrafts(db, me.id, { month: v.month });
  }, "admin.manage", "make or change rent bills");
}

export async function addElectricityToBillAction(data: unknown) {
  return runAdmin(async (me) => {
    const v = z.object({ billId: uuid }).parse(data);
    await addElectricityToBill(db, v.billId, me.id);
    return {};
  }, "admin.manage", "make or change rent bills");
}

/** Works a draft's electricity and the buyer's GST number out again (only a draft that is not raised). */
export async function refreshRentBillAction(data: unknown) {
  return runAdmin(async (me) => {
    const v = z.object({ billId: uuid }).parse(data);
    return refreshRentBill(db, v.billId, me.id);
  }, "admin.manage", "make or change rent bills");
}

export async function leaveElectricityOutAction(data: unknown) {
  return runAdmin(async (me) => {
    const v = z.object({ billId: uuid, reason: z.string().max(1000) }).parse(data);
    await leaveElectricityOut(db, v.billId, v.reason, me.id);
    return {};
  }, "admin.manage", "make or change rent bills");
}

export async function linkTenantCompanyAction(data: unknown) {
  return runAdmin(async (me) => {
    const v = z.object({ tenantId: uuid, companyId: uuid }).parse(data);
    await linkTenantCompany(db, v.tenantId, v.companyId, me.id);
    return {};
  }, "admin.manage", "link a tenant to a company");
}

/** Admin and Accounts may both set these (Accounts own the tax parts). */
export async function saveRentBillSettingsAction(data: unknown) {
  return runAction(
    ["admin.settings", "invoicing.settings"],
    async () => {
      const v = z
        .object({
          deptCode: z.string().max(40).nullable(),
          placeOfSupplyCode: z.string().max(2).nullable(),
          rentHsnSac: z.string().max(20),
          rentGstPct: z.number().nullable(),
          electricityHsnSac: z.string().max(20),
          electricityGstPct: z.number().nullable(),
          creditDays: z.number().nullable(),
        })
        .parse(data);
      await saveBillSettings(db, v);
      return {};
    },
    { module: "admin" },
  );
}
