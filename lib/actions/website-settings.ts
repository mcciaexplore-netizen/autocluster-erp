"use server";

import { and, eq, inArray } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/db";
import { departments, settings, teamMembers, websiteRoutes } from "@/db/schema";
import { logActivity } from "@/lib/activity";
import { allow } from "@/lib/auth/guard";
import { EMAIL_RE } from "@/lib/crm/contact";
import { ensureWebsiteRoutes } from "@/lib/crm/website-routing";

type Result = { ok: true } | { ok: false; message: string };

const routeRow = z.object({
  serviceId: z.string().max(60),
  deptCode: z.string().max(20).nullable(),
  assigneeId: z.string().uuid().nullable(),
  notifyEmail: z.string().trim().max(300),
});

/** Saves the routing map (crm.routing.edit). Only the rows that changed are written and logged. */
export async function saveWebsiteRoutesAction(rows: z.input<typeof routeRow>[]): Promise<Result> {
  const g = await allow("crm.routing.edit");
  if (!g.ok) return g;
  const parsed = z.array(routeRow).max(50).safeParse(rows);
  if (!parsed.success) return { ok: false, message: "Some rows need a second look." };
  for (const r of parsed.data) {
    const bad = r.notifyEmail.split(/[,;\s]+/).filter(Boolean).find((a) => !EMAIL_RE.test(a.toLowerCase()));
    if (bad) return { ok: false, message: `"${bad}" doesn't look like an email address. Separate several with commas.` };
  }
  await ensureWebsiteRoutes(db);
  // A route may be changed to an active department; one already on a department switched off in Settings > Organisation may stay as it is.
  const depts = new Set((await db.select({ code: departments.code }).from(departments).where(eq(departments.isLab, true))).map((d) => d.code));
  const activeDepts = new Set((await db.select({ code: departments.code }).from(departments).where(and(eq(departments.isLab, true), eq(departments.isActive, true)))).map((d) => d.code));
  const ids = parsed.data.map((r) => r.assigneeId).filter((x): x is string => !!x);
  const people = new Map((ids.length ? await db.select({ id: teamMembers.id, name: teamMembers.name }).from(teamMembers).where(inArray(teamMembers.id, ids)) : []).map((p) => [p.id, p.name]));
  const before = new Map((await db.select().from(websiteRoutes)).map((r) => [r.serviceId, r]));
  const changes: string[] = [];
  for (const r of parsed.data) {
    const was = before.get(r.serviceId);
    if (!was) return { ok: false, message: "That topic isn't on the list any more. Please reload the page." };
    if (r.deptCode && !depts.has(r.deptCode)) return { ok: false, message: "One of the departments could not be found." };
    if (r.deptCode && r.deptCode !== was.deptCode && !activeDepts.has(r.deptCode)) return { ok: false, message: "One of the departments is switched off in Settings > Organisation. Choose another, or switch it back on there." };
    if (r.assigneeId && !people.has(r.assigneeId)) return { ok: false, message: "One of the people could not be found." };
    const notifyEmail = r.notifyEmail.toLowerCase() || null;
    if (was.deptCode === r.deptCode && was.assigneeId === r.assigneeId && (was.notifyEmail ?? null) === notifyEmail) continue;
    await db.update(websiteRoutes).set({ deptCode: r.deptCode, assigneeId: r.assigneeId, notifyEmail, updatedAt: new Date() }).where(eq(websiteRoutes.serviceId, r.serviceId));
    changes.push(`${was.label}: ${r.deptCode ?? "no department"}, ${r.assigneeId ? people.get(r.assigneeId) : "nobody"}${notifyEmail ? `, ${notifyEmail}` : ""}`);
  }
  if (changes.length) await logActivity({ area: "Settings", action: "changed", summary: `Changed website routing: ${changes.join("; ")}`, entityType: "settings", entityId: null });
  revalidatePath("/settings/website");
  return { ok: true };
}

const emailsSchema = z.object({
  websiteAckEnabled: z.boolean(),
  websiteAckSubject: z.string().trim().min(1, "Please enter the acknowledgement's subject.").max(200),
  websiteAckBody: z.string().trim().min(1, "Please enter the acknowledgement's text.").max(5000),
  websiteStageEmailsEnabled: z.boolean(),
  websiteStageSubject: z.string().trim().min(1, "Please enter the stage email's subject.").max(200),
  websiteStageBody: z.string().trim().min(1, "Please enter the stage email's text.").max(5000),
  websiteNudgeEnabled: z.boolean(),
  websiteNudgeHours: z.number().int().min(4, "The reminder needs at least 4 hours.").max(240, "Please keep the reminder within 10 days (240 hours)."),
});
export type WebsiteEmailsInput = z.input<typeof emailsSchema>;

/** Saves the website enquiry emails and the reminder (crm.routing.edit). */
export async function saveWebsiteEmailsAction(input: WebsiteEmailsInput): Promise<Result> {
  const g = await allow("crm.routing.edit");
  if (!g.ok) return g;
  const parsed = emailsSchema.safeParse(input);
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Some details need a second look." };
  await db.update(settings).set(parsed.data).where(eq(settings.id, 1));
  const v = parsed.data;
  await logActivity({
    area: "Settings",
    action: "changed",
    summary: `Changed website enquiry emails: acknowledgement ${v.websiteAckEnabled ? "on" : "off"}, stage emails ${v.websiteStageEmailsEnabled ? "on" : "off"}, reminder ${v.websiteNudgeEnabled ? `after ${v.websiteNudgeHours} hours` : "off"}`,
    entityType: "settings",
    entityId: null,
  });
  revalidatePath("/settings/website");
  return { ok: true };
}
