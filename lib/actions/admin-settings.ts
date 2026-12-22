"use server";

/** Settings > Admin (Admin only by default): when the agreement-expiry reminders go out. */
import { z } from "zod";
import { db } from "@/db";
import { saveAdmSettings } from "@/db/admin-common";
import { runAction } from "@/lib/actions/run-action";

export async function saveAdminSettingsAction(data: unknown) {
  return runAction(
    "admin.settings",
    async () => {
      const v = z.object({ expiryReminderFirstDays: z.number(), expiryReminderSecondDays: z.number() }).parse(data);
      await saveAdmSettings(db, v);
      return {};
    },
    { module: "admin" },
  );
}
