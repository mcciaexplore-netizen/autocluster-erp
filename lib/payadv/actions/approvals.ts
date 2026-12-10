"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { z, ZodError } from "zod";
import { db } from "@/db";
import { decideApprovalLevel, recommendRequest, rejectByAuthority, sendBackByAuthority } from "@/db/payadv/authority-writer";
import { RequestActionError } from "@/db/payadv/request-state-writer";
import { UserFacingError } from "@/db/quote-writer";
import { allowPa, type PaContext } from "@/lib/payadv/context";
import { emailLevelDecision, emailRecommended, emailRejected, emailSentBack } from "@/lib/payadv/dashboard/notify-after";
import type { PaPermission } from "@/lib/payadv/permissions";
import { authorityRejectSchema, rejectSubmissionSchema } from "@/lib/payadv/validation/finance-actions";

/**
 * The signed-in side of the Recommending Authority's and the approval levels' actions. Same rules as the emailed link
 * (db/payadv/authority-writer.ts): the person must hold the permission AND be linked to the authority the request names
 * (or be an assigned approver of its current level); each action runs in one transaction on the locked request row; the
 * e-mail goes out AFTER commit and can never fail the step.
 *
 * What every action answers: { ok: true, ... } or { ok: false, message } to show as it is.
 */
export type ApprovalActionResult<T = unknown> = ({ ok: true } & T) | { ok: false; message: string };

const uuid = z.uuid("This request could not be found. Please refresh the page.");
const revision = z.number().int().min(0).optional();

const ipOf = async () => (await headers()).get("x-forwarded-for")?.split(",")[0]?.trim() || null;

/** Permission first (before the arguments are looked at), then the work; one place maps every refusal to a message. */
async function run<T>(perm: PaPermission | PaPermission[], fallback: string, fn: (ctx: PaContext, ip: string | null) => Promise<T>): Promise<ApprovalActionResult<T>> {
  const g = await allowPa(perm);
  if (!g.ok) return { ok: false, message: g.message };
  try {
    const data = await fn(g.ctx, await ipOf());
    revalidatePath("/payment-desk", "layout");
    return { ok: true, ...data };
  } catch (e) {
    if (e instanceof ZodError) return { ok: false, message: e.issues[0]?.message ?? fallback };
    if (e instanceof UserFacingError || e instanceof RequestActionError) return { ok: false, message: e.message };
    console.error("payadv approvals", e instanceof Error ? e.message : e);
    return { ok: false, message: fallback };
  }
}

/** A person's name as the audit log and the e-mails show it (the original used the signed-in person's full name). */
const actorOf = (ctx: PaContext) => ({ name: ctx.user.name?.trim() || ctx.user.email, memberId: ctx.member.id, userId: ctx.user.id });

/** The authority the signed-in person acts as; the action is refused (403) when they are not linked to one. */
function authorityIdOf(ctx: PaContext): string {
  if (!ctx.member.authorityId) throw new RequestActionError("You are not linked to a Recommending Authority.", 403);
  return ctx.member.authorityId;
}

/** The Recommending Authority recommends a request in their queue. */
export async function recommendRequestAction(requestId: string, expectedRevision?: number) {
  return run("authority.act", "Could not record your recommendation.", async (ctx, ip) => {
    const done = await recommendRequest(db, {
      access: { via: "LOGIN", orgId: ctx.org.id, requestId: uuid.parse(requestId), authorityId: authorityIdOf(ctx) },
      actor: actorOf(ctx),
      ip,
      expectedRevision: revision.parse(expectedRevision),
    });
    await emailRecommended(done);
    return { recommendedAt: done.recommendedAt.toISOString() };
  });
}

/** The Recommending Authority sends a request back to its submitter with remarks (required). */
export async function sendBackByAuthorityAction(requestId: string, remarks: string, expectedRevision?: number) {
  return run("authority.act", "Could not send this back.", async (ctx, ip) => {
    const parsed = authorityRejectSchema.parse({ remarks });
    const sent = await sendBackByAuthority(db, {
      access: { via: "LOGIN", orgId: ctx.org.id, requestId: uuid.parse(requestId), authorityId: authorityIdOf(ctx) },
      actor: actorOf(ctx),
      ip,
      remarks: parsed.remarks,
      expectedRevision: revision.parse(expectedRevision),
    });
    await emailSentBack(sent, sent.actorName, parsed.remarks);
    return {};
  });
}

/** The Recommending Authority rejects a request for good (remarks required). Not available to an executive authority. */
export async function rejectByAuthorityAction(requestId: string, remarks: string, expectedRevision?: number) {
  return run("authority.act", "Could not reject this submission.", async (ctx, ip) => {
    const parsed = rejectSubmissionSchema.parse({ remarks });
    const done = await rejectByAuthority(db, {
      access: { via: "LOGIN", orgId: ctx.org.id, requestId: uuid.parse(requestId), authorityId: authorityIdOf(ctx) },
      actor: actorOf(ctx),
      ip,
      remarks: parsed.remarks,
      expectedRevision: revision.parse(expectedRevision),
    });
    await emailRejected(done, done.actorName, parsed.remarks);
    return {};
  });
}

const levelDecision = z.enum(["APPROVED", "SENT_BACK", "REJECTED"], { message: "Please choose Approve, Send back or Reject." });

/**
 * One approval level (an extra step of the request's workflow) decides: approve, send back or reject. The decision and what
 * follows from it (the send-back / rejection, same as the Recommending Authority's) are written in ONE transaction.
 */
export async function decideApprovalLevelAction(requestId: string, stageId: string, decision: string, remarks?: string, expectedRevision?: number) {
  return run("approval.act", "Could not record your decision.", async (ctx, ip) => {
    const actor = actorOf(ctx);
    const text = typeof remarks === "string" ? remarks.trim() : "";
    const done = await decideApprovalLevel(db, {
      orgId: ctx.org.id,
      requestId: uuid.parse(requestId),
      stageId: z.string().min(1, "This approval level could not be found.").max(100).parse(stageId),
      decision: levelDecision.parse(decision),
      actor: { ...actor, memberId: ctx.member.id },
      remarks: text,
      ip,
      expectedRevision: revision.parse(expectedRevision),
    });
    await emailLevelDecision(done, actor.name, text);
    return { decision: done.recorded.decision, effect: done.recorded.effect.kind };
  });
}
