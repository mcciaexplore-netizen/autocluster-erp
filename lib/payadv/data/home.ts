/** Payment Desk home: which organisation the person is in and which request types it offers. */
import "server-only";
import { and, asc, eq } from "drizzle-orm";
import { connection } from "next/server";
import { db } from "@/db";
import { paRequestTypes } from "@/db/schema-payadv";
import { can } from "@/lib/auth/can";
import { need } from "@/lib/auth/guard";
import { getPaContext, paCan } from "@/lib/payadv/context";

export async function getDeskHome() {
  await connection();
  const me = await need(["payadv.access", "payadv.platform"]);
  const ctx = await getPaContext();
  const platform = can(me, "payadv.platform");
  if (!ctx) return { platform, org: null, types: [] as { type: string; label: string }[], canSubmit: false };
  const types = await db
    .select({ type: paRequestTypes.type, label: paRequestTypes.label })
    .from(paRequestTypes)
    .where(and(eq(paRequestTypes.orgId, ctx.org.id), eq(paRequestTypes.enabled, true)))
    .orderBy(asc(paRequestTypes.sortOrder));
  return { platform, org: { id: ctx.org.id, name: ctx.org.name }, types, canSubmit: paCan(ctx, "submit.create") };
}
