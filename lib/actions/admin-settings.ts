"use server";

/** Settings > Admin (Admin only by default): when the agreement-expiry reminders go out, and the yearly rise in rent. */
import { z } from "zod";
import { db } from "@/db";
import { saveAdmSettings, saveFyStartMonth } from "@/db/admin-common";
import { runAction } from "@/lib/actions/run-action";

export async function saveAdminSettingsAction(data: unknown) {
  return runAction(
    "admin.settings",
    async () => {
      const v = z.object({ expiryReminderFirstDays: z.number(), expiryReminderSecondDays: z.number(), annualEscalationPct: z.number().nullable().optional() }).parse(data);
      await saveAdmSettings(db, v);
      return {};
    },
    { module: "admin" },
  );
}

/** Settings > Admin > Financial year: the month every year total in Admin starts from. Admin and Accounts may both set it, like the rent bill settings. */
export async function saveFinancialYearStartAction(data: unknown) {
  return runAction(
    ["admin.settings", "invoicing.settings"],
    async () => {
      const v = z.object({ month: z.number() }).parse(data);
      return saveFyStartMonth(db, v.month);
    },
    { module: "admin" },
  );
}
