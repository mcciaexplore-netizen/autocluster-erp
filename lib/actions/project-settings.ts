"use server";

/**
 * Settings > Projects (Module 5): board columns, which column each project step sits in, number patterns, machine fields, vendors.
 * They are guarded by "settings.edit", which no module owns, so each one also asks that Projects is switched on (Settings > Modules).
 */
import { z } from "zod";
import { db } from "@/db";
import { addColumn, addStandardSteps, deleteColumn, moveColumn, renameColumn, saveFacilityMachine, saveProjectNumbers, saveVendor, setStageColumn } from "@/db/project-settings-writer";
import { runAction, uuid } from "@/lib/actions/run-action";

const numbers = z.object({
  numberPrefix: z.string().max(40),
  inwardPattern: z.string().max(120),
  inwardScope: z.string().max(20),
  inwardReset: z.string().max(20),
  challanOutPattern: z.string().max(120),
  challanInPattern: z.string().max(120),
  deliveryPattern: z.string().max(120),
  challanScope: z.string().max(20),
  challanReset: z.string().max(20),
  feedbackLink: z.string().max(400),
});

export async function saveProjectNumbersAction(input: unknown) {
  return runAction("settings.edit", async () => {
    await saveProjectNumbers(db, numbers.parse(input));
    return {};
  }, { module: "projects" });
}

export async function addProjectColumnAction(name: string) {
  return runAction("settings.edit", async () => {
    await addColumn(db, z.string().max(100).parse(name));
    return {};
  }, { module: "projects" });
}

export async function renameProjectColumnAction(key: string, name: string) {
  return runAction("settings.edit", async () => {
    await renameColumn(db, z.string().min(1).max(40).parse(key), z.string().max(100).parse(name));
    return {};
  }, { module: "projects" });
}

export async function moveProjectColumnAction(key: string, dir: string) {
  return runAction("settings.edit", async () => {
    await moveColumn(db, z.string().min(1).max(40).parse(key), z.enum(["left", "right"]).parse(dir));
    return {};
  }, { module: "projects" });
}

export async function deleteProjectColumnAction(key: string) {
  return runAction("settings.edit", async () => {
    await deleteColumn(db, z.string().min(1).max(40).parse(key));
    return {};
  }, { module: "projects" });
}

export async function setStageColumnAction(stageId: string, column: string) {
  return runAction("settings.edit", async (me) => setStageColumn(db, uuid.parse(stageId), z.string().max(40).parse(column), me.id), { module: "projects" });
}

export async function addStandardStepsAction() {
  return runAction("settings.edit", async () => addStandardSteps(db), { module: "projects" });
}

export async function saveFacilityMachineAction(facilityId: string, input: { machineCode: string; calibrationDueOn: string }) {
  return runAction("settings.edit", async () => {
    const v = z.object({ machineCode: z.string().max(100), calibrationDueOn: z.string().max(10) }).parse(input);
    await saveFacilityMachine(db, uuid.parse(facilityId), v);
    return {};
  }, { module: "projects" });
}

export async function saveVendorAction(id: string | null, input: unknown) {
  return runAction("settings.edit", async () => {
    const v = z.object({ name: z.string().max(200), phone: z.string().max(60), email: z.string().max(200), address: z.string().max(600), isActive: z.boolean() }).parse(input);
    return saveVendor(db, id ? uuid.parse(id) : null, v);
  }, { module: "projects" });
}
