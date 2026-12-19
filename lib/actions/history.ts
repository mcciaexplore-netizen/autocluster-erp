"use server";

/**
 * The History pop-up: everything the Activity log holds about one record. Who may see it depends on the kind of record
 * (lib/history.ts HISTORY_KINDS): the same permission that lets them see the record. Unknown kinds show nothing.
 */
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { allow } from "@/lib/auth/guard";
import { HISTORY_KINDS, isHistoryKind, type HistoryEntry } from "@/lib/history";

const MAX_ENTRIES = 100;

export async function historyAction(entityType: string, entityId: string): Promise<{ ok: true; label: string; entries: HistoryEntry[]; more: boolean } | { ok: false; message: string }> {
  if (typeof entityType !== "string" || typeof entityId !== "string" || !isHistoryKind(entityType) || !entityId || entityId.length > 120) {
    return { ok: false, message: "There is no history to show for this." };
  }
  const kind = HISTORY_KINDS[entityType];
  const g = await allow(kind.perms);
  if (!g.ok) return g;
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
