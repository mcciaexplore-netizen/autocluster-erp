/** What the screens of Incubation's enquiry, jury, people and sessions read (Module 10), and the extra parts of an incubatee. The signed-in person is checked first. */
import "server-only";
import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import { forbidden, notFound } from "next/navigation";
import { connection } from "next/server";
import { db } from "@/db";
import { getIncSettings, incBillSettings } from "@/db/incubation-common";
import { files, quoteFacilities } from "@/db/schema";
import { admTenants } from "@/db/schema-admin";
import { incHistory, incProfiles } from "@/db/schema-incubation";
import { incAlumni, incApplicants, incDiscounts, incFeedback, incFees, incMentorLinks, incNeedNotes, incNeeds, incPeople, incRoundApplicants, incRoundJury, incRounds, incSessionAsks, incUsages } from "@/db/schema-incubation-more";
import { invoiceMoneyOf } from "@/db/training-money";
import { trainingReport } from "@/db/training-report";
import { can } from "@/lib/auth/can";
import type { CurrentUser } from "@/lib/auth/current-user";
import { need } from "@/lib/auth/guard";
import { canIncubation } from "@/lib/incubation/access";
import type { ApplicantStatus, AskStatus, RoundResult, RoundStatus } from "@/lib/incubation/rules";
import { switchedOffModules } from "@/lib/module-switches";
import { todayInIndia } from "@/lib/tickets";
import { canTraining } from "@/lib/training/access";
import { averages } from "@/lib/training/rules";

const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
async function who() {
  await connection();
  const me = await need("incubation.view");
  if (!canIncubation(me, "incubation.view")) forbidden();
  return { me, manage: canIncubation(me, "incubation.manage") };
}
const historyOf = async (id: string) => (await db.select().from(incHistory).where(eq(incHistory.entityId, id)).orderBy(desc(incHistory.id)).limit(200)).map((h) => ({ id: h.id, detail: h.detail, by: h.byName, at: h.at.toISOString() }));
const peopleOf = async (kind: "MENTOR" | "JURY") => (await db.select().from(incPeople).where(eq(incPeople.kind, kind)).orderBy(asc(incPeople.name))).map((p) => ({ id: p.id, name: p.name, organisation: p.organisation, expertise: p.expertise, phone: p.phone, email: p.email, isActive: p.isActive }));
export type IncPerson = Awaited<ReturnType<typeof peopleOf>>[number];

export async function getApplicants() {
  const { manage } = await who();
  const [rows, rounds, set] = await Promise.all([
    db.select().from(incApplicants).orderBy(desc(incApplicants.askedOn), asc(incApplicants.name)),
    db.select({ a: incRoundApplicants.applicantId, day: incRounds.onDay }).from(incRoundApplicants).innerJoin(incRounds, eq(incRounds.id, incRoundApplicants.roundId)).where(and(eq(incRounds.status, "PLANNED"), isNull(incRoundApplicants.result))),
    getIncSettings(db),
  ]);
  return { manage, today: todayInIndia(), stages: set.stages, rows: rows.map((a) => ({ id: a.id, name: a.name, sector: a.sector, founders: a.founders, askedOn: a.askedOn, status: a.status as ApplicantStatus, round: rounds.find((r) => r.a === a.id)?.day ?? null })) };
}
export type ApplicantsView = Awaited<ReturnType<typeof getApplicants>>;

export async function getApplicant(id: string) {
  const { manage } = await who();
  if (!isUuid(id)) notFound();
  const [a] = await db.select().from(incApplicants).where(eq(incApplicants.id, id));
  if (!a) notFound();
  const [rounds, set, history] = await Promise.all([
    db.select({ x: incRoundApplicants, r: incRounds }).from(incRoundApplicants).innerJoin(incRounds, eq(incRounds.id, incRoundApplicants.roundId)).where(eq(incRoundApplicants.applicantId, id)).orderBy(desc(incRounds.onDay)),
    getIncSettings(db), historyOf(id),
  ]);
  return {
    manage, today: todayInIndia(), stages: set.stages, history, status: a.status as ApplicantStatus, closeReason: a.closeReason, tenantId: a.tenantId, fee: set.feePaise ? String(set.feePaise / 100) : "",
    a: { name: a.name, contactName: a.contactName, phone: a.phone, email: a.email, founders: a.founders, sector: a.sector, stage: a.stage, about: a.about, askedOn: a.askedOn },
    id, rounds: rounds.map(({ x, r }) => ({ id: r.id, onDay: r.onDay, venue: r.venue, status: r.status as RoundStatus, result: x.result as RoundResult | null, marks: x.marks, remarks: x.remarks })),
  };
}
export type ApplicantView = Awaited<ReturnType<typeof getApplicant>>;

export async function getRounds() {
  const { manage } = await who();
  const [rounds, jury, seen, people, free, set] = await Promise.all([
    db.select().from(incRounds).orderBy(desc(incRounds.onDay), desc(incRounds.createdAt)),
    db.select({ round: incRoundJury.roundId, id: incPeople.id, name: incPeople.name, present: incRoundJury.present }).from(incRoundJury).innerJoin(incPeople, eq(incPeople.id, incRoundJury.personId)).orderBy(asc(incPeople.name)),
    db.select({ x: incRoundApplicants, name: incApplicants.name, status: incApplicants.status }).from(incRoundApplicants).innerJoin(incApplicants, eq(incApplicants.id, incRoundApplicants.applicantId)).orderBy(asc(incApplicants.name)),
    peopleOf("JURY"),
    db.select({ id: incApplicants.id, name: incApplicants.name }).from(incApplicants).where(eq(incApplicants.status, "ENQUIRY")).orderBy(asc(incApplicants.name)),
    getIncSettings(db),
  ]);
  const taken = new Set(rounds.filter((r) => r.status === "PLANNED").flatMap((r) => seen.filter((s) => s.x.roundId === r.id && !s.x.result).map((s) => s.x.applicantId)));
  return {
    manage, today: todayInIndia(), people, criteria: set.juryCriteria, waiting: free.filter((f) => !taken.has(f.id)),
    rounds: rounds.map((r) => ({
      id: r.id, onDay: r.onDay, atTime: r.atTime, venue: r.venue, notes: r.notes, status: r.status as RoundStatus, cancelReason: r.cancelReason,
      jury: jury.filter((j) => j.round === r.id).map((j) => ({ id: j.id, name: j.name, present: j.present })),
      startups: seen.filter((s) => s.x.roundId === r.id).map((s) => ({ id: s.x.applicantId, name: s.name, status: s.status as ApplicantStatus, result: s.x.result as RoundResult | null, marks: s.x.marks, remarks: s.x.remarks })),
    })),
  };
}
export type RoundsView = Awaited<ReturnType<typeof getRounds>>;

export async function getIncPeople() {
  const { manage } = await who();
  const [mentors, jury, links, history] = await Promise.all([
    peopleOf("MENTOR"), peopleOf("JURY"),
    db.select({ p: incMentorLinks.personId, tenantId: incMentorLinks.tenantId, name: admTenants.name }).from(incMentorLinks).innerJoin(admTenants, eq(admTenants.id, incMentorLinks.tenantId)).where(isNull(incMentorLinks.toDay)).orderBy(asc(admTenants.name)),
    historyOf("people"),
  ]);
  return { manage, history, jury, mentors: mentors.map((m) => ({ ...m, startups: links.filter((l) => l.p === m.id).map((l) => ({ id: l.tenantId, name: l.name })) })) };
}
export type IncPeopleView = Awaited<ReturnType<typeof getIncPeople>>;

export async function getSessions() {
  const { me, manage } = await who();
  const today = todayInIndia();
  const [asks, report, off] = await Promise.all([db.select().from(incSessionAsks).orderBy(desc(incSessionAsks.createdAt)), trainingReport(db, { from: "2000-01-01", to: "2999-12-31", kind: "AWARENESS" }, today), switchedOffModules()]);
  const trainingOn = !off.includes("training");
  return {
    manage, today, trainingOn, seeTraining: trainingOn && canTraining(me, "training.view"),
    asks: asks.map((a) => ({ id: a.id, topic: a.topic, details: a.details, wantedOn: a.wantedOn, status: a.status as AskStatus, answer: a.answer })).filter((a) => a.status !== "MADE"),
    // Money stays with Skill Development.
    sessions: report.rows.map((r) => ({ id: r.id, title: r.title, startsOn: r.startsOn, endsOn: r.endsOn, venue: r.venue, status: r.status, registered: r.registered, attended: r.attended, feedback: r.feedback })).reverse(),
  };
}
export type SessionsView = Awaited<ReturnType<typeof getSessions>>;

/** For Skill Development's own page: the sessions Incubation is waiting for. */
export async function sessionsAsked() {
  if ((await switchedOffModules()).includes("incubation")) return [];
  return (await db.select().from(incSessionAsks).where(eq(incSessionAsks.status, "ASKED")).orderBy(asc(incSessionAsks.createdAt))).map((a) => ({ id: a.id, topic: a.topic, details: a.details, wantedOn: a.wantedOn }));
}
export type SessionAsked = Awaited<ReturnType<typeof sessionsAsked>>[number];

export type FeeStatus = "DUE" | "BILLED" | "RECEIVED" | "REFUNDED";
/** The rest of an incubatee's page. Called after the page itself checked who is looking. */
export async function incubateeMore(me: CurrentUser, tenantId: string) {
  const [[applicant], [fee], links, needs, usages, [alumni], feedback, mentors, facilities, set, bill] = await Promise.all([
    db.select({ id: incApplicants.id }).from(incApplicants).where(eq(incApplicants.tenantId, tenantId)),
    db.select().from(incFees).where(eq(incFees.tenantId, tenantId)),
    db.select({ l: incMentorLinks, name: incPeople.name, expertise: incPeople.expertise }).from(incMentorLinks).innerJoin(incPeople, eq(incPeople.id, incMentorLinks.personId)).where(eq(incMentorLinks.tenantId, tenantId)).orderBy(desc(incMentorLinks.fromDay)),
    db.select().from(incNeeds).where(eq(incNeeds.tenantId, tenantId)).orderBy(desc(incNeeds.askedOn), desc(incNeeds.createdAt)),
    db.select().from(incUsages).where(and(eq(incUsages.tenantId, tenantId), isNull(incUsages.removedAt))).orderBy(desc(incUsages.usedOn), desc(incUsages.id)),
    db.select().from(incAlumni).where(eq(incAlumni.tenantId, tenantId)),
    db.select().from(incFeedback).where(eq(incFeedback.tenantId, tenantId)).orderBy(desc(incFeedback.onDay), desc(incFeedback.id)),
    peopleOf("MENTOR"),
    db.select({ id: quoteFacilities.id, name: quoteFacilities.name, dept: quoteFacilities.deptCode, pct: incDiscounts.pct }).from(quoteFacilities).leftJoin(incDiscounts, eq(incDiscounts.facilityId, quoteFacilities.id)).where(eq(quoteFacilities.isActive, true)).orderBy(asc(quoteFacilities.deptCode), asc(quoteFacilities.sortOrder), asc(quoteFacilities.name)),
    getIncSettings(db), incBillSettings(db),
  ]);
  const notes = needs.length ? await db.select({ n: incNeedNotes, file: files.fileName }).from(incNeedNotes).leftJoin(files, eq(files.id, incNeedNotes.fileId)).where(inArray(incNeedNotes.needId, needs.map((n) => n.id))).orderBy(asc(incNeedNotes.id)) : [];
  const inv = fee?.invoiceDocId ? (await invoiceMoneyOf(db, [fee.invoiceDocId])).get(fee.invoiceDocId) : undefined;
  const status: FeeStatus = fee?.refundedOn ? "REFUNDED" : fee?.receivedOn || (inv?.status === "RAISED" && inv.owedPaise <= 0) ? "RECEIVED" : inv ? "BILLED" : "DUE";
  return {
    applicantId: applicant?.id ?? null, feedbackQuestions: set.feedbackQuestions, stayMonths: set.stayMonths, mayBillFee: bill.billedHere, usualFee: set.feePaise ? String(set.feePaise / 100) : "",
    fee: fee ? { amountPaise: fee.amountPaise, status, receivedOn: fee.receivedOn, receivedMode: fee.receivedMode, receivedRef: fee.receivedRef, refundedOn: fee.refundedOn, refundReason: fee.refundReason, invoice: inv ? { label: inv.number ?? "Draft invoice", href: can(me, "invoicing.view") ? `/invoicing/invoices/${inv.id}` : null } : null } : null,
    mentorLinks: links.map(({ l, name, expertise }) => ({ id: l.id, name, expertise, fromDay: l.fromDay, toDay: l.toDay, note: l.note })),
    mentors: mentors.filter((m) => m.isActive && !links.some((l) => l.l.personId === m.id && !l.l.toDay)).map((m) => ({ id: m.id, name: m.name })),
    needs: needs.map((n) => ({ id: n.id, title: n.title, details: n.details, askedOn: n.askedOn, closedOn: n.closedOn, notes: notes.filter((x) => x.n.needId === n.id).map(({ n: x, file }) => ({ id: x.id, note: x.note, by: x.byName, at: x.at.toISOString(), file: x.fileId ? { id: x.fileId, name: file ?? "File" } : null })) })),
    usages: usages.map((u) => ({ id: u.id, usedOn: u.usedOn, service: u.service, qty: Number(u.qty), ratePaise: u.ratePaise, discountPct: Number(u.discountPct), amountPaise: u.amountPaise, note: u.note })),
    facilities: facilities.map((f) => ({ id: f.id, name: `${f.name} (${f.dept})`, pct: f.pct == null ? 0 : Number(f.pct) })),
    alumni: alumni ? { isRunning: alumni.isRunning, revenue: alumni.revenue, employees: alumni.employees, story: alumni.story, asOf: alumni.asOf } : null,
    feedback: feedback.map((f) => ({ id: f.id, onDay: f.onDay, answers: f.answers, comment: f.comment })), feedbackAverages: averages(feedback),
  };
}
export type IncubateeMore = Awaited<ReturnType<typeof incubateeMore>>;

/** The figures at the top of the Incubation home page that are not in the incubatee list itself. */
export async function homeFigures() {
  const today = todayInIndia();
  const [applicants, rounds, needs, set, seats, fees] = await Promise.all([
    db.select({ status: incApplicants.status }).from(incApplicants).where(inArray(incApplicants.status, ["ENQUIRY", "SELECTED"])),
    db.select({ day: incRounds.onDay, time: incRounds.atTime }).from(incRounds).where(eq(incRounds.status, "PLANNED")).orderBy(asc(incRounds.onDay), asc(incRounds.atTime)),
    db.select({ t: incNeeds.tenantId }).from(incNeeds).where(isNull(incNeeds.closedOn)),
    getIncSettings(db),
    db.select({ n: incProfiles.seats }).from(incProfiles).where(eq(incProfiles.status, "ACTIVE")),
    db.select().from(incFees).where(and(isNull(incFees.receivedOn), isNull(incFees.refundedOn))),
  ]);
  const money = await invoiceMoneyOf(db, fees.map((f) => f.invoiceDocId));
  const unpaid = fees.filter((f) => { const m = f.invoiceDocId ? money.get(f.invoiceDocId) : undefined; return !(m?.status === "RAISED" && m.owedPaise <= 0); });
  return {
    enquiries: applicants.filter((a) => a.status === "ENQUIRY").length, selected: applicants.filter((a) => a.status === "SELECTED").length,
    nextRound: rounds.find((r) => r.day >= today) ?? null, roundsToRecord: rounds.filter((r) => r.day < today).length,
    openNeeds: needs.length, needsBy: needs.map((n) => n.t), seatsUsed: seats.reduce((n, s) => n + s.n, 0), seatsTotal: set.seatsTotal, feesDue: unpaid.length,
  };
}
export async function discountRows() {
  return (await db.select({ id: quoteFacilities.id, name: quoteFacilities.name, dept: quoteFacilities.deptCode, pct: incDiscounts.pct }).from(quoteFacilities).leftJoin(incDiscounts, eq(incDiscounts.facilityId, quoteFacilities.id)).where(eq(quoteFacilities.isActive, true)).orderBy(asc(quoteFacilities.deptCode), asc(quoteFacilities.sortOrder), asc(quoteFacilities.name))).map((f) => ({ ...f, pct: f.pct == null ? "" : String(Number(f.pct)) }));
}
