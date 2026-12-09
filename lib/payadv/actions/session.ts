"use server";

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { ORG_COOKIE, getPaContext } from "@/lib/payadv/context";
import { db } from "@/db";
import { and, eq } from "drizzle-orm";
import { paOrgMembers, paOrganizations } from "@/db/schema-payadv";
import { allow } from "@/lib/auth/guard";

/** A person who belongs to several organisations chooses which one they are working in. Only organisations they belong to can be chosen. */
export async function switchOrganizationAction(orgId: string): Promise<{ ok: boolean; message?: string }> {
  const g = await allow("payadv.access");
  if (!g.ok) return { ok: false, message: g.message };
  const id = z.string().uuid().safeParse(orgId);
  if (!id.success) return { ok: false, message: "Please choose an organisation from the list." };
  const [m] = await db
    .select({ id: paOrgMembers.id })
    .from(paOrgMembers)
    .innerJoin(paOrganizations, eq(paOrganizations.id, paOrgMembers.orgId))
    .where(and(eq(paOrgMembers.appUserId, g.me.id), eq(paOrgMembers.orgId, id.data), eq(paOrgMembers.isActive, true), eq(paOrganizations.isActive, true)));
  if (!m) return { ok: false, message: "You are not part of that organisation." };
  (await cookies()).set(ORG_COOKIE, id.data, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 60 * 60 * 24 * 365 });
  revalidatePath("/payment-desk", "layout");
  void getPaContext;
  return { ok: true };
}
