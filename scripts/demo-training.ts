/**
 * Demo data for Skill Development (Module 10): a programme list, two trainers, a committee, a finished programme (attendance, feedback, certificates, budget),
 * one open for registration, one finished visit and a draft. Every person and amount is made up. Run from loadModuleDemos (scripts/demo-modules.ts).
 *
 * Safe to run again (see scripts/demo-kit.ts): each thing is found by its name and left as it is; nothing is deleted. Approval is not played here:
 * the demo programmes are opened directly and their History says so.
 */
import { eq, sql } from "drizzle-orm";
import type { DB } from "../db/client";
import * as s from "../db/schema";
import { trnCatalogue, trnCommittee, trnFaculty, trnProgrammes } from "../db/schema-training";
import { trnLog, type TrnUser } from "../db/training-common";
import { saveFacultyEvaluation, saveFacultyFeedback } from "../db/training-evaluation";
import { saveCatalogueItem } from "../db/training-import";
import { saveMoneyLine } from "../db/training-money";
import { createProgramme, giveCertificates, type ProgrammeInput, register, saveAttendance, saveCommitteeMember, saveFaculty, saveFeedback } from "../db/training-writer";
import { addDays, todayInIndia } from "../lib/tickets";
import { DemoRun, runFor } from "./demo-kit";

const PEOPLE = ["Demo Aarav", "Demo Bela", "Demo Chetan", "Demo Divya", "Demo Esha"];

export async function loadTrainingDemo(db: DB, log: (m: string) => void, run?: DemoRun) {
  const kit = runFor(db, log, run);
  const from = { ...kit.counts };
  const there = await db.execute<{ t: string | null }>(sql`select to_regclass('public.trn_catalogue')::text as t`);
  if (!there.rows[0]?.t) return void kit.skip("training:all", "Skill Development demo", "its tables are not in this database yet (db/manual/2026-12-training-module.sql)");
  const [u] = await db.select({ id: s.appUsers.id }).from(s.appUsers).where(eq(s.appUsers.fullName, "Demo Admin"));
  if (!u) return void kit.skip("training:all", "Skill Development demo", "the demo person Demo Admin is not there");
  const me: TrnUser = { id: u.id, grants: { "training.manage": true, "training.settings": true } };
  const today = todayInIndia();
  const idOf = async (name: string) => (await db.select({ id: trnFaculty.id }).from(trnFaculty).where(eq(trnFaculty.name, name)))[0]?.id;

  for (const [title, kind, fee, payMethod] of [["Demo Basics of CAD", "TRAINING", "2500", "PERSON"], ["Demo Quality Tools", "TRAINING", "40000", "LUMP"], ["Demo Factory Visit", "VISIT", "", "PERSON"]] as const)
    await kit.piece(`training:list:${title}`, `Programme list: ${title}`, async () => (await db.select().from(trnCatalogue).where(eq(trnCatalogue.title, title))).length > 0, () => saveCatalogueItem(db, me, null, { title, kind, fee, payMethod, description: "", isActive: true }));
  for (const [i, name] of ["Demo Trainer One", "Demo Trainer Two"].entries())
    await kit.piece(`training:faculty:${i}`, `Faculty ${name}`, async () => !!(await idOf(name)), async () => void (await saveFaculty(db, me, null, { name, organisation: "Demo Institute", qualification: "", topics: i ? "Quality" : "CAD", phone: `90001 0080${i}`, email: "", isActive: true })));
  for (const [name, role] of [["Demo Chairperson", "Chairperson"], ["Demo Member", "Member"]] as const)
    await kit.piece(`training:committee:${name}`, `Committee ${name}`, async () => (await db.select().from(trnCommittee).where(eq(trnCommittee.name, name))).length > 0, async () => void (await saveCommitteeMember(db, me, null, { name, role, isActive: true })));

  const programme = (title: string, v: Partial<ProgrammeInput>, status: "OPEN" | "DRAFT", then: (id: string, trainer: string) => Promise<void> = async () => {}) =>
    kit.piece(`training:programme:${title}`, `Programme ${title}`, async () => (await db.select().from(trnProgrammes).where(eq(trnProgrammes.title, title))).length > 0, async () => {
      const trainer = (await idOf("Demo Trainer One"))!;
      const id = await createProgramme(db, me, { kind: "TRAINING", title, description: "", startsOn: today, endsOn: today, timing: "10 a.m. to 5 p.m.", venue: "Demo training room", seats: 20, payMethod: "PERSON", fee: "", receiptOnly: false, gstApplies: true, facultyIds: [trainer], ...v }, today);
      if (status === "OPEN") {
        await db.update(trnProgrammes).set({ status }).where(eq(trnProgrammes.id, id));
        await trnLog(db, { kind: "programme", id }, "approved", "Opened as demo data, without the approval steps.", me.id);
      }
      await then(id, trainer);
    }, ["training:faculty:0"]);
  const person = (name: string, i: number) => ({ name, phone: `90001 0081${i}`, email: "", organisation: i % 2 ? "Demo Company" : "Demo College", designation: "", fee: null, feeReason: "" });

  await programme("Demo CAD for beginners", { startsOn: addDays(today, -4), endsOn: addDays(today, -3), fee: "2500" }, "OPEN", async (id, trainer) => {
    const ids: string[] = [];
    for (const [i, n] of PEOPLE.entries()) ids.push(await register(db, me, id, person(n, i)));
    const came = ids.slice(0, 4);
    for (const day of [addDays(today, -4), addDays(today, -3)]) await saveAttendance(db, me, id, day, came);
    const { questions, trainerQuestions } = await (await import("../db/training-common")).getTrnSettings(db);
    for (const [i, r] of came.entries()) await saveFeedback(db, me, r, questions.map((_, q) => 5 - ((i + q) % 3)), i ? "" : "Demo comment: more practice please");
    await saveFacultyFeedback(db, me, id, trainer, trainerQuestions.map(() => 4), "Demo comment: an interested group");
    await saveFacultyEvaluation(db, me, id, trainer, 5, "Demo remark: clear and patient");
    await giveCertificates(db, me, id);
    await saveMoneyLine(db, me, id, null, { side: "EXPENSE", label: "Trainer's fee", planned: "5000", actual: "5000", note: "" });
    await saveMoneyLine(db, me, id, null, { side: "EXPENSE", label: "Tea and lunch", planned: "3000", actual: "2650", note: "" });
  });
  await programme("Demo quality tools for a company", { startsOn: addDays(today, 10), endsOn: addDays(today, 12), payMethod: "LUMP", fee: "40000" }, "OPEN", async (id) => {
    for (const [i, n] of PEOPLE.slice(0, 3).entries()) await register(db, me, id, person(n, i + 5));
  });
  await programme("Demo visit to a factory", { kind: "VISIT", startsOn: addDays(today, -1), endsOn: addDays(today, -1), venue: "Demo factory", facultyIds: [] }, "OPEN", async (id) => {
    const r = await register(db, me, id, person(PEOPLE[0], 8));
    await saveAttendance(db, me, id, addDays(today, -1), [r]);
  });
  await programme("Demo soldering, planned", { startsOn: addDays(today, 30), endsOn: addDays(today, 31), fee: "1500" }, "DRAFT");
  log(kit.summary("Skill Development demo", from));
}
