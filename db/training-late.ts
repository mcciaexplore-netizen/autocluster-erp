/**
 * Late entries of a training programme (Module 10): a few days after its last day (Settings > Skill Development) a programme is closed for entries. The
 * special case is a request with a reason, which the AGM or the MD answers; a yes opens the programme again for a few days. Free of Next.js imports.
 */
import { and, desc, eq } from "drizzle-orm";
import { formatDate } from "../lib/format";
import { withReason } from "../lib/reason";
import { addDays, todayInIndia } from "../lib/tickets";
import { LATE_OPEN_DAYS } from "../lib/training/rules";
import type { DB, Tx } from "./client";
import { sendNotices } from "./notice-writer";
import { loadDirectory } from "./org-writer";
import { UserFacingError } from "./quote-writer";
import { trnLateRequests, trnProgrammes } from "./schema-training";
import { getTrnSettings, mustTraining, needReason, trnLog, type TrnUser } from "./training-common";

/** The last day entries are taken without asking, whether the programme is closed today, and until when a yes keeps it open. */
export async function lateState(db: DB | Tx, p: { id: string; endsOn: string }, today: string) {
  const closesOn = addDays(p.endsOn, (await getTrnSettings(db)).lateDays);
  const [last] = await db.select().from(trnLateRequests).where(eq(trnLateRequests.programmeId, p.id)).orderBy(desc(trnLateRequests.id)).limit(1);
  const openUntil = last?.status === "APPROVED" && last.openUntil && last.openUntil >= today ? last.openUntil : null;
  return { closesOn, locked: today > closesOn && !openUntil, openUntil, last };
}

/** Refuses an entry on a programme that is closed for entries. */
export async function mustBeOpenForEntry(tx: Tx, p: { id: string; endsOn: string }, today: string): Promise<void> {
  const s = await lateState(tx, p, today);
  if (s.locked) throw new UserFacingError(`This programme closed for entries on ${formatDate(s.closesOn)}. Ask the AGM or the MD to open it again.`);
}

async function lock(tx: Tx, id: string) {
  const [p] = await tx.select().from(trnProgrammes).where(eq(trnProgrammes.id, id)).for("update");
  if (!p) throw new UserFacingError("This programme could not be found.");
  return p;
}

export async function askLateEntry(db: DB, me: TrnUser, programmeId: string, reason: string, today = todayInIndia()): Promise<void> {
  mustTraining(me, "training.manage");
  const why = needReason(reason);
  await db.transaction(async (tx) => {
    const p = await lock(tx, programmeId);
    if (p.status === "CANCELLED") throw new UserFacingError("This programme was cancelled.");
    const s = await lateState(tx, p, today);
    if (!s.locked) throw new UserFacingError("This programme is still open for entries.");
    if (s.last?.status === "WAITING") throw new UserFacingError("The AGM and the MD have already been asked.");
    const dir = await loadDirectory(tx);
    const deciders = [...new Set([...dir.agm, ...dir.md])].filter((id) => id !== me.id);
    if (!deciders.length) throw new UserFacingError("No AGM or MD is named yet (Settings > Organisation).");
    const [r] = await tx.insert(trnLateRequests).values({ programmeId, reason: why, requestedBy: me.id }).returning({ id: trnLateRequests.id });
    await trnLog(tx, { kind: "programme", id: programmeId }, "late entry", withReason("Asked the AGM or the MD to open the programme for late entries.", why), me.id);
    await sendNotices(tx, "training", deciders.map((userId) => ({ userId, title: `Late entries asked for: ${p.title}`, body: `${p.number} closed on ${formatDate(s.closesOn)}. Reason: ${why}`, link: `/training/${programmeId}`, key: `late:${r.id}` })));
  });
}

export async function decideLateEntry(db: DB, me: TrnUser, requestId: number, yes: boolean, note: string, today = todayInIndia()): Promise<void> {
  const why = needReason(note);
  await db.transaction(async (tx) => {
    const dir = await loadDirectory(tx);
    if (![...dir.agm, ...dir.md].includes(me.id)) throw new UserFacingError("The AGM or the MD answers this.");
    const [found] = await tx.select().from(trnLateRequests).where(eq(trnLateRequests.id, requestId));
    if (!found) throw new UserFacingError("This request could not be found.");
    const p = await lock(tx, found.programmeId);
    if (found.requestedBy === me.id) throw new UserFacingError("You asked for this, so someone else answers it.");
    const openUntil = yes ? addDays(today, LATE_OPEN_DAYS) : null;
    const [r] = await tx.update(trnLateRequests).set({ status: yes ? "APPROVED" : "REFUSED", decidedBy: me.id, decidedAt: new Date(), note: why, openUntil }).where(and(eq(trnLateRequests.id, requestId), eq(trnLateRequests.status, "WAITING"))).returning();
    if (!r) throw new UserFacingError("This request was already answered.");
    await trnLog(tx, { kind: "programme", id: p.id }, "late entry", withReason(yes ? `Open for late entries until ${formatDate(openUntil!)}.` : "Late entries refused.", why), me.id);
    if (r.requestedBy) await sendNotices(tx, "training", [{ userId: r.requestedBy, title: `Late entries ${yes ? "allowed" : "refused"}: ${p.title}`, body: yes ? `Open until ${formatDate(openUntil!)}. ${why}` : why, link: `/training/${p.id}`, key: `late-answer:${r.id}` }]);
  });
}
