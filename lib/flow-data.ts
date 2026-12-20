import "server-only";
import { connection } from "next/server";
import { asc } from "drizzle-orm";
import { db } from "@/db";
import { listDepartmentOptions, loadFlowFor, requestableRules } from "@/db/flow-writer";
import { approvalRules } from "@/db/schema";
import { need } from "@/lib/auth/guard";
import { FLOW_STAGE_LABEL, type FlowStage } from "@/lib/flow/flow";
import { getToAsk, type ToAskSection } from "@/lib/quotes-to-ask";

export interface ApprovalCard {
  id: string;
  ruleKey: string;
  ruleName: string;
  summary: string;
  reason: string;
  link: string | null;
  deptCode: string | null;
  requestedBy: string;
  requestedByMe: boolean;
  requestedAt: string;
  status: string;
  stage: string;
  stageLabel: string;
  waitingFor: string;
  mine: boolean;
  steps: { id: number; stage: string; action: string; who: string; reason: string; at: string }[];
}

export interface MyApprovals {
  cards: ApprovalCard[];
  requestable: { key: string; no: number; action: string; note: string | null }[];
  departments: { code: string; name: string }[];
  /** Quotations whose rate or discount needs approval but is not asked yet: for the people the approval table lets ask (row 1). */
  toAsk: ToAskSection;
  focus: string | null;
}

/** Everything My approvals shows: what is waiting for this person, what they asked, and what has been decided; plus what they may ask for. */
export async function getMyApprovals(focus: string | null): Promise<MyApprovals> {
  await connection();
  const me = await need("org.requests");
  const [rows, requestable, departments, rules, toAsk] = await Promise.all([
    loadFlowFor(db, me.id),
    requestableRules(db, me.id),
    listDepartmentOptions(db),
    db.select({ key: approvalRules.key, action: approvalRules.action }).from(approvalRules).orderBy(asc(approvalRules.sortNo)),
    getToAsk(me.id),
  ]);
  const ruleName = new Map(rules.map((r) => [r.key, r.action]));
  return {
    cards: rows.map((r) => ({
      id: r.req.id,
      ruleKey: r.req.ruleKey,
      ruleName: ruleName.get(r.req.ruleKey) ?? r.req.ruleKey,
      summary: r.req.summary,
      reason: r.req.reason,
      link: r.req.link,
      deptCode: r.req.deptCode,
      requestedBy: r.requesterName,
      requestedByMe: r.req.requestedBy === me.id,
      requestedAt: r.req.requestedAt.toISOString(),
      status: r.req.status,
      stage: r.req.stage,
      stageLabel: FLOW_STAGE_LABEL[r.req.stage as FlowStage] ?? r.req.stage,
      waitingFor: r.waitingFor,
      mine: r.mine,
      steps: r.steps.map((s) => ({ id: s.id, stage: s.stage, action: s.action, who: s.userName, reason: s.reason, at: s.at.toISOString() })),
    })),
    requestable,
    departments,
    toAsk,
    focus,
  };
}
