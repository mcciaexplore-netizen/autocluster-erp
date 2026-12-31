/**
 * What Incubation keeps for its start-ups (Module 10): mentors and jury members, requirements followed until they are closed, the sessions asked of Skill
 * Development, the institute's services they used with their discount, alumni, and what they say of Incubation. Nothing is deleted. Free of Next.js imports.
 */
import { and, eq, isNull, ne, sql } from "drizzle-orm";
import { isIsoDay } from "../lib/admin/rules";
import { formatDate } from "../lib/format";
import { parseRupees } from "../lib/money-input";
import { withReason } from "../lib/reason";
import { todayInIndia } from "../lib/tickets";
import { needReason } from "./admin-common";
import type { DB, Tx } from "./client";
import { getIncSettings, headsOf, INC, incLog, mustIncubation, type IncUser } from "./incubation-common";
import { sendNotices } from "./notice-writer";
import { UserFacingError } from "./quote-writer";
import { appUsers, files, quoteFacilities } from "./schema";
import { incProfiles } from "./schema-incubation";
import { incAlumni, incDiscounts, incFeedback, incMentorLinks, incNeedNotes, incNeeds, incPeople, incSessionAsks, incUsages } from "./schema-incubation-more";
import { mustTraining, SKILL, trnLog, words } from "./training-common";
import { createProgramme, type ProgrammeInput } from "./training-writer";

const day = (v: string, what: string, past = true): string => {
  if (!isIsoDay(v)) throw new UserFacingError(`Please choose ${what}.`);
  if (past && v > todayInIndia()) throw new UserFacingError("The day cannot be in the future.");
  return v;
};
async function profile(tx: Tx, tenantId: string, status?: "ACTIVE" | "GRADUATED") {
  const [p] = await tx.select().from(incProfiles).where(eq(incProfiles.tenantId, tenantId)).for("update");
  if (!p) throw new UserFacingError("This incubatee could not be found.");
  if (status === "ACTIVE" && p.status !== "ACTIVE") throw new UserFacingError("This incubatee is not with us any more.");
  if (status === "GRADUATED" && p.status !== "GRADUATED") throw new UserFacingError("Alumni details are for a start-up that graduated.");
  return p;
}

// ---- Mentors and jury members ---------------------------------------------------------------------------------------------------------

export interface PersonInput { kind: "MENTOR" | "JURY"; name: string; organisation: string; expertise: string; phone: string; email: string; isActive: boolean }

export async function savePerson(db: DB, me: IncUser, id: number | null, v: PersonInput): Promise<void> {
  mustIncubation(me, "incubation.manage");
  const what = v.kind === "JURY" ? "jury member" : "mentor";
  const set = { kind: v.kind, name: words(v.name, 120, "the name"), organisation: words(v.organisation, 160, "the organisation", false), expertise: words(v.expertise, 300, "the expertise", false), phone: words(v.phone, 40, "the phone number", false), email: words(v.email, 160, "the email", false), isActive: v.isActive };
  await db.transaction(async (tx) => {
    const [same] = await tx.select({ id: incPeople.id }).from(incPeople).where(and(eq(incPeople.kind, v.kind), sql`lower(${incPeople.name}) = lower(${set.name})`, id ? ne(incPeople.id, id) : undefined));
    if (same) throw new UserFacingError(`${set.name} is already in the list.`);
    if (id) {
      const [r] = await tx.update(incPeople).set(set).where(and(eq(incPeople.id, id), eq(incPeople.kind, v.kind))).returning({ id: incPeople.id });
      if (!r) throw new UserFacingError(`This ${what} could not be found.`);
    } else await tx.insert(incPeople).values(set);
    await incLog(tx, "people", what, `${set.name} ${id ? "changed" : "added"} as a ${what}${set.isActive ? "" : ", not taking part now"}.`, me.id);
  });
}

export async function linkMentor(db: DB, me: IncUser, tenantId: string, personId: number, fromDay: string, note: string): Promise<void> {
  mustIncubation(me, "incubation.manage");
  const v = { fromDay: day(fromDay, "the first day", false), note: words(note, 500, "the note", false) };
  await db.transaction(async (tx) => {
    await profile(tx, tenantId, "ACTIVE");
    const [m] = await tx.select().from(incPeople).where(and(eq(incPeople.id, personId), eq(incPeople.kind, "MENTOR"), eq(incPeople.isActive, true)));
    if (!m) throw new UserFacingError("Please choose the mentor from the list.");
    const [now] = await tx.select({ id: incMentorLinks.id }).from(incMentorLinks).where(and(eq(incMentorLinks.tenantId, tenantId), eq(incMentorLinks.personId, personId), isNull(incMentorLinks.toDay)));
    if (now) throw new UserFacingError(`${m.name} is already their mentor.`);
    await tx.insert(incMentorLinks).values({ ...v, tenantId, personId });
    await incLog(tx, tenantId, "mentor", `${m.name} is their mentor from ${formatDate(v.fromDay)}.`, me.id);
  });
}

export async function endMentor(db: DB, me: IncUser, linkId: number, toDay: string): Promise<void> {
  mustIncubation(me, "incubation.manage");
  const end = day(toDay, "the last day");
  await db.transaction(async (tx) => {
    const [l] = await tx.select({ l: incMentorLinks, name: incPeople.name }).from(incMentorLinks).innerJoin(incPeople, eq(incPeople.id, incMentorLinks.personId)).where(eq(incMentorLinks.id, linkId));
    if (!l || l.l.toDay) throw new UserFacingError("This mentor is not with them any more.");
    if (end < l.l.fromDay) throw new UserFacingError("The last day is before the first day.");
    await tx.update(incMentorLinks).set({ toDay: end }).where(eq(incMentorLinks.id, linkId));
    await incLog(tx, l.l.tenantId, "mentor", `${l.name} was their mentor until ${formatDate(end)}.`, me.id);
  });
}

// ---- Requirements ---------------------------------------------------------------------------------------------------------------------

export async function addNeed(db: DB, me: IncUser, tenantId: string, v: { title: string; details: string; askedOn: string }): Promise<string> {
  mustIncubation(me, "incubation.manage");
  const set = { title: words(v.title, 200, "what they need"), details: words(v.details, 2000, "the details", false), askedOn: day(v.askedOn, "the day they asked") };
  return db.transaction(async (tx) => {
    await profile(tx, tenantId, "ACTIVE");
    const [n] = await tx.insert(incNeeds).values({ ...set, tenantId, createdBy: me.id }).returning({ id: incNeeds.id });
    await incLog(tx, tenantId, "requirement", `Requirement opened: ${set.title}.`, me.id);
    return n.id;
  });
}
async function lockNeed(tx: Tx, id: string) {
  const [n] = await tx.select().from(incNeeds).where(eq(incNeeds.id, id)).for("update");
  if (!n) throw new UserFacingError("This requirement could not be found.");
  return n;
}
async function addNote(tx: Tx, me: IncUser, needId: string, note: string, fileId: string | null) {
  const [u] = await tx.select({ n: appUsers.fullName }).from(appUsers).where(eq(appUsers.id, me.id));
  await tx.insert(incNeedNotes).values({ needId, note, fileId, byUserId: me.id, byName: u?.n ?? "" });
}

/** A comment, a file (for example the mail about it), or both. */
export async function commentNeed(db: DB, me: IncUser, id: string, note: string, fileId: string | null): Promise<void> {
  mustIncubation(me, "incubation.manage");
  const text = words(note, 2000, "the comment", !fileId);
  await db.transaction(async (tx) => {
    const n = await lockNeed(tx, id);
    if (n.closedOn) throw new UserFacingError("This requirement is closed. Open it again first.");
    if (fileId && !(await tx.select({ id: files.id }).from(files).where(and(eq(files.id, fileId), eq(files.kind, "CRM")))).length) throw new UserFacingError("The file could not be found. Please upload it again.");
    await addNote(tx, me, id, text, fileId);
  });
}
export async function closeNeed(db: DB, me: IncUser, id: string, open: boolean, note: string): Promise<void> {
  mustIncubation(me, "incubation.manage");
  const why = needReason(note);
  await db.transaction(async (tx) => {
    const n = await lockNeed(tx, id);
    if (!!n.closedOn !== open) throw new UserFacingError(open ? "This requirement is open." : "This requirement is already closed.");
    await tx.update(incNeeds).set(open ? { closedOn: null, closeNote: "" } : { closedOn: todayInIndia(), closeNote: why }).where(eq(incNeeds.id, id));
    await addNote(tx, me, id, `${open ? "Opened again" : "Closed"}: ${why}`, null);
    await incLog(tx, n.tenantId, "requirement", withReason(`Requirement ${open ? "opened again" : "closed"}: ${n.title}.`, why), me.id);
  });
}

// ---- Awareness sessions, made through Skill Development -------------------------------------------------------------------------------

export async function askSession(db: DB, me: IncUser, v: { topic: string; details: string; wantedOn: string }): Promise<void> {
  mustIncubation(me, "incubation.manage");
  const set = { topic: words(v.topic, 200, "the topic"), details: words(v.details, 2000, "the details", false), wantedOn: v.wantedOn ? day(v.wantedOn, "the day", false) : null };
  if (set.wantedOn && set.wantedOn < todayInIndia()) throw new UserFacingError("The day has passed. Please choose another.");
  await db.transaction(async (tx) => {
    const heads = await headsOf(tx, SKILL);
    if (!heads.length) throw new UserFacingError("Nobody is named for Skill Development yet (Settings > Organisation).");
    const [a] = await tx.insert(incSessionAsks).values({ ...set, createdBy: me.id }).returning({ id: incSessionAsks.id });
    await incLog(tx, "sessions", "asked", `Asked Skill Development for a session: ${set.topic}.`, me.id);
    await sendNotices(tx, "training", heads.map((userId) => ({ userId, title: `Incubation asks for an awareness session: ${set.topic}`, body: `${set.wantedOn ? `Wanted on ${formatDate(set.wantedOn)}. ` : ""}${set.details}`, link: "/training", key: `session-ask:${a.id}` })));
  });
}
async function answerAsk(tx: Tx, me: IncUser, id: string, set: { status: "MADE" | "DECLINED" | "WITHDRAWN"; answer?: string; programmeId?: string }, text: string) {
  const [a] = await tx.update(incSessionAsks).set({ ...set, answeredAt: new Date() }).where(and(eq(incSessionAsks.id, id), eq(incSessionAsks.status, "ASKED"))).returning();
  if (!a) throw new UserFacingError("This session was already answered.");
  await incLog(tx, "sessions", "answered", `${a.topic}: ${text}`, me.id);
  const people = new Set([...(a.createdBy ? [a.createdBy] : []), ...(await headsOf(tx, INC))]);
  people.delete(me.id);
  if (set.status !== "WITHDRAWN") await sendNotices(tx, "incubation", [...people].map((userId) => ({ userId, title: `Awareness session: ${a.topic}`, body: text, link: "/incubation/sessions", key: `session-answer:${id}` })));
}
export async function withdrawSession(db: DB, me: IncUser, id: string, reason: string): Promise<void> {
  mustIncubation(me, "incubation.manage");
  const why = needReason(reason);
  await db.transaction((tx) => answerAsk(tx, me, id, { status: "WITHDRAWN", answer: why }, withReason("Not needed any more.", why)));
}
export async function declineSession(db: DB, me: IncUser, id: string, reason: string): Promise<void> {
  mustTraining(me, "training.manage");
  const why = needReason(reason);
  await db.transaction((tx) => answerAsk(tx, me, id, { status: "DECLINED", answer: why }, withReason("Skill Development cannot hold it.", why)));
}
/** Skill Development makes the programme that was asked for; it then goes through its own approval like any other. */
export async function programmeForSession(db: DB, me: IncUser, askId: string, input: ProgrammeInput): Promise<string> {
  mustTraining(me, "training.manage");
  if (input.kind !== "AWARENESS") throw new UserFacingError("Incubation asked for an awareness session, so the kind stays that.");
  return db.transaction(async (tx) => {
    const programmeId = await createProgramme(tx as unknown as DB, me, input);
    await answerAsk(tx, me, askId, { status: "MADE", programmeId }, `Skill Development is planning it from ${formatDate(input.startsOn)}.`);
    await trnLog(tx, { kind: "programme", id: programmeId }, "asked by Incubation", "Incubation asked for this session.", me.id);
    return programmeId;
  });
}

// ---- Services used and their discount -------------------------------------------------------------------------------------------------

export async function saveDiscount(db: DB, me: IncUser, facilityId: string, pct: string): Promise<void> {
  const text = pct.trim();
  if (text && !(/^\d{1,3}(\.\d{1,2})?$/.test(text) && Number(text) > 0 && Number(text) <= 100)) throw new UserFacingError("Please write the discount as a number above 0 and up to 100, or leave it empty.");
  await db.transaction(async (tx) => {
    const [f] = await tx.select({ name: quoteFacilities.name }).from(quoteFacilities).where(eq(quoteFacilities.id, facilityId)).for("update");
    if (!f) throw new UserFacingError("Please choose the facility from the list.");
    const [old] = await tx.select().from(incDiscounts).where(eq(incDiscounts.facilityId, facilityId));
    if ((old ? Number(old.pct) : 0) === Number(text || 0)) return;
    if (!text) await tx.delete(incDiscounts).where(eq(incDiscounts.facilityId, facilityId));
    else await tx.insert(incDiscounts).values({ facilityId, pct: text }).onConflictDoUpdate({ target: incDiscounts.facilityId, set: { pct: text } });
    await incLog(tx, "settings", "discount", `Discount for incubatees on ${f.name}: ${old ? `${Number(old.pct)}%` : "none"} to ${text ? `${Number(text)}%` : "none"}.`, me.id);
  });
}

export async function addUsage(db: DB, me: IncUser, tenantId: string, v: { usedOn: string; facilityId: string; service: string; qty: string; rate: string; note: string }): Promise<void> {
  mustIncubation(me, "incubation.manage");
  const qty = v.qty.trim();
  if (!/^\d{1,7}(\.\d{1,3})?$/.test(qty) || Number(qty) <= 0) throw new UserFacingError("Please write the quantity as a number above zero.");
  const ratePaise = parseRupees(v.rate);
  if (ratePaise == null || ratePaise < 0) throw new UserFacingError("Please write the usual rate as a number, 0 or more.");
  const usedOn = day(v.usedOn, "the day");
  const note = words(v.note, 500, "the note", false);
  await db.transaction(async (tx) => {
    await profile(tx, tenantId);
    const [f] = v.facilityId ? await tx.select({ id: quoteFacilities.id, name: quoteFacilities.name, pct: incDiscounts.pct }).from(quoteFacilities).leftJoin(incDiscounts, eq(incDiscounts.facilityId, quoteFacilities.id)).where(eq(quoteFacilities.id, v.facilityId)) : [];
    if (v.facilityId && !f) throw new UserFacingError("Please choose the facility from the list.");
    const service = f?.name ?? words(v.service, 200, "the service");
    const discountPct = f?.pct ?? "0";
    // Thousandths of a unit times paise times hundredths of a per cent, all whole numbers until the last step.
    const amountPaise = Number((BigInt(Math.round(Number(qty) * 1000)) * BigInt(ratePaise) * BigInt(10000 - Math.round(Number(discountPct) * 100)) + BigInt(5_000_000)) / BigInt(10_000_000));
    if (amountPaise > 100_000_000_000) throw new UserFacingError("This amount looks too large. Please check it.");
    await tx.insert(incUsages).values({ tenantId, usedOn, facilityId: f?.id ?? null, service, qty, ratePaise, discountPct, amountPaise, note, createdBy: me.id });
    await incLog(tx, tenantId, "service used", `${service} on ${formatDate(usedOn)}: ${Number(qty)} at Rs ${(ratePaise / 100).toFixed(2)}${Number(discountPct) ? ` less ${Number(discountPct)}%` : ""}, Rs ${(amountPaise / 100).toFixed(2)}.`, me.id);
  });
}
export async function removeUsage(db: DB, me: IncUser, id: number, reason: string): Promise<void> {
  mustIncubation(me, "incubation.manage");
  const why = needReason(reason);
  await db.transaction(async (tx) => {
    const [u] = await tx.update(incUsages).set({ removedAt: new Date() }).where(and(eq(incUsages.id, id), isNull(incUsages.removedAt))).returning();
    if (!u) throw new UserFacingError("This line was already removed.");
    await incLog(tx, u.tenantId, "service used", withReason(`Removed ${u.service} of ${formatDate(u.usedOn)}.`, why), me.id);
  });
}

// ---- Alumni and feedback --------------------------------------------------------------------------------------------------------------

export async function saveAlumni(db: DB, me: IncUser, tenantId: string, v: { isRunning: boolean; revenue: string; employees: string; story: string; asOf: string }): Promise<void> {
  mustIncubation(me, "incubation.manage");
  const e = v.employees.trim();
  if (e && !/^\d{1,6}$/.test(e)) throw new UserFacingError("Please write the number of employees as a whole number.");
  const set = { isRunning: v.isRunning, revenue: words(v.revenue, 120, "the revenue", false), employees: e ? Number(e) : null, story: words(v.story, 4000, "the success story", false), asOf: day(v.asOf, "the day these details are from"), updatedAt: new Date() };
  await db.transaction(async (tx) => {
    await profile(tx, tenantId, "GRADUATED");
    await tx.insert(incAlumni).values({ tenantId, ...set }).onConflictDoUpdate({ target: incAlumni.tenantId, set });
    await incLog(tx, tenantId, "alumni", `Alumni details as of ${formatDate(set.asOf)}: ${set.isRunning ? "running" : "not running"}${set.revenue ? `, revenue ${set.revenue}` : ""}${set.employees == null ? "" : `, ${set.employees} employees`}.`, me.id);
  });
}
export async function addIncFeedback(db: DB, me: IncUser, tenantId: string, v: { onDay: string; scores: number[]; comment: string }): Promise<void> {
  mustIncubation(me, "incubation.manage");
  const [onDay, comment] = [day(v.onDay, "the day"), words(v.comment, 2000, "the comment", false)];
  await db.transaction(async (tx) => {
    await profile(tx, tenantId);
    const q = (await getIncSettings(tx)).feedbackQuestions;
    if (v.scores.length !== q.length || v.scores.some((s) => !Number.isInteger(s) || s < 1 || s > 5)) throw new UserFacingError("Please give every question a mark from 1 to 5.");
    const answers = q.map((question, i) => ({ question, score: v.scores[i] }));
    await tx.insert(incFeedback).values({ tenantId, onDay, answers, comment, recordedBy: me.id });
    await incLog(tx, tenantId, "feedback", `Feedback of ${formatDate(onDay)}: ${answers.map((a) => `${a.question} ${a.score}`).join(", ")}.`, me.id);
  });
}
