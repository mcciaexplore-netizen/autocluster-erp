"use server";

/**
 * The feasibility form (CRM stage 4): open it from an enquiry, fill it in, check it, approve it. Every change after the first check has a
 * reason (the Reason dialog); the department's own people fill it in (Level 2, 4, 5), the Assistant Manager checks, the HOD approves.
 */
import "@/db/flow-hooks";
import { z } from "zod";
import { db } from "@/db";
import { approveFeasibility, checkFeasibility, feasibilityDept, openFeasibility, saveFeasibility, sendBackFeasibility } from "@/db/lab-feasibility-writer";
import { leadParty } from "@/db/lab-links";
import { UserFacingError } from "@/db/quote-writer";
import { can } from "@/lib/auth/can";
import { denyMessage } from "@/lib/auth/guard";
import { day, runAction, uuid } from "@/lib/actions/run-action";
import { inDept } from "@/lib/actions/lab-common";

const row = z.object({
  scopeOfWork: z.string().max(4000),
  technicalRequirement: z.string().max(4000),
  capabilityAvailable: z.string().max(60),
  capabilityDetails: z.string().max(4000),
  capabilitySpecification: z.string().max(4000),
  specialRequirements: z.string().max(4000),
  drawingFileId: uuid.nullable(),
});
const form = z.object({
  formDate: day,
  deptCode: z.string().max(10).nullable(),
  customerName: z.string().max(200),
  customerAddress: z.string().max(500),
  contactPerson: z.string().max(200),
  contactNumber: z.string().max(60),
  email: z.string().max(200),
  technicalRequirement: z.string().max(4000),
  isOutsourced: z.boolean(),
  decision: z.string().max(60),
  reason: z.string().max(60).default(""),
  reasonNote: z.string().max(500).default(""),
  rows: z.array(row).max(50),
});

/** Opens (and makes, the first time) the feasibility form of an enquiry. */
export async function openFeasibilityAction(leadId: string, deptCode?: string | null) {
  return runAction(
    "lab.feasibility",
    async (me) => {
      const id = uuid.parse(leadId);
      const party = await leadParty(db, id);
      if (!party) throw new UserFacingError("This enquiry could not be found.");
      const dept = deptCode || party.deptCodes[0] || null;
      if (!can(me, "lab.feasibility", { dept })) throw new UserFacingError(denyMessage("lab.feasibility", dept ?? undefined));
      return openFeasibility(db, id, me.id, dept);
    },
    { module: "lab" },
  );
}

export async function saveFeasibilityAction(id: string, input: unknown, reason?: string) {
  return runAction(
    "lab.feasibility",
    async (me) => {
      const fid = uuid.parse(id);
      inDept(me, "lab.feasibility", await feasibilityDept(db, fid));
      const v = form.parse(input);
      if (v.deptCode && !can(me, "lab.feasibility", { dept: v.deptCode })) throw new UserFacingError(denyMessage("lab.feasibility", v.deptCode));
      return saveFeasibility(db, fid, v, me.id, reason);
    },
    { module: "lab" },
  );
}

export async function checkFeasibilityAction(id: string) {
  return runAction(
    "lab.review",
    async (me) => {
      const fid = uuid.parse(id);
      inDept(me, "lab.review", await feasibilityDept(db, fid));
      await checkFeasibility(db, fid, me.id);
      return {};
    },
    { module: "lab" },
  );
}

export async function approveFeasibilityAction(id: string) {
  return runAction(
    "lab.authorise",
    async (me) => {
      const fid = uuid.parse(id);
      inDept(me, "lab.authorise", await feasibilityDept(db, fid));
      await approveFeasibility(db, fid, me.id);
      return {};
    },
    { module: "lab" },
  );
}

/** The checker or the approver sends a checked form back to a draft, with a reason. */
export async function sendBackFeasibilityAction(id: string, reason: string) {
  return runAction(
    ["lab.review", "lab.authorise"],
    async (me) => {
      const fid = uuid.parse(id);
      const dept = await feasibilityDept(db, fid);
      if (dept === undefined) throw new UserFacingError("This could not be found. It may have been removed.");
      if (!can(me, "lab.review", { dept }) && !can(me, "lab.authorise", { dept })) throw new UserFacingError(denyMessage("lab.review", dept ?? undefined));
      await sendBackFeasibility(db, fid, me.id, reason);
      return {};
    },
    { module: "lab" },
  );
}
