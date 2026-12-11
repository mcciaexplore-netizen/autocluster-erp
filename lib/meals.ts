/**
 * Meals: a link to the organisation's meal management app (it runs on its own, on AWS, with its own sign-in). The ERP keeps only its
 * two addresses (Settings > Meals) and never a key. Demo mode never links to the real app.
 */
import "server-only";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { settings } from "@/db/schema";
import { isDemoMode } from "@/lib/auth/demo-mode";

export type MealsLinks = { adminUrl: string | null; scannerUrl: string | null };

export async function mealsLinks(): Promise<MealsLinks> {
  const [row] = await db.select({ adminUrl: settings.mealsAdminUrl, scannerUrl: settings.mealsScannerUrl }).from(settings).where(eq(settings.id, 1));
  return { adminUrl: row?.adminUrl || null, scannerUrl: row?.scannerUrl || null };
}

/** Where the menu's Meals entry goes: the meal app's admin address (new tab), or null for the ERPOne Meals page (not linked, or demo). */
export async function mealsMenuAddress(): Promise<string | null> {
  if (isDemoMode()) return null;
  return (await mealsLinks()).adminUrl;
}
