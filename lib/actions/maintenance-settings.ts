"use server";

/** Settings > Maintenance (Admin only by default): the equipment ID pattern, the request prefix, the default interval, the reminder days and the policy. */
import { z } from "zod";
import { db } from "@/db";
import { saveMntSettings } from "@/db/maintenance-settings-writer";
import { runAction } from "@/lib/actions/run-action";

export async function saveMaintenanceSettingsAction(data: unknown) {
  return runAction(
    "maintenance.settings",
    async (me) => {
      const v = z
        .object({
          equipmentIdPattern: z.string().max(200),
          requestPrefix: z.string().max(50),
          defaultIntervalMonths: z.number(),
          calibrationLeadDays: z.number(),
          amcLeadDays: z.number(),
          pmLeadDays: z.number(),
          hardBlockPolicy: z.string().max(20),
        })
        .parse(data);
      await saveMntSettings(db, me.id, v);
      return {};
    },
    { module: "maintenance" },
  );
}
