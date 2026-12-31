/**
 * The approval flow (Module 4): raise a request for one of the approval table's actions, approve or reject each step with a reason,
 * withdraw it. Generic by action key: a module asks for an approval and is told the answer through a hook (registerFlowHook), so
 * Quotations, Purchase, Projects and the rest all use this one piece. Kept free of Next.js imports.
 *
 * What a step needs, who may decide, and the rules (nobody approves their own request, ...) are in lib/flow/flow.ts and
 * lib/org/approval-table.ts. This file only reads and writes the rows, and tells people.
 */
import { and, asc, eq, sql } from "drizzle-orm";
import { reportActivity } from "../lib/auth/actor";
import { afterApproval, askerIds, deciders, FLOW_STAGE_LABEL, mayDecide, nobodyAtStart, startStage, type FlowStage, type FlowState, type FlowStatus } from "@/lib/flow/flow";
import { mayRequest, nobodyMessage, withFixedFinal, type Directory } from "@/lib/org/approval-table";
import { cleanReason, withReason } from "@/lib/reason";
import { approvalStep, approverRoles } from "@/lib/next-step";
import type { DB, Tx } from "./client";
import { sendNotices } from "./notice-writer";
import { loadDirectory } from "./org-writer";
import { UserFacingError } from "./quote-writer";
import { appUsers, approvalRules, departments, flowRequests, flowSteps, type FlowRequest, type FlowStep } from "./schema";

// ---- Hooks: what a module does with the answer -----------------------------------------------------------------------------

export interface FlowHook {
  /** Runs just before the final approval is recorded; a UserFacingError it throws refuses the approval (and nothing is saved). */
  beforeFinalApproval?(tx: Tx, req: FlowRequest): Promise<void>;
  /** Runs in the same transaction as the final approval. */
  onApproved?(tx: Tx, req: FlowRequest): Promise<void>;
  onRejected?(tx: Tx, req: FlowRequest): Promise<void>;
  onCancelled?(tx: Tx, req: FlowRequest): Promise<void>;
}
const g = globalThis as unknown as { acdriFlowHooks?: Map<string, FlowHook> };
const hooks = (): Map<string, FlowHook> => (g.acdriFlowHooks ??= new Map());
export const registerFlowHook = (subjectKind: string, hook: FlowHook) => void hooks().set(subjectKind, hook);

const AREA = "Approvals";
export const FLOW_ENTITY = "flow_request";

export const flowStateOf = (r: FlowRequest): FlowState => ({
  status: r.status as FlowStatus,
  stage: r.stage as FlowStage,
  firstTokens: r.firstTokens,
  finalTokens: r.finalTokens,
  requestedBy: r.requestedBy,
  deptCode: r.deptCode,
});

async function userName(db: DB | Tx, id: string | null): Promise<string> {
  if (!id) return "Someone";
  const [u] = await db.select({ n: appUsers.fullName }).from(appUsers).where(eq(appUsers.id, id));
  return u?.n ?? "Someone";
}

/** The levels and departments a person holds, from the directory (for "who may ask"). */
export function whoIs(userId: string, dir: Directory): { levels: number[]; deptCodes: string[] } {
  const levels = [...dir.levelHolders].filter(([, ids]) => ids.includes(userId)).map(([n]) => n);
  const deptCodes = [...dir.members].filter(([, ids]) => ids.includes(userId)).map(([c]) => c);
  return { levels, deptCodes };
}

/**
 * May this person ask for this action, as the approval table says (its "asked by" column)? For row 1 (a special rate or discount)
 * that is the head of a department, not the person who makes the quotation.
 */
export async function mayAsk(db: DB | Tx, ruleKey: string, userId: string): Promise<boolean> {
  const [rule] = await db.select({ requestedBy: approvalRules.requestedBy }).from(approvalRules).where(eq(approvalRules.key, ruleKey));
  if (!rule) return false;
  return mayRequest(rule.requestedBy, whoIs(userId, await loadDirectory(db)));
}

/** Tells the people the table lets ask for this action that something waits for their request (never the person who made it). */
export async function tellAskers(db: DB | Tx, ruleKey: string, deptCode: string | null, notice: { title: string; body: string; link: string; key: string }, exceptUserId: string): Promise<void> {
  const [rule] = await db.select({ requestedBy: approvalRules.requestedBy }).from(approvalRules).where(eq(approvalRules.key, ruleKey));
  if (!rule) return;
  const ids = askerIds(rule.requestedBy, await loadDirectory(db), deptCode).filter((id) => id !== exceptUserId);
  await sendNotices(db, "approval", ids.map((userId) => ({ userId, title: notice.title, body: notice.body, link: notice.link, key: notice.key })));
}

// ---- Raise ----------------------------------------------------------------------------------------------------------------------

export interface RaiseInput {
  ruleKey: string;
  subjectKind: string;
  subjectId?: string | null;
  subjectLabel: string;
  link?: string | null;
  deptCode?: string | null;
  summary: string;
  reason: string;
  payload?: Record<string, unknown>;
  /** app_users.id of the person asking. */
  requestedBy: string;
  /**
   * true (the default, for the general "Ask for approval" page): the person must be one the table lists under "asked by" for this
   * action. A module that checks its own permission first (e.g. a quotation maker raising a special rate) passes false.
   */
  checkRequester?: boolean;
}

export async function raiseFlow(db: DB | Tx, input: RaiseInput): Promise<FlowRequest> {
  const why = cleanReason(input.reason);
  if (!why.ok) throw new UserFacingError(why.message);
  return db.transaction(async (tx) => {
    const [rule] = await tx.select().from(approvalRules).where(eq(approvalRules.key, input.ruleKey));
    if (!rule) throw new UserFacingError("This kind of approval is not in the approval table.");
    const dir = await loadDirectory(tx);
    if (input.checkRequester !== false) {
      const me = whoIs(input.requestedBy, dir);
      if (!mayRequest(rule.requestedBy, me)) throw new UserFacingError("The approval table does not list you as someone who may ask for this.");
    }
    const first = [...rule.firstApprovers];
    // A row that must keep its fixed approver (the MD for a special discount, Issue #102) asks them even if the saved row lost them.
    const final = withFixedFinal(rule.key, rule.finalApprovers);
    if (!first.length && !final.length) throw new UserFacingError("Nobody is set to approve this yet. Ask your admin to fill in the approval table (Settings > Organisation).");
    const nobody = nobodyAtStart(first, final, input.deptCode ?? null, dir);
    if (nobody.length) throw new UserFacingError(`${nobodyMessage(nobody)} Ask your admin to assign them (Settings > Organisation).`);
    if (input.subjectId) {
      const [open] = await tx
        .select({ id: flowRequests.id })
        .from(flowRequests)
        .where(and(eq(flowRequests.subjectKind, input.subjectKind), eq(flowRequests.subjectId, input.subjectId), eq(flowRequests.ruleKey, input.ruleKey), eq(flowRequests.status, "WAITING")));
      if (open) throw new UserFacingError("There is already a request waiting for approval for this. Please wait for it, or withdraw it first.");
    }
    const stage = startStage(first);
    const [req] = await tx
      .insert(flowRequests)
      .values({
        ruleKey: input.ruleKey,
        subjectKind: input.subjectKind,
        subjectId: input.subjectId ?? null,
        subjectLabel: input.subjectLabel,
        link: input.link ?? null,
        deptCode: input.deptCode ?? null,
        summary: input.summary,
        reason: why.reason,
        payload: input.payload ?? null,
        requestedBy: input.requestedBy,
        stage,
        firstTokens: first,
        finalTokens: final,
      })
      .returning();
    await tx.insert(flowSteps).values({ requestId: req.id, stage: "RAISED", action: "RAISE", userId: input.requestedBy, reason: why.reason });
    const who = await userName(tx, input.requestedBy);
    await reportActivity(tx, { area: AREA, action: "asked", summary: withReason(`${who} asked for approval: ${input.summary}.`, why.reason), entityType: FLOW_ENTITY, entityId: req.id });
    await tellDeciders(tx, req, [], dir);
    return req;
  });
}

async function tellDeciders(tx: Tx, req: FlowRequest, steps: FlowStep[], dir: Directory) {
  const ids = deciders(flowStateOf(req), steps, dir);
  await sendNotices(
    tx,
    "approval",
    ids.map((userId) => ({ userId, title: `Waiting for your ${req.stage === "FIRST" ? "first" : "final"} approval`, body: req.summary, link: "/my-approvals", key: `${req.id}:${req.stage}` })),
  );
}

// ---- Decide ---------------------------------------------------------------------------------------------------------------------

export async function decideFlow(db: DB | Tx, id: string, userId: string, action: "APPROVE" | "REJECT", reason: string): Promise<FlowRequest> {
  const why = cleanReason(reason);
  if (!why.ok) throw new UserFacingError(why.message);
  return db.transaction(async (tx) => {
    const [locked] = await tx.select().from(flowRequests).where(eq(flowRequests.id, id)).for("update");
    if (!locked) throw new UserFacingError("This request could not be found.");
    const steps = await tx.select().from(flowSteps).where(eq(flowSteps.requestId, id)).orderBy(asc(flowSteps.id));
    const dir = await loadDirectory(tx);
    const can = mayDecide(flowStateOf(locked), steps, userId, dir);
    if (!can.ok) throw new UserFacingError(can.message);
    const [step] = await tx.insert(flowSteps).values({ requestId: id, stage: locked.stage, action, userId, reason: why.reason }).returning();
    const who = await userName(tx, userId);
    const stageName = FLOW_STAGE_LABEL[locked.stage as FlowStage].toLowerCase();
    let next: { status: FlowStatus; stage: FlowStage };
    if (action === "REJECT") next = { status: "REJECTED", stage: locked.stage as FlowStage };
    else next = afterApproval(flowStateOf(locked), [...steps, step], dir);
    if (action === "APPROVE" && next.status === "APPROVED") await hooks().get(locked.subjectKind)?.beforeFinalApproval?.(tx, locked);
    const done = next.status !== "WAITING";
    const [req] = await tx
      .update(flowRequests)
      .set({ status: next.status, stage: next.stage, decidedAt: done ? new Date() : null })
      .where(eq(flowRequests.id, id))
      .returning();
    const verb = action === "REJECT" ? "rejected" : "approved";
    await reportActivity(tx, { area: AREA, action: verb, summary: withReason(`${who} ${verb} (${stageName}): ${req.summary}.`, why.reason), entityType: FLOW_ENTITY, entityId: id });
    if (done) {
      const hook = hooks().get(req.subjectKind);
      if (req.status === "APPROVED") await hook?.onApproved?.(tx, req);
      else await hook?.onRejected?.(tx, req);
      await sendNotices(tx, "approval", [
        { userId: req.requestedBy, title: req.status === "APPROVED" ? "Your request was approved" : "Your request was rejected", body: req.summary, link: req.link ?? "/my-approvals", key: `${req.id}:done` },
      ]);
    } else if (next.stage !== locked.stage) {
      await tellDeciders(tx, req, [...steps, step], dir);
    }
    return req;
  });
}

/** The person who asked withdraws a request that is still waiting. */
export async function cancelFlow(db: DB | Tx, id: string, userId: string, reason: string): Promise<FlowRequest> {
  const why = cleanReason(reason);
  if (!why.ok) throw new UserFacingError(why.message);
  return db.transaction(async (tx) => {
    const [locked] = await tx.select().from(flowRequests).where(eq(flowRequests.id, id)).for("update");
    if (!locked) throw new UserFacingError("This request could not be found.");
    if (locked.status !== "WAITING") throw new UserFacingError("Only a request that is still waiting can be withdrawn.");
    if (locked.requestedBy !== userId) throw new UserFacingError("Only the person who asked can withdraw the request.");
    await tx.insert(flowSteps).values({ requestId: id, stage: "CANCELLED", action: "CANCEL", userId, reason: why.reason });
    const [req] = await tx.update(flowRequests).set({ status: "CANCELLED", decidedAt: new Date() }).where(eq(flowRequests.id, id)).returning();
    await reportActivity(tx, { area: AREA, action: "withdrawn", summary: withReason(`${await userName(tx, userId)} withdrew the request: ${req.summary}.`, why.reason), entityType: FLOW_ENTITY, entityId: id });
    await hooks().get(req.subjectKind)?.onCancelled?.(tx, req);
    return req;
  });
}

/** "First approval: HOD of Environmental Testing (Demo Name)", and what is missing when nobody can decide. */
const waitingText = (r: FlowRequest, names: readonly string[], deptNames: ReadonlyMap<string, string>, dir: Directory): string => {
  const s = approvalStep({ stage: r.stage, tokens: r.stage === "FIRST" ? r.firstTokens : r.finalTokens, dept: deptNames.get(r.deptCode ?? "") ?? "the department", deptCode: r.deptCode, names }, dir);
  const who = approverRoles(r.stage === "FIRST" ? r.firstTokens : r.finalTokens, deptNames.get(r.deptCode ?? "") ?? "the department");
  return `${FLOW_STAGE_LABEL[r.stage as FlowStage]}: ${who}${names.length ? ` (${names.join(", ")})` : s.missing ? `. ${s.missing.text} in ${s.missing.where}` : ""}`;
};
const deptNamesOf = async (db: DB): Promise<Map<string, string>> => new Map((await db.select({ c: departments.code, n: departments.name }).from(departments)).map((d) => [d.c, d.n]));

// ---- Reading --------------------------------------------------------------------------------------------------------------------

export interface FlowRow {
  req: FlowRequest;
  requesterName: string;
  steps: (FlowStep & { userName: string })[];
  /** The person can decide it now. */
  mine: boolean;
  /** Plain words: who it waits for. */
  waitingFor: string;
}

/** Every request a person is concerned with: asked of them, asked by them, or decided by them. */
export async function loadFlowFor(db: DB, userId: string, opts: { limit?: number; all?: boolean } = {}): Promise<FlowRow[]> {
  const dir = await loadDirectory(db);
  const reqs = await db.select().from(flowRequests).orderBy(sql`${flowRequests.requestedAt} desc`).limit(opts.limit ?? 300);
  const ids = reqs.map((r) => r.id);
  const steps = ids.length ? await db.select().from(flowSteps).where(sql`${flowSteps.requestId} = any(${sql.param(ids)}::uuid[])`).orderBy(asc(flowSteps.id)) : [];
  const users = await db.select({ id: appUsers.id, n: appUsers.fullName }).from(appUsers);
  const name = new Map(users.map((u) => [u.id, u.n]));
  const deptNames = await deptNamesOf(db);
  const rows: FlowRow[] = [];
  for (const r of reqs) {
    const mySteps = steps.filter((s) => s.requestId === r.id);
    const st = flowStateOf(r);
    const mine = r.status === "WAITING" && mayDecide(st, mySteps, userId, dir).ok;
    const involved = opts.all || mine || r.requestedBy === userId || mySteps.some((s) => s.userId === userId);
    if (!involved) continue;
    const who = deciders(st, mySteps, dir).map((id) => name.get(id) ?? "someone");
    rows.push({
      req: r,
      requesterName: name.get(r.requestedBy) ?? "Someone",
      steps: mySteps.map((s) => ({ ...s, userName: s.userId ? (name.get(s.userId) ?? "Someone") : "System" })),
      mine,
      waitingFor: r.status !== "WAITING" ? "" : waitingText(r, who, deptNames, dir),
    });
  }
  return rows;
}

/** One request for a page that shows it (a test report): where it stands, who it waits for, and whether this person may decide it now. */
export async function flowLineFor(db: DB, requestId: string, userId: string): Promise<{ status: string; stage: string; waitingFor: string; mine: boolean; reason: string } | null> {
  const [r] = await db.select().from(flowRequests).where(eq(flowRequests.id, requestId));
  if (!r) return null;
  const dir = await loadDirectory(db);
  const steps = await db.select().from(flowSteps).where(eq(flowSteps.requestId, requestId)).orderBy(asc(flowSteps.id));
  const st = flowStateOf(r);
  const names = new Map((await db.select({ id: appUsers.id, n: appUsers.fullName }).from(appUsers)).map((u) => [u.id, u.n]));
  const who = deciders(st, steps, dir).map((id) => names.get(id) ?? "someone");
  const deptNames = await deptNamesOf(db);
  return {
    status: r.status,
    stage: r.stage,
    waitingFor: r.status !== "WAITING" ? "" : waitingText(r, who, deptNames, dir),
    mine: r.status === "WAITING" && mayDecide(st, steps, userId, dir).ok,
    reason: r.reason,
  };
}

/** The actions a person may ask for (the table's "asked by" matches them). */
export async function requestableRules(db: DB, userId: string) {
  const dir = await loadDirectory(db);
  const me = whoIs(userId, dir);
  const rules = await db.select().from(approvalRules).orderBy(asc(approvalRules.sortNo));
  return rules.filter((r) => mayRequest(r.requestedBy, me)).map((r) => ({ key: r.key, no: r.sortNo, action: r.action, note: r.note }));
}

export const listDepartmentOptions = (db: DB) => db.select({ code: departments.code, name: departments.name }).from(departments).orderBy(asc(departments.sortOrder));
