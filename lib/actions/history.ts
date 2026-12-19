"use server";

/**
 * The History pop-up: everything the Activity log holds about one record. Who may see it depends on the kind of record
 * (lib/history.ts HISTORY_KINDS): the same permission that lets them see the record. Unknown kinds show nothing.
 */
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { getCurrentUser } from "@/lib/auth/current-user";
import { allow, CHANGE_PASSWORD_FIRST, signedInUser } from "@/lib/auth/guard";
import { assertLeadsInScope, leadScopeOf } from "@/lib/crm/lead-scope";
import { UserFacingError } from "@/db/quote-writer";
import { HISTORY_KINDS, isHistoryKind, type HistoryEntry } from "@/lib/history";

const MAX_ENTRIES = 100;

export async function historyAction(entityType: string, entityId: string): Promise<{ ok: true; label: string; entries: HistoryEntry[]; more: boolean } | { ok: false; message: string }> {
  // Someone still on a temporary password gets the same answer as from every other action, whatever they send (issue #37).
  if ((await getCurrentUser())?.mustChangePassword) return { ok: false, message: CHANGE_PASSWORD_FIRST };
  if (typeof entityType !== "string" || typeof entityId !== "string" || !isHistoryKind(entityType) || !entityId || entityId.length > 120) {
    return { ok: false, message: "There is no history to show for this." };
  }
  const kind = HISTORY_KINDS[entityType];
  const g = await allow(kind.perms);
  if (!g.ok) return g;
  // Enquiries: only the ones in the person's own departments (or assigned to them), as on the board.
  if (entityType === "lead") {
    const me = await signedInUser();
    if (!me || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(entityId)) return { ok: false, message: "There is no history to show for this." };
    try {
      await assertLeadsInScope(leadScopeOf(me), [entityId]);
    } catch (e) {
      if (e instanceof UserFacingError) return { ok: false, message: e.message };
      return { ok: false, message: "There is no history to show for this." };
    }
  }
  const r = await db.execute<{ id: number; at: string; who: string | null; action: string; summary: string }>(sql`
    select a.id, a.created_at::text as at, u.full_name as who, a.action, a.summary
    from activity_log a
    left join app_users u on u.id = a.user_id
    where a.entity_type = ${entityType} and a.entity_id = ${entityId}
    order by a.created_at desc, a.id desc
    limit ${MAX_ENTRIES + 1}`);
  const entries: HistoryEntry[] = r.rows.slice(0, MAX_ENTRIES).map((x) => ({ id: x.id, at: new Date(x.at).toISOString(), who: x.who ?? "System", action: x.action, summary: x.summary }));
  return { ok: true, label: kind.label, entries, more: r.rows.length > MAX_ENTRIES };
}
