/** What the trainer says of a programme and what Skill Development says of the trainer, both once per trainer and programme (Module 10). */
import { and, eq } from "drizzle-orm";
import { todayInIndia } from "../lib/tickets";
import { TRN_LIMIT } from "../lib/training/rules";
import type { DB, Tx } from "./client";
import { UserFacingError } from "./quote-writer";
import { trnFaculty, trnFacultyEvaluations, trnFacultyFeedback, trnProgrammeFaculty, trnProgrammes } from "./schema-training";
import { getTrnSettings, mustTraining, trnLog, words, type TrnUser } from "./training-common";
import { mustBeOpenForEntry } from "./training-late";

async function taught(tx: Tx, programmeId: string, facultyId: string, today: string) {
  const [p] = await tx.select().from(trnProgrammes).where(eq(trnProgrammes.id, programmeId)).for("update");
  if (!p || p.status !== "OPEN") throw new UserFacingError("This is recorded for an approved programme.");
  if (p.startsOn > today) throw new UserFacingError("The programme has not started yet.");
  const [f] = await tx.select({ name: trnFaculty.name }).from(trnProgrammeFaculty).innerJoin(trnFaculty, eq(trnFaculty.id, trnProgrammeFaculty.facultyId)).where(and(eq(trnProgrammeFaculty.programmeId, programmeId), eq(trnProgrammeFaculty.facultyId, facultyId)));
  if (!f) throw new UserFacingError("This person is not on the faculty of this programme.");
  await mustBeOpenForEntry(tx, p, today);
  return f.name;
}
const mark = (n: number) => Number.isInteger(n) && n >= 1 && n <= 5;

export async function saveFacultyFeedback(db: DB, me: TrnUser, programmeId: string, facultyId: string, scores: number[], comment: string, today = todayInIndia()): Promise<void> {
  mustTraining(me, "training.manage");
  const text = words(comment, TRN_LIMIT.text, "the comment", false);
  await db.transaction(async (tx) => {
    const name = await taught(tx, programmeId, facultyId, today);
    const key = and(eq(trnFacultyFeedback.programmeId, programmeId), eq(trnFacultyFeedback.facultyId, facultyId));
    const [before] = await tx.select().from(trnFacultyFeedback).where(key);
    const questions = before ? before.answers.map((a) => a.question) : (await getTrnSettings(tx)).trainerQuestions;
    if (scores.length !== questions.length || !scores.every(mark)) throw new UserFacingError("Please give every question a mark from 1 to 5.");
    const answers = questions.map((question, i) => ({ question, score: scores[i] }));
    const row = { answers, comment: text, recordedBy: me.id, recordedAt: new Date() };
    await tx.insert(trnFacultyFeedback).values({ programmeId, facultyId, ...row }).onConflictDoUpdate({ target: [trnFacultyFeedback.programmeId, trnFacultyFeedback.facultyId], set: row });
    const say = (a: { question: string; score: number }[]) => a.map((x) => `${x.question} ${x.score}`).join(", ");
    await trnLog(tx, { kind: "programme", id: programmeId }, "trainer's feedback", before ? `Feedback from the trainer ${name} corrected: ${say(before.answers)} to ${say(answers)}.` : `Feedback from the trainer ${name}: ${say(answers)}.`, me.id);
  });
}

export async function saveFacultyEvaluation(db: DB, me: TrnUser, programmeId: string, facultyId: string, score: number, remarks: string, today = todayInIndia()): Promise<void> {
  mustTraining(me, "training.manage");
  if (!mark(score)) throw new UserFacingError("Please give a mark from 1 to 5.");
  const text = words(remarks, TRN_LIMIT.text, "the remarks", false);
  await db.transaction(async (tx) => {
    const name = await taught(tx, programmeId, facultyId, today);
    const [before] = await tx.select().from(trnFacultyEvaluations).where(and(eq(trnFacultyEvaluations.programmeId, programmeId), eq(trnFacultyEvaluations.facultyId, facultyId)));
    if (before && before.score === score && before.remarks === text) return;
    const row = { score, remarks: text, recordedBy: me.id, recordedAt: new Date() };
    await tx.insert(trnFacultyEvaluations).values({ programmeId, facultyId, ...row }).onConflictDoUpdate({ target: [trnFacultyEvaluations.programmeId, trnFacultyEvaluations.facultyId], set: row });
    await trnLog(tx, { kind: "programme", id: programmeId }, "evaluation", `Trainer ${name} evaluated: ${before ? `${before.score} to ` : ""}${score} of 5.${text ? ` ${text}` : ""}`, me.id);
  });
}
