/**
 * The Payment Desk audit trail (pa_audit_log). Every row carries the organisation, so an
 * organisation's log can only ever show its own history.
 *
 * Two ways to write, matching how the original used its audit log:
 *  - writeAudit: INSIDE the business transaction. The entry commits or rolls back together with the
 *    change it records; if the insert fails the whole transaction fails (a change without its audit
 *    entry must not be committed).
 *  - writeAuditSafe: best effort, for things recorded AFTER the work is done (a PDF was generated, an
 *    email failed to send). A failure is logged and swallowed, and it can never abort the caller's
 *    transaction (it runs in a savepoint).
 */
import type { DB, Tx } from "../client";
import { paAuditLog } from "../schema-payadv";

export interface AuditEntry {
  orgId: string;
  /** What the entry is about; at most one of these is normally set. They must already be checked as belonging to `orgId`. */
  requestId?: string | null;
  refundId?: string | null;
  vendorRequestId?: string | null;
  /** e.g. SUBMITTED, RESUBMITTED, AUTHORITY_APPROVED, SENT_BACK, PAYMENT_RECORDED, PDF_GENERATED. */
  action: string;
  /** Who did it, as shown in the log (a name, or "System"). */
  actor: string;
  actorUserId?: string | null;
  ip?: string | null;
  details?: Record<string, unknown> | null;
}

function toRow(entry: AuditEntry) {
  return {
    orgId: entry.orgId,
    requestId: entry.requestId ?? null,
    refundId: entry.refundId ?? null,
    vendorRequestId: entry.vendorRequestId ?? null,
    action: entry.action,
    actor: entry.actor.trim() || "System",
    actorUserId: entry.actorUserId ?? null,
    ipAddress: entry.ip?.trim() || null,
    details: entry.details ?? {},
  };
}

/** Writes one audit entry. Use inside the transaction of the change it records. */
export async function writeAudit(executor: DB | Tx, entry: AuditEntry): Promise<void> {
  await executor.insert(paAuditLog).values(toRow(entry));
}

/** Best-effort audit entry: never throws, never poisons the caller's transaction. Returns whether it was written. */
export async function writeAuditSafe(executor: DB | Tx, entry: AuditEntry): Promise<boolean> {
  try {
    // A nested transaction is a savepoint inside a transaction (and a short transaction on a plain handle).
    await executor.transaction(async (tx) => {
      await tx.insert(paAuditLog).values(toRow(entry));
    });
    return true;
  } catch (error) {
    console.error("[Payment Desk] could not write the audit entry", entry.action, error);
    return false;
  }
}
