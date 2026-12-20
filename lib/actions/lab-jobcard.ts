"use server";

/**
 * The job card, the raw data sheets and the test reports' first step: opened from the project page. The Execution team prepares, the
 * Assistant Manager checks, the HOD approves; only the HOD reopens an approved job card for rework. Every change after the first
 * check has a reason (the Reason dialog).
 */
import "@/db/flow-hooks";
import { z } from "zod";
import { db } from "@/db";
import { approveJobCard, checkJobCard, jobCardDept, openJobCard, reworkJobCard, saveJobCard, sendBackJobCard } from "@/db/lab-jobcard-writer";
import { approveSheet, checkSheet, createSheet, saveSheet, sendBackSheet, sheetDept } from "@/db/lab-sheet-writer";
import { projects } from "@/db/schema";
import { eq } from "drizzle-orm";
import { UserFacingError } from "@/db/quote-writer";
import { can } from "@/lib/auth/can";
import { denyMessage } from "@/lib/auth/guard";
import { day, runAction, uuid } from "@/lib/actions/run-action";
import { inDept } from "@/lib/actions/lab-common";

const card = z.object({
  cardDate: day,
  testName: z.string().max(200),
  rows: z
    .array(z.object({ rowKey: z.string().max(60), yes: z.boolean().nullable(), remark: z.string().max(500), manualDate: day.nullable() }))
    .max(30),
  materialSpec: z.array(z.object({ label: z.string().max(100), value: z.string().max(500) })).max(30),
  files: z.array(z.object({ fileId: uuid, label: z.string().max(100) })).max(20),
});

export async function openJobCardAction(projectId: string) {
  return runAction(
    "lab.prepare",
    async (me) => {
      const pid = uuid.parse(projectId);
      const [p] = await db.select({ d: projects.deptCode }).from(projects).where(eq(projects.id, pid));
      inDept(me, "lab.prepare", p ? p.d : undefined);
      return openJobCard(db, pid, me.id);
    },
    { module: "lab" },
  );
}

export async function saveJobCardAction(id: string, input: unknown, reason?: string) {
  return runAction(
    "lab.prepare",
    async (me) => {
      const cid = uuid.parse(id);
      inDept(me, "lab.prepare", await jobCardDept(db, cid));
      return saveJobCard(db, cid, card.parse(input), me.id, reason);
    },
    { module: "lab" },
  );
}

export async function checkJobCardAction(id: string) {
  return runAction(
    "lab.review",
    async (me) => {
      const cid = uuid.parse(id);
      inDept(me, "lab.review", await jobCardDept(db, cid));
      await checkJobCard(db, cid, me.id);
      return {};
    },
    { module: "lab" },
  );
}

export async function approveJobCardAction(id: string) {
  return runAction(
    "lab.authorise",
    async (me) => {
      const cid = uuid.parse(id);
      inDept(me, "lab.authorise", await jobCardDept(db, cid));
      await approveJobCard(db, cid, me.id);
      return {};
    },
    { module: "lab" },
  );
}

export async function sendBackJobCardAction(id: string, reason: string) {
  return runAction(
    ["lab.review", "lab.authorise"],
    async (me) => {
      const cid = uuid.parse(id);
      const dept = await jobCardDept(db, cid);
      if (dept === undefined) throw new UserFacingError("This could not be found. It may have been removed.");
      if (!can(me, "lab.review", { dept }) && !can(me, "lab.authorise", { dept })) throw new UserFacingError(denyMessage("lab.review", dept ?? undefined));
      await sendBackJobCard(db, cid, me.id, reason);
      return {};
    },
    { module: "lab" },
  );
}

/** Only the head of the department reopens an approved job card after an unsuccessful inspection, with remarks and a reason. */
export async function reworkJobCardAction(id: string, remarks: string, reason: string) {
  return runAction(
    "lab.authorise",
    async (me) => {
      const cid = uuid.parse(id);
      inDept(me, "lab.authorise", await jobCardDept(db, cid));
      return reworkJobCard(db, cid, me.id, remarks, reason);
    },
    { module: "lab" },
  );
}

// ---- Raw data sheets ----------------------------------------------------------------------------------------------------------------------------

const sheet = z.object({
  headerValues: z.record(z.string().max(60), z.string().max(4000)),
  testValues: z.record(z.string().max(60), z.string().max(4000)),
  rows: z.record(z.string().max(60), z.array(z.record(z.string().max(60), z.string().max(300))).max(200)),
});

export async function createSheetAction(cardId: string, templateId: string, testName: string) {
  return runAction(
    "lab.prepare",
    async (me) => {
      const cid = uuid.parse(cardId);
      inDept(me, "lab.prepare", await jobCardDept(db, cid));
      return createSheet(db, cid, uuid.parse(templateId), z.string().max(200).parse(testName), me.id);
    },
    { module: "lab" },
  );
}

export async function saveSheetAction(id: string, input: unknown, reason?: string) {
  return runAction(
    "lab.prepare",
    async (me) => {
      const sid = uuid.parse(id);
      inDept(me, "lab.prepare", await sheetDept(db, sid));
      return saveSheet(db, sid, sheet.parse(input), me.id, reason);
    },
    { module: "lab" },
  );
}

export async function checkSheetAction(id: string) {
  return runAction(
    "lab.review",
    async (me) => {
      const sid = uuid.parse(id);
      inDept(me, "lab.review", await sheetDept(db, sid));
      await checkSheet(db, sid, me.id);
      return {};
    },
    { module: "lab" },
  );
}

export async function approveSheetAction(id: string) {
  return runAction(
    "lab.authorise",
    async (me) => {
      const sid = uuid.parse(id);
      inDept(me, "lab.authorise", await sheetDept(db, sid));
      await approveSheet(db, sid, me.id);
      return {};
    },
    { module: "lab" },
  );
}

export async function sendBackSheetAction(id: string, reason: string) {
  return runAction(
    ["lab.review", "lab.authorise"],
    async (me) => {
      const sid = uuid.parse(id);
      const dept = await sheetDept(db, sid);
      if (dept === undefined) throw new UserFacingError("This could not be found. It may have been removed.");
      if (!can(me, "lab.review", { dept }) && !can(me, "lab.authorise", { dept })) throw new UserFacingError(denyMessage("lab.review", dept ?? undefined));
      await sendBackSheet(db, sid, me.id, reason);
      return {};
    },
    { module: "lab" },
  );
}
