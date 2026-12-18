"use server";

import { randomInt } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/db";
import { writeAudit } from "@/db/payadv/config-writer";
import { enrolErpUsers } from "@/db/payadv/enrol-writer";
import { addOrganizationAdmin, createOrganizationWithAdmin, ensureAdminPlatformAccess, ensureAllRolesPaymentDeskAccess, resetOrganizationAdminPassword, setOrganizationActive, updateOrganizationDetails } from "@/db/payadv/platform-writer";
import { UserFacingError } from "@/db/quote-writer";
import type { CurrentUser } from "@/lib/auth/current-user";
import { temporaryPassword } from "@/lib/auth/password-rules";
import { auth } from "@/lib/auth/server";
import { ENROL_MAX_IDS } from "@/lib/payadv/admin/enrol";
import { failureMessage, type ActionResult } from "@/lib/payadv/admin/result";
import { allowPlatform } from "@/lib/payadv/context";

const tempPassword = () => temporaryPassword((n) => randomInt(n));

/** Every action here needs ERP1's "payadv.platform" permission (not an organisation role). */
async function run<T>(fn: (me: CurrentUser) => Promise<T>): Promise<ActionResult<T>> {
  const g = await allowPlatform();
  if (!g.ok) return { ok: false, message: g.message };
  try {
    const data = await fn(g.me);
    revalidatePath("/payment-desk", "layout");
    return { ok: true, data };
  } catch (e) {
    if (!(e instanceof UserFacingError) && !(e instanceof z.ZodError)) console.error("payadv platform", e);
    return { ok: false, message: failureMessage(e) };
  }
}

const actor = (me: CurrentUser) => ({ name: me.name, userId: me.id });
const id = z.string().uuid("This organisation could not be found. Please refresh the page.");
const text = (max: number) => z.string().max(max, "One of the entries is too long.");
const details = {
  name: text(200),
  address: text(500).optional(),
  email: text(200).nullable().optional(),
  phone: text(40).nullable().optional(),
  gstin: text(20).nullable().optional(),
  letterheadTitle: text(200).nullable().optional(),
  formNumber: text(60).nullable().optional(),
};
const detailsSchema = z.object(details);
const adminSchema = z.object({ name: text(200), email: text(200), mobile: text(30).nullable().optional() });
const createSchema = z.object({ org: detailsSchema.extend({ code: text(40) }), admin: adminSchema });

/** Gives the ERP1 "Admin" role access to the Payment Desk (and its platform screens) when it lacks it. */
export async function ensureAdminPlatformAccessAction() {
  return run(async () => ensureAdminPlatformAccess(db));
}

/** Gives EVERY ERP role access to the Payment Desk (the door only; Admin also gets the platform screens). For ERP databases made before every role had it. */
export async function ensureAllRolesPaymentDeskAccessAction() {
  return run(async () => ensureAllRolesPaymentDeskAccess(db));
}

const roleIdSchema = z.string().uuid("The role you chose could not be found. Please refresh the page.");
const personIdsSchema = z.array(z.string().uuid("One of the people could not be found. Please refresh the page.")).min(1, "Choose at least one person.").max(ENROL_MAX_IDS, `Choose at most ${ENROL_MAX_IDS} people at a time, or use "Add everyone".`);

/** Puts the chosen ERP sign-ins into the organisation with ONE organisation role. Already-active members are skipped and keep their roles. */
export async function enrolErpUsersAction(orgId: string, appUserIds: string[], roleId: string) {
  return run(async (me) => enrolErpUsers(db, id.parse(orgId), { appUserIds: personIdsSchema.parse(appUserIds), roleId: roleIdSchema.parse(roleId) }, actor(me)));
}

/** "Add everyone with an ERP sign-in": `expectedCount` is the number the person was shown; the request is refused if it has changed. */
export async function enrolEveryErpUserAction(orgId: string, roleId: string, expectedCount: number) {
  return run(async (me) => enrolErpUsers(db, id.parse(orgId), { appUserIds: "ALL", roleId: roleIdSchema.parse(roleId), expectedCount: z.number().int().min(0).parse(expectedCount) }, actor(me)));
}

/** A new organisation and its first administrator, in one step. The temporary password is returned once. */
export async function createOrganizationAction(input: z.input<typeof createSchema>) {
  return run(async (me) => {
    const v = createSchema.parse(input);
    const r = await createOrganizationWithAdmin(db, auth, v.org, v.admin, tempPassword);
    await writeAudit(db, r.org.id, actor(me), "ORG_CREATED", { code: r.org.code, firstAdministrator: r.admin.name });
    return { orgId: r.org.id, orgName: r.org.name, adminName: r.admin.name, adminEmail: r.admin.email, tempPassword: r.admin.tempPassword };
  });
}

/** The organisation's details. The code is never changed. */
export async function updateOrganizationAction(orgId: string, input: z.input<typeof detailsSchema>) {
  return run(async (me) => {
    const org = await updateOrganizationDetails(db, id.parse(orgId), detailsSchema.parse(input));
    await writeAudit(db, org.id, actor(me), "ORG_DETAILS_CHANGED", { by: "platform administrator" });
    return { name: org.name };
  });
}

export async function setOrganizationActiveAction(orgId: string, active: boolean) {
  return run(async (me) => {
    const org = await setOrganizationActive(db, id.parse(orgId), z.boolean().parse(active));
    await writeAudit(db, org.id, actor(me), active ? "ORG_SWITCHED_ON" : "ORG_SWITCHED_OFF", {});
    return { name: org.name, isActive: org.isActive };
  });
}

/** Another administrator for the organisation. The temporary password is returned once. */
export async function addOrganizationAdminAction(orgId: string, input: z.input<typeof adminSchema>) {
  return run(async (me) => {
    const oid = id.parse(orgId);
    const r = await addOrganizationAdmin(db, auth, oid, adminSchema.parse(input), tempPassword);
    await writeAudit(db, oid, actor(me), "ADMIN_ADDED_BY_PLATFORM", { administrator: r.name });
    return { name: r.name, tempPassword: r.tempPassword };
  });
}

/** A new temporary password for one of the organisation's administrators (returned once). */
export async function resetOrganizationAdminPasswordAction(orgId: string, memberId: string) {
  return run(async (me) => {
    const oid = id.parse(orgId);
    const r = await resetOrganizationAdminPassword(db, auth, oid, id.parse(memberId), tempPassword);
    await writeAudit(db, oid, actor(me), "MEMBER_PASSWORD_RESET", { member: r.name, by: "platform administrator" });
    return { name: r.name, tempPassword: r.tempPassword };
  });
}
