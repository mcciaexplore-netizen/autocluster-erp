"use server";

/** Settings > Dashboard (Admin only by default): the month the financial year starts. */
import { z } from "zod";
import { db } from "@/db";
import { saveDashSettings } from "@/db/dashboard-common";
import { removeFigure, saveFigure } from "@/db/dashboard-figures-writer";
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

/** Settings > Targets and budgets (Admin, Accounts and Level 11 by default): set or change a figure, or remove it. Every change needs a reason. */
export async function saveFigureAction(data: unknown) {
  return runAction(
    "dashboard.targets",
    async (me) => {
      const v = z
        .object({
          kind: z.string().max(30),
          deptCode: z.string().max(20).nullable(),
          periodKind: z.string().max(10),
          periodStart: z.string().max(10),
          amount: z.union([z.string().max(30), z.number()]),
          reason: z.string().max(1000),
        })
        .parse(data);
      return saveFigure(db, v, me.id);
    },
    { module: "dashboard" },
  );
}

export async function removeFigureAction(id: string, reason: string) {
  return runAction(
    "dashboard.targets",
    async (me) => ({ message: await removeFigure(db, z.string().max(40).parse(id), z.string().max(1000).parse(reason), me.id) }),
    { module: "dashboard" },
  );
}
