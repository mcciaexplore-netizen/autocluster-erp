"use server";

/**
 * The Test Request Form (Module 4): make it for an enquiry, record when it was sent and when it came back, send what is waiting in
 * the outbox once email is connected. Every action needs "quotes.trf", and the enquiry must be one the person may work on.
 */
import "@/db/flow-hooks";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { buildTrf, markTrf, sendOutboxItem } from "@/db/trf-writer";
import { trfOutbox } from "@/db/schema";
import { assertLeadsInScope, leadScopeOf } from "@/lib/crm/lead-scope";
import { runAction, uuid, day } from "@/lib/actions/run-action";
import { cleanReason } from "@/lib/reason";
import { UserFacingError } from "@/db/quote-writer";

async function scope(me: Parameters<typeof leadScopeOf>[0], leadId: string) {
  await assertLeadsInScope(leadScopeOf(me), [leadId]);
}

export async function buildTrfAction(leadId: string, again = false) {
  return runAction("quotes.trf", async (me) => {
    const id = uuid.parse(leadId);
    await scope(me, id);
    return buildTrf(db, id, me.id, { again });
  });
}

export async function markTrfAction(leadId: string, what: "SENT" | "RECEIVED", on: string, reason?: string) {
  return runAction("quotes.trf", async (me) => {
    const id = uuid.parse(leadId);
    await scope(me, id);
    const w = z.enum(["SENT", "RECEIVED"]).parse(what);
    let why: string | undefined;
    if (reason != null) {
      const c = cleanReason(reason);
      if (!c.ok) throw new UserFacingError(c.message);
      why = c.reason;
    }
    return markTrf(db, id, w, day.parse(on), me.id, why);
  });
}

export async function sendOutboxAction(outboxId: string) {
  return runAction("quotes.trf", async (me) => {
    const id = uuid.parse(outboxId);
    const [o] = await db.select({ leadId: trfOutbox.leadId }).from(trfOutbox).where(eq(trfOutbox.id, id));
    if (o) await scope(me, o.leadId);
    await sendOutboxItem(db, id, me.id);
    return {};
  });
}
