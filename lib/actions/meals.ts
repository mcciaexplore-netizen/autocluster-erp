"use server";

/** Settings > Meals: the meal management app's two addresses. Only admins (Settings permission). */
import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db } from "@/db";
import { settings } from "@/db/schema";
import { logActivity } from "@/lib/activity";
import { allow } from "@/lib/auth/guard";
import { checkMealsAddress } from "@/lib/meals-url";

export async function saveMealsLinksAction(input: { adminUrl: string; scannerUrl: string }): Promise<{ ok: true } | { ok: false; message: string }> {
  const g = await allow("settings.edit");
  if (!g.ok) return { ok: false, message: g.message };
  const admin = checkMealsAddress(String(input?.adminUrl ?? ""), "admin address");
  if (!admin.ok) return admin;
  const scanner = checkMealsAddress(String(input?.scannerUrl ?? ""), "scanner address");
  if (!scanner.ok) return scanner;
  try {
    await db.update(settings).set({ mealsAdminUrl: admin.value, mealsScannerUrl: scanner.value }).where(eq(settings.id, 1));
  } catch (e) {
    console.error("meals settings", e);
    return { ok: false, message: "We couldn't save that right now. Please try again." };
  }
  await logActivity({ area: "Settings", action: "changed", entityType: "meal app", entityId: "1", summary: admin.value ? "Linked the meal app" : "Removed the meal app link" });
  revalidatePath("/", "layout");
  return { ok: true };
}
