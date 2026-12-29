"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/db";
import { setCertificateAlertDays, setNdaTemplate } from "@/db/crm-setup-writer";
import { addProjectStage, applyAcdriStages, deleteProjectStage, mapStages, moveProjectStage, setStageAsks, setStageOwner, updateProjectStage, type ApplyResult, type MapResult } from "@/db/crm-stage-setup";
import { UserFacingError } from "@/db/quote-writer";
import { allow } from "@/lib/auth/guard";
import type { Permission } from "@/lib/auth/permissions";

type Result<T> = { ok: true; data: T } | { ok: false; message: string };

const id = z.string().uuid();

async function run<T>(perm: Permission | Permission[], fn: () => Promise<T>): Promise<Result<T>> {
  const g = await allow(perm, { module: "crm" }); // Settings > CRM: refused while the CRM is switched off
  if (!g.ok) return { ok: false, message: g.message };
  try {
    const data = await fn();
    revalidatePath("/", "layout");
    return { ok: true, data };
  } catch (e) {
    if (e instanceof UserFacingError) return { ok: false, message: e.message };
    if (e instanceof z.ZodError) return { ok: false, message: e.issues[0]?.message ?? "Please check the details." };
    console.error(e);
    return { ok: false, message: "We couldn't save that right now. Please try again." };
  }
}

const owner = z.object({ level: z.number().int().min(1).max(13).nullable(), userId: id.nullable() });

/** "Add ACDRI's stages": safe to press again, nothing is added twice. It only adds: no stage is deleted and no enquiry is moved. */
export async function applyAcdriStagesAction(): Promise<Result<ApplyResult>> {
  return run("crm.stages", () => applyAcdriStages(db));
}

/** The mapping screen's confirm: each old stage's enquiries go to the stage chosen for it (counts must still match what was shown). */
export async function mapStagesAction(moves: { fromId: string; toId: string; expected: number }[]): Promise<Result<MapResult>> {
  return run("crm.stages", () => mapStages(db, z.array(z.object({ fromId: id, toId: id, expected: z.number().int().min(0).max(100000) })).min(1).max(20).parse(moves)));
}

export async function setStageOwnerAction(stageId: string, value: { level: number | null; userId: string | null }) {
  return run("crm.stages", () => setStageOwner(db, id.parse(stageId), owner.parse(value)));
}

export async function setStageAsksAction(stageId: string, asks: string[]) {
  return run("crm.stages", () => setStageAsks(db, id.parse(stageId), z.array(z.string().max(30)).max(10).parse(asks)));
}

// ---- Project steps ------------------------------------------------------------------------------------------------------------

export async function addProjectStageAction(input: { name: string; color?: string; path?: string }) {
  return run("crm.stages", async () => ({ id: (await addProjectStage(db, z.object({ name: z.string().max(120), color: z.string().max(20).optional(), path: z.string().max(20).optional() }).parse(input))).id }));
}

export async function updateProjectStageAction(stageId: string, patch: { name?: string; color?: string; path?: string; ownerLevel?: number | null; ownerLevels?: number[]; ownerUserId?: string | null }) {
  return run("crm.stages", () =>
    updateProjectStage(
      db,
      id.parse(stageId),
      z.object({ name: z.string().max(120).optional(), color: z.string().max(20).optional(), path: z.string().max(20).optional(), ownerLevel: z.number().int().min(1).max(13).nullable().optional(), ownerLevels: z.array(z.number().int().min(1).max(13)).max(13).optional(), ownerUserId: id.nullable().optional() }).parse(patch),
    ),
  );
}

export async function moveProjectStageAction(stageId: string, dir: -1 | 1) {
  return run("crm.stages", () => moveProjectStage(db, id.parse(stageId), z.union([z.literal(-1), z.literal(1)]).parse(dir)));
}

export async function deleteProjectStageAction(stageId: string, moveToId: string | null) {
  return run("crm.stages", () => deleteProjectStage(db, id.parse(stageId), moveToId ? id.parse(moveToId) : null));
}

// ---- Certificates and the NDA template ---------------------------------------------------------------------------------

export async function saveCertificateAlertDaysAction(days: number) {
  return run("settings.edit", () => setCertificateAlertDays(db, z.number().int().parse(days)));
}

export async function setNdaTemplateAction(fileId: string | null) {
  return run("settings.edit", () => setNdaTemplate(db, fileId ? id.parse(fileId) : null));
}
