/**
 * POST /api/payment-desk/refunds/[id]/decision: the Recommending Authority recommends a refund that names them,
 * sends it back (remarks required) or rejects it (a reason required); an assigned approver does the same for
 * their approval level (the port of the original's /api/authority/refund/[id]/decision). Body: JSON
 * { decision: "RECOMMEND" | "SEND_BACK" | "REJECT", remarks? }.
 *
 * Needs `authority.act` or `approval.act`. 404 for a refund that does not name this person (or is not in their
 * organisation): one authority can never act on another's refund, even knowing its id. 409 when it is not waiting
 * for them (already decided, a second click, or waiting for someone else). The submitter is emailed after the
 * decision has been recorded; that email never fails the decision.
 */
import { NextResponse, type NextRequest } from "next/server";
import { db } from "@/db";
import { UserFacingError } from "@/db/quote-writer";
import { decideRefund, isRefundId } from "@/db/payadv/refund-writer";
import { routeAllowPa } from "@/lib/payadv/context";
import { REFUND_DECISION_FOR, refundDecisionSchema } from "@/lib/payadv/refund/decision";
import { sendRefundDecisionEmail } from "@/lib/payadv/refund/notifications";

const notFound = () => NextResponse.json({ error: "Not found" }, { status: 404 });

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const gate = await routeAllowPa(["authority.act", "approval.act"]);
  if (gate.denied) return gate.denied;
  const { ctx } = gate;
  const { id } = await params;
  if (!isRefundId(id)) return notFound();

  const parsed = refundDecisionSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid request" }, { status: 400 });
  const decision = REFUND_DECISION_FOR[parsed.data.decision];

  let result;
  try {
    result = await decideRefund(db, {
      orgId: ctx.org.id,
      refundId: id,
      actor: ctx,
      decision,
      remarks: decision === "RECOMMENDED" ? null : (parsed.data.remarks ?? null),
      ip: request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null,
    });
  } catch (error) {
    if (error instanceof UserFacingError) return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });

  if (result.emailSubmitter) await sendRefundDecisionEmail(ctx.org, result.facts, result.decision, result.by, result.remarks);
  return NextResponse.json({ ok: true, status: result.standing.key, label: result.standing.label });
}
