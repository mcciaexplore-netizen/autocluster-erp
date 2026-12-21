"use server";

/** Settings > Dashboard (Admin only by default): the month the financial year starts. */
import { z } from "zod";
import { db } from "@/db";
import { saveDashSettings } from "@/db/dashboard-common";
import { runAction } from "@/lib/actions/run-action";

export async function saveDashboardSettingsAction(data: unknown) {
  return runAction(
    "dashboard.settings",
    async () => {
      const v = z.object({ fyStartMonth: z.number() }).parse(data);
      await saveDashSettings(db, v);
      return {};
    },
    { module: "dashboard" },
  );
}
