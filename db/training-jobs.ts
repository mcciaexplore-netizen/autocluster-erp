/** Skill Development's 15-minute job, from 09:00 India time while the module is on: once a programme is over and feedback is in, the AGM and the MD are told, once. */
import { and, eq, inArray, isNull, lt } from "drizzle-orm";
import { todayInIndia } from "../lib/tickets";
import { averages } from "../lib/training/rules";
import type { DB } from "./client";
import { sendNotices } from "./notice-writer";
import { loadDirectory } from "./org-writer";
import { trnFeedback, trnProgrammes, trnRegistrations } from "./schema-training";

export async function trainingEvery15Minutes(db: DB, now: Date = new Date()): Promise<{ feedbackTold: number }> {
  if (new Date(now.getTime() + 330 * 60_000).getUTCHours() < 9) return { feedbackTold: 0 };
  const over = await db.select().from(trnProgrammes).where(and(eq(trnProgrammes.status, "OPEN"), isNull(trnProgrammes.feedbackToldAt), lt(trnProgrammes.endsOn, todayInIndia(now))));
  if (!over.length) return { feedbackTold: 0 };
  const dir = await loadDirectory(db);
  const people = [...new Set([...dir.agm, ...dir.md])];
  if (!people.length) return { feedbackTold: 0 }; // told once someone is named
  const rows = await db.select({ p: trnRegistrations.programmeId, answers: trnFeedback.answers }).from(trnFeedback).innerJoin(trnRegistrations, eq(trnRegistrations.id, trnFeedback.registrationId)).where(and(inArray(trnRegistrations.programmeId, over.map((p) => p.id)), eq(trnRegistrations.status, "REGISTERED")));
  let feedbackTold = 0;
  for (const p of over) {
    const mine = rows.filter((r) => r.p === p.id);
    if (!mine.length) continue;
    await sendNotices(db, "training", people.map((userId) => ({ userId, title: `Feedback received: ${p.title}`, body: `${mine.length} ${mine.length === 1 ? "person" : "people"}. ${averages(mine).map((a) => `${a.question} ${a.average}`).join(", ")} (out of 5).`, link: `/training/${p.id}`, key: `feedback:${p.id}` })));
    await db.update(trnProgrammes).set({ feedbackToldAt: now }).where(eq(trnProgrammes.id, p.id));
    feedbackTold++;
  }
  return { feedbackTold };
}
