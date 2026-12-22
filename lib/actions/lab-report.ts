"use server";

/**
 * Test reports: the Execution team prepares and sends for review (approval row 9), the Assistant Manager reviews, the HOD authorises (the
 * approval table says who), the report is issued, and then it is sent through the outbox. After authorisation the only way to change it
 * is an approved request (row 8) and one amendment. Every request, decision and cancellation has a reason.
 */
import "@/db/flow-hooks";
import { z } from "zod";
import { db } from "@/db";
import { cancelFlow, decideFlow } from "@/db/flow-writer";
import { jobCardDept } from "@/db/lab-jobcard-writer";
import {
  askReportEdit,
  cancelReport,
  chooseReportLayout,
  createReport,
  issueReport,
  queueReportEmail,
  recordCalibrationReason,
  recordDisposal,
  readReportSheet,
  reportDept,
  saveAmendment,
  saveReport,
  sendReportForReview,
} from "@/db/lab-report-writer";
import { UserFacingError } from "@/db/quote-writer";
import { runAction, uuid } from "@/lib/actions/run-action";
import { inDept } from "@/lib/actions/lab-common";

export async function createReportAction(cardId: string, sheetId?: string | null) {
  return runAction(
    "lab.prepare",
    async (me) => {
      const cid = uuid.parse(cardId);
      inDept(me, "lab.prepare", await jobCardDept(db, cid));
      return createReport(db, cid, me.id, sheetId ? uuid.parse(sheetId) : null);
    },
    { module: "lab" },
  );
}

/** The figures of one data sheet of the job, for a test box of the report: read, not saved (the person saves the report). */
export async function readReportSheetAction(reportId: string, sheetId: string) {
  return runAction(
    "lab.prepare",
    async (me) => {
      const rid = uuid.parse(reportId);
      inDept(me, "lab.prepare", await reportDept(db, rid));
      return readReportSheet(db, rid, uuid.parse(sheetId));
    },
    { module: "lab" },
  );
}

export async function saveReportAction(id: string, content: unknown) {
  return runAction(
    "lab.prepare",
    async (me) => {
      const rid = uuid.parse(id);
      inDept(me, "lab.prepare", await reportDept(db, rid));
      return saveReport(db, rid, content, me.id);
    },
    { module: "lab" },
  );
}

/** The layout one report prints in: "" follows its department. Saves the report with what is on the screen (a draft only). */
export async function chooseReportLayoutAction(id: string, choice: string, content: unknown) {
  return runAction(
    "lab.prepare",
    async (me) => {
      const rid = uuid.parse(id);
      inDept(me, "lab.prepare", await reportDept(db, rid));
      return chooseReportLayout(db, rid, choice, content, me.id);
    },
    { module: "lab" },
  );
}

export async function sendReportForReviewAction(id: string, reviewerUserId?: string | null) {
  return runAction(
    "lab.prepare",
    async (me) => {
      const rid = uuid.parse(id);
      inDept(me, "lab.prepare", await reportDept(db, rid));
      return sendReportForReview(db, rid, me.id, reviewerUserId ? uuid.parse(reviewerUserId) : null);
    },
    { module: "lab" },
  );
}

/**
 * The reviewer or the authoriser approves or rejects, with a reason. Who may decide is the approval table's (Settings > Organisation):
 * the flow refuses anybody else, so this only needs the person to be able to see Lab work.
 */
export async function decideReportAction(requestId: string, decision: "APPROVE" | "REJECT", reason: string) {
  return runAction(
    "lab.view",
    async (me) => {
      const rid = uuid.parse(requestId);
      const d = z.enum(["APPROVE", "REJECT"]).parse(decision);
      await decideFlow(db, rid, me.id, d, reason);
      return {};
    },
    { module: "lab" },
  );
}

/** The person who asked withdraws the request that is still waiting. */
export async function withdrawReportRequestAction(requestId: string, reason: string) {
  return runAction(
    "lab.prepare",
    async (me) => {
      await cancelFlow(db, uuid.parse(requestId), me.id, reason);
      return {};
    },
    { module: "lab" },
  );
}

export async function recordCalibrationReasonAction(id: string, reason: string) {
  return runAction(
    "lab.view",
    async (me) => {
      const rid = uuid.parse(id);
      await recordCalibrationReason(db, rid, me.id, reason);
      return {};
    },
    { module: "lab" },
  );
}

/**
 * Issue #96: only the head of the report's own department (the HOD), or the department's alternate authorised signatory (Settings > Lab
 * work), issues a report. That is checked in issueReport itself, against the person and the department, not against a right: Level 1, an
 * Assistant Manager, the AGM, the MD and an Admin do not issue (Level 1 only sends an issued report).
 */
export async function issueReportAction(id: string) {
  return runAction(
    "lab.view",
    async (me) => {
      const rid = uuid.parse(id);
      const dept = await reportDept(db, rid);
      if (dept === undefined) throw new UserFacingError("This test report could not be found.");
      return issueReport(db, rid, me.id);
    },
    { module: "lab" },
  );
}

export async function askReportEditAction(id: string, reason: string) {
  return runAction(
    "lab.prepare",
    async (me) => {
      const rid = uuid.parse(id);
      inDept(me, "lab.prepare", await reportDept(db, rid));
      return askReportEdit(db, rid, me.id, reason);
    },
    { module: "lab" },
  );
}

export async function saveAmendmentAction(id: string, content: unknown) {
  return runAction(
    "lab.prepare",
    async (me) => {
      const rid = uuid.parse(id);
      inDept(me, "lab.prepare", await reportDept(db, rid));
      return saveAmendment(db, rid, content, me.id);
    },
    { module: "lab" },
  );
}

export async function cancelReportAction(id: string, reason: string) {
  return runAction(
    "lab.prepare",
    async (me) => {
      const rid = uuid.parse(id);
      inDept(me, "lab.prepare", await reportDept(db, rid));
      await cancelReport(db, rid, me.id, reason);
      return {};
    },
    { module: "lab" },
  );
}

export async function recordDisposalAction(id: string, note: string) {
  return runAction(
    "lab.authorise",
    async (me) => {
      const rid = uuid.parse(id);
      inDept(me, "lab.authorise", await reportDept(db, rid));
      await recordDisposal(db, rid, me.id, note);
      return {};
    },
    { module: "lab" },
  );
}

const mail = z.object({ toEmail: z.string().max(200), subject: z.string().max(200), body: z.string().max(4000) });

/** Puts the email with an issued report in the outbox (email is not connected yet: it waits there, with a preview and the PDF to download). */
export async function queueReportEmailAction(id: string, input: unknown) {
  return runAction(
    "lab.send",
    async (me) => {
      const rid = uuid.parse(id);
      const dept = await reportDept(db, rid);
      if (dept === undefined) throw new UserFacingError("This test report could not be found.");
      inDept(me, "lab.send", dept);
      return queueReportEmail(db, rid, me.id, mail.parse(input));
    },
    { module: "lab" },
  );
}

