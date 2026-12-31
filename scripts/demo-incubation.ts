/**
 * Demo data for Incubation (Module 10): a mentor, two jury members, a held and a planned jury round, one start-up that joined through the jury (fee,
 * mentor, requirement, a service used, feedback), one that graduated, and three enquiries. Every person and amount is made up.
 * Run from loadModuleDemos (scripts/demo-modules.ts).
 *
 * Safe to run again (see scripts/demo-kit.ts): each thing is found by its name and left as it is; nothing is deleted.
 */
import { and, eq, sql } from "drizzle-orm";
import type { DB } from "../db/client";
import { decideApplicant, joinApplicant, saveApplicant, saveRound } from "../db/incubation-apply";
import { getIncSettings, type IncUser } from "../db/incubation-common";
import { addIncFeedback, addNeed, addUsage, commentNeed, linkMentor, saveAlumni, savePerson } from "../db/incubation-support";
import { closeIncubatee, saveIncubatee, type IncubateeInput } from "../db/incubation-writer";
import * as s from "../db/schema";
import { admTenants } from "../db/schema-admin";
import { incApplicants, incPeople } from "../db/schema-incubation-more";
import { addDays, todayInIndia } from "../lib/tickets";
import { DemoRun, runFor } from "./demo-kit";

export async function loadIncubationDemo(db: DB, log: (m: string) => void, run?: DemoRun) {
  const kit = runFor(db, log, run);
  const there = await db.execute<{ t: string | null }>(sql`select to_regclass('public.inc_feedback')::text as t`);
  if (!there.rows[0]?.t) return void kit.skip("incubation:all", "Incubation demo", "its tables are not in this database yet (db/manual/2026-12-incubation-module.sql)");
  const [u] = await db.select({ id: s.appUsers.id }).from(s.appUsers).where(eq(s.appUsers.fullName, "Demo Admin"));
  if (!u) return void kit.skip("incubation:all", "Incubation demo", "the demo person Demo Admin is not there");
  const me: IncUser = { id: u.id, grants: { "incubation.manage": true, "incubation.settings": true } };
  const today = todayInIndia();
  const personId = async (kind: "MENTOR" | "JURY", name: string) => (await db.select({ id: incPeople.id }).from(incPeople).where(and(eq(incPeople.kind, kind), eq(incPeople.name, name))))[0]?.id;
  const applicantId = async (name: string) => (await db.select({ id: incApplicants.id }).from(incApplicants).where(eq(incApplicants.name, name)))[0]?.id;
  const tenant = async (name: string) => (await db.select({ id: admTenants.id }).from(admTenants).where(eq(admTenants.name, name))).length > 0;

  for (const [kind, name, expertise] of [["MENTOR", "Demo Mentor One", "Business plans"], ["JURY", "Demo Jury One", "Manufacturing"], ["JURY", "Demo Jury Two", "Finance"]] as const)
    await kit.piece(`incubation:person:${name}`, `${name}`, async () => !!(await personId(kind, name)), () => savePerson(db, me, null, { kind, name, organisation: "Demo Institute", expertise, phone: "", email: "", isActive: true }));

  const enquiry = (name: string, i: number, sector: string) =>
    kit.piece(`incubation:enquiry:${name}`, `Start-up ${name}`, async () => !!(await applicantId(name)), async () => void (await saveApplicant(db, me, null, { name, contactName: `Demo Founder ${i}`, phone: `90001 0091${i}`, email: "", founders: `Demo Founder ${i}`, sector, stage: "", about: "A made-up start-up for the demo.", askedOn: addDays(today, -40 + i) })));
  await enquiry("Demo Bright Batteries", 1, "Energy");
  await enquiry("Demo Quick Moulds", 2, "Tooling");
  await enquiry("Demo Soft Sensors", 3, "Electronics");
  await enquiry("Demo Green Castings", 4, "Foundry");

  const input = (name: string, more: Partial<IncubateeInput>): IncubateeInput => ({ name, contactName: "", phone: "", email: "", pan: "", gstin: "", address: "1 Demo Road, Demo City", founders: "", sector: "", stage: "", startupNo: "", about: "", seats: "", joinedOn: today, ...more });

  await kit.piece("incubation:joined", "Demo Bright Batteries joined after a jury round", () => tenant("Demo Bright Batteries"), async () => {
    const [win, lose] = [(await applicantId("Demo Bright Batteries"))!, (await applicantId("Demo Quick Moulds"))!];
    const jury = [(await personId("JURY", "Demo Jury One"))!, (await personId("JURY", "Demo Jury Two"))!];
    const round = await saveRound(db, me, null, { onDay: addDays(today, -25), atTime: "11:00", venue: "Demo meeting room", notes: "", juryIds: jury, applicantIds: [win, lose] });
    const { juryCriteria, feedbackQuestions } = await getIncSettings(db);
    await decideApplicant(db, me, round, win, { result: "SELECTED", marks: juryCriteria.map(() => 4), remarks: "Demo remark: a clear plan and a working sample." });
    await decideApplicant(db, me, round, lose, { result: "REJECTED", marks: juryCriteria.map(() => 2), remarks: "Demo remark: come back with a first customer." });
    const id = await joinApplicant(db, me, win, input("Demo Bright Batteries", { founders: "Demo Founder 1", sector: "Energy", seats: "4", joinedOn: addDays(today, -20) }), "5000");
    await linkMentor(db, me, id, (await personId("MENTOR", "Demo Mentor One"))!, addDays(today, -18), "");
    const need = await addNeed(db, me, id, { title: "Demo: help with a first customer", details: "", askedOn: addDays(today, -10) });
    await commentNeed(db, me, need, "Demo comment: two companies were asked.", null);
    await addUsage(db, me, id, { usedOn: addDays(today, -5), facilityId: "", service: "Demo meeting room, half a day", qty: "1", rate: "1500", note: "" });
    await addIncFeedback(db, me, id, { onDay: addDays(today, -2), scores: feedbackQuestions.map((_, i) => 5 - (i % 2)), comment: "Demo comment: the mentor helps a lot." });
  }, ["incubation:person:Demo Mentor One", "incubation:person:Demo Jury One", "incubation:person:Demo Jury Two", "incubation:enquiry:Demo Bright Batteries", "incubation:enquiry:Demo Quick Moulds"]);

  await kit.piece("incubation:graduated", "Demo Clear Coatings, graduated", () => tenant("Demo Clear Coatings"), async () => {
    const id = await saveIncubatee(db, me, null, input("Demo Clear Coatings", { founders: "Demo Founder 9", sector: "Coatings", joinedOn: addDays(today, -500) }));
    await closeIncubatee(db, me, id, "GRADUATED", addDays(today, -60), "Demo: moved to their own shed");
    await saveAlumni(db, me, id, { isRunning: true, revenue: "Demo figure: Rs 40 lakh a year", employees: "12", story: "Demo story: began with two people and one oven.", asOf: addDays(today, -5) });
  });

  await kit.piece("incubation:planned", "A planned jury round", async () => { const a = await applicantId("Demo Soft Sensors"); return !!a && (await db.execute(sql`select 1 from inc_round_applicants where applicant_id = ${a}`)).rows.length > 0; }, async () => {
    await saveRound(db, me, null, { onDay: addDays(today, 9), atTime: "15:00", venue: "Demo meeting room", notes: "", juryIds: [(await personId("JURY", "Demo Jury One"))!], applicantIds: [(await applicantId("Demo Soft Sensors"))!] });
  }, ["incubation:person:Demo Jury One", "incubation:enquiry:Demo Soft Sensors"]);
}
