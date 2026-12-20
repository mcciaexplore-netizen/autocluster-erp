"use server";

/** Settings > Lab work: numbering, document-control details, lists, ULR prefixes, tests, data sheet templates and sign-off lines. */
import { z } from "zod";
import { db } from "@/db";
import { addListValue, saveCalibrationRule, saveFormControl, saveNumbering, saveSignoff, saveTemplate, saveTest, saveUlrPrefix, setListValueActive } from "@/db/lab-settings-writer";
import { runAction, uuid } from "@/lib/actions/run-action";

const OPTS = { module: "lab" } as const;
const control = z.object({ formNo: z.string().max(60), issueNo: z.string().max(30), issueDate: z.string().max(10), amendNo: z.string().max(30), amendDate: z.string().max(10) });

export async function saveNumberingAction(input: unknown) {
  return runAction("lab.settings", async () => {
    const v = z
      .object({ reportPrefix: z.string().max(30), reportPattern: z.string().max(80), reportScope: z.string().max(20), reportReset: z.string().max(20), sampleRetentionMonths: z.number().int().min(0).max(60), placeOfIssue: z.string().max(80) })
      .parse(input);
    await saveNumbering(db, v);
    return {};
  }, OPTS);
}

export async function saveCalibrationRuleAction(allowExpiredCalibration: boolean) {
  return runAction("lab.settings", async () => {
    await saveCalibrationRule(db, z.boolean().parse(allowExpiredCalibration));
    return {};
  }, OPTS);
}

export async function saveFormControlAction(formKey: string, input: unknown) {
  return runAction("lab.settings", async () => {
    await saveFormControl(db, z.string().max(30).parse(formKey), control.parse(input));
    return {};
  }, OPTS);
}

export async function addListValueAction(listKey: string, value: string) {
  return runAction("lab.settings", async () => {
    await addListValue(db, z.string().max(40).parse(listKey), z.string().max(60).parse(value));
    return {};
  }, OPTS);
}

export async function setListValueActiveAction(id: number, active: boolean) {
  return runAction("lab.settings", async () => {
    await setListValueActive(db, z.number().int().parse(id), !!active);
    return {};
  }, OPTS);
}

export async function saveUlrPrefixAction(deptCode: string, prefix: string) {
  return runAction("lab.settings", async () => {
    await saveUlrPrefix(db, z.string().min(1).max(10).parse(deptCode), z.string().max(60).parse(prefix));
    return {};
  }, OPTS);
}

export async function saveTestAction(input: unknown) {
  return runAction("lab.settings", async () => {
    const v = z.object({ id: uuid.optional(), deptCode: z.string().min(1).max(10), name: z.string().max(120), standard: z.string().max(500), templateId: uuid.nullable(), active: z.boolean() }).parse(input);
    await saveTest(db, v);
    return {};
  }, OPTS);
}

export async function saveTemplateAction(input: unknown) {
  return runAction("lab.settings", async () => {
    const v = z
      .object({ id: uuid.optional(), name: z.string().max(80), deptCode: z.string().max(10).nullable(), isGeneral: z.boolean(), control, definition: z.unknown(), active: z.boolean() })
      .parse(input);
    await saveTemplate(db, v);
    return {};
  }, OPTS);
}

export async function saveLabSignoffAction(input: unknown) {
  return runAction("lab.settings", async () => {
    const v = z.object({ formKey: z.string().max(30), position: z.number().int().min(1).max(5), label: z.string().max(60), token: z.string().max(60), signatureFileId: uuid.nullable() }).parse(input);
    await saveSignoff(db, v);
    return {};
  }, OPTS);
}
