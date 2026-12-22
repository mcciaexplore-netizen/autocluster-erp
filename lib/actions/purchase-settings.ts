"use server";

/** Settings > Purchase (Module 8): the number patterns, the limits, the emergency receipt limit and the band table. */
import { z } from "zod";
import { db } from "@/db";
import { saveBands, saveLimits, savePurchaseEmergencyLimit, saveSeries } from "@/db/purchase-settings-writer";
import { runAction } from "@/lib/actions/run-action";

const series = z.object({ prefix: z.string().max(100), pattern: z.string().max(300), scope: z.string().max(30), reset: z.string().max(30) });
const limits = z.object({ minSuppliers: z.number().int().min(0).max(100), pcsRequiredAbove: z.string().max(40), waitDays: z.number().int().min(0).max(1000), contractWarnFirstDays: z.number().int().min(0).max(1000).optional(), contractWarnSecondDays: z.number().int().min(0).max(1000).optional() });
const band = z.object({ from: z.string().max(40), to: z.string().max(40), method: z.string().max(1000), signatories: z.string().max(2000) });

export async function savePurchaseNumberAction(kind: string, input: z.input<typeof series>) {
  return runAction("purchase.settings", async (me) => saveSeries(db, z.string().max(20).parse(kind), series.parse(input), me.id), { module: "purchase" });
}

export async function savePurchaseLimitsAction(input: z.input<typeof limits>) {
  return runAction("purchase.settings", async (me) => saveLimits(db, limits.parse(input), me.id), { module: "purchase" });
}

export async function savePurchaseEmergencyLimitAction(rupees: number) {
  return runAction("purchase.settings", async (me) => ({ line: await savePurchaseEmergencyLimit(db, z.number().parse(rupees), me.id) }), { module: "purchase" });
}

export async function savePurchaseBandsAction(input: z.input<typeof band>[]) {
  return runAction("purchase.settings", async (me) => saveBands(db, z.array(band).max(50).parse(input), me.id), { module: "purchase" });
}
