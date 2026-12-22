/**
 * What the Admin pages read (Module 10, part 1). The person is checked first: Admin is for the Admin department, Accounts, the AGM and the MD, and
 * a head of department's right limited to their own department does not open it for anyone outside the Admin department.
 */
import "server-only";
import { db } from "@/db";
import { getAdmSettings } from "@/db/admin-common";
import { canAdmin } from "@/lib/admin/access";
import { forbidden } from "next/navigation";
import { need } from "@/lib/auth/guard";
import type { CurrentUser } from "@/lib/auth/current-user";

/** The signed-in person, when they may work in Admin; otherwise the friendly no-access page. */
export async function needAdmin(perm: "admin.view" | "admin.manage" | "admin.rates"): Promise<CurrentUser> {
  const me = await need(perm);
  if (!canAdmin(me, perm)) forbidden();
  return me;
}

export async function getAdminHome() {
  const me = await needAdmin("admin.view");
  return { canManage: canAdmin(me, "admin.manage"), canSetUp: Boolean(me.grants["admin.settings"]) };
}

export async function getAdminSettingsPage() {
  await need("admin.settings");
  const s = await getAdmSettings(db);
  return { expiryReminderFirstDays: s.expiryReminderFirstDays, expiryReminderSecondDays: s.expiryReminderSecondDays };
}
