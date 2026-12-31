/** What the Skill Development screens and papers read (Module 10). The signed-in person is checked first. */
import "server-only";
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { forbidden, notFound } from "next/navigation";
import { connection } from "next/server";
import { db } from "@/db";
import { flowLineFor } from "@/db/flow-writer";
import { crmCompanies, departments, files, settings, venueHalls } from "@/db/schema";
import { trnAttendance, trnCatalogue, trnCommittee, trnFaculty, trnFacultyEvaluations, trnFacultyFeedback, trnFeedback, trnHistory, trnProgrammeFaculty, trnProgrammeFiles, trnProgrammes, trnRegistrations } from "@/db/schema-training";
import { getTrnSettings, mayKeepFaculty, SKILL } from "@/db/training-common";
import { heldHall } from "@/db/training-hall";
import { lateState } from "@/db/training-late";
import { programmeMoney } from "@/db/training-money";
import { trainingReport } from "@/db/training-report";
import { loadDirectory } from "@/db/org-writer";
import { can } from "@/lib/auth/can";
import { need } from "@/lib/auth/guard";
import { sessionsAsked } from "@/lib/incubation-more-data";
import { switchedOffModules } from "@/lib/module-switches";
import { sheetOrg } from "@/lib/quotes-data";
import { blobEnv } from "@/lib/blob";
import { todayInIndia } from "@/lib/tickets";
import { canTraining } from "@/lib/training/access";
import { attendedEnough, averages, datesText, daysOf, fillCertificate, KIND_LABEL, type PayMethod, type ProgrammeKind, shownStatus, STATUS_LABEL } from "@/lib/training/rules";
import { periodOf } from "@/lib/training/period";
import { slotLabel } from "@/lib/venues/slots";

const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

async function who() {
  await connection();
  const me = await need("training.view");
  if (!canTraining(me, "training.view")) forbidden();
  return { me, manage: canTraining(me, "training.manage") };
}
const historyOf = async (kinds: string[], id?: string) =>
  (await db.select().from(trnHistory).where(and(inArray(trnHistory.entityKind, kinds), id ? eq(trnHistory.entityId, id) : undefined)).orderBy(desc(trnHistory.id)).limit(100)).map((h) => ({ id: h.id, detail: h.detail, by: h.byName, at: h.at.toISOString() }));
const facultyOptions = () => db.select({ id: trnFaculty.id, name: trnFaculty.name, organisation: trnFaculty.organisation, isActive: trnFaculty.isActive }).from(trnFaculty).orderBy(asc(trnFaculty.name));

export async function getProgrammeList() {
  const { manage } = await who();
  const today = todayInIndia();
  const [offered, rows, faculty] = await Promise.all([
    db.select().from(trnCatalogue).where(eq(trnCatalogue.isActive, true)).orderBy(asc(trnCatalogue.title)),
    db.select({ p: trnProgrammes, taken: sql<number>`(select count(*)::int from trn_registrations r where r.programme_id = ${trnProgrammes.id} and r.status = 'REGISTERED')` }).from(trnProgrammes).orderBy(desc(trnProgrammes.startsOn), desc(trnProgrammes.number)),
    facultyOptions(),
  ]);
  return {
    manage, today, faculty, asked: manage ? await sessionsAsked() : [],
    offered: offered.map((c) => ({ id: c.id, title: c.title, kind: c.kind as ProgrammeKind, fee: c.fee, payMethod: c.payMethod as PayMethod, description: c.description })),
    rows: rows.map(({ p, taken }) => ({ id: p.id, number: p.number, kind: p.kind as ProgrammeKind, title: p.title, startsOn: p.startsOn, endsOn: p.endsOn, venue: p.venue, seats: p.seats, taken, payMethod: p.payMethod, fee: Number(p.fee), receiptOnly: p.receiptOnly, gstApplies: p.gstApplies, status: shownStatus(p, today) })),
  };
}
export type ProgrammeListView = Awaited<ReturnType<typeof getProgrammeList>>;

export async function getCatalogue() {
  const { manage } = await who();
  const [rows, history] = await Promise.all([db.select().from(trnCatalogue).orderBy(asc(trnCatalogue.title)), historyOf(["list"])]);
  return { manage, history, rows: rows.map((c) => ({ id: c.id, title: c.title, kind: c.kind as ProgrammeKind, fee: c.fee, payMethod: c.payMethod as PayMethod, description: c.description, isActive: c.isActive })) };
}
export type CatalogueView = Awaited<ReturnType<typeof getCatalogue>>;

export async function getTrainingReport(q: Record<string, string | undefined>) {
  await who();
  const today = todayInIndia();
  const period = periodOf(q, today);
  const kind = q.kind && Object.hasOwn(KIND_LABEL, q.kind) ? q.kind : "";
  const status = q.status && Object.hasOwn(STATUS_LABEL, q.status) ? q.status : "";
  return { period, kind, status, report: await trainingReport(db, { from: period.from, to: period.to, kind, status }, today) };
}

export async function getProgramme(id: string) {
  const { me, manage } = await who();
  if (!isUuid(id)) notFound();
  const [p] = await db.select().from(trnProgrammes).where(eq(trnProgrammes.id, id));
  if (!p) notFound();
  const today = todayInIndia();
  const [set, regs, faculty, chosen, history, off, [st]] = await Promise.all([
    getTrnSettings(db),
    db.select().from(trnRegistrations).where(eq(trnRegistrations.programmeId, id)).orderBy(asc(trnRegistrations.createdAt)),
    facultyOptions(),
    db.select({ id: trnProgrammeFaculty.facultyId }).from(trnProgrammeFaculty).where(eq(trnProgrammeFaculty.programmeId, id)),
    historyOf(["programme"], id),
    switchedOffModules(),
    db.select({ home: settings.homeStateCode }).from(settings).where(eq(settings.id, 1)),
  ]);
  const ids = regs.map((r) => r.id);
  const billable = manage && p.status === "OPEN" && !p.receiptOnly && !off.includes("invoicing");
  const holds = manage && !off.includes("venues") && p.status !== "CANCELLED" && p.endsOn >= today;
  const [money, late, dir, trainerSays, evaluations, hall, halls, papers, marks, feedback, companies, line] = await Promise.all([
    programmeMoney(db, p),
    lateState(db, p, today),
    loadDirectory(db),
    db.select().from(trnFacultyFeedback).where(eq(trnFacultyFeedback.programmeId, id)),
    db.select().from(trnFacultyEvaluations).where(eq(trnFacultyEvaluations.programmeId, id)),
    heldHall(db, p.venueBookingId),
    holds ? db.select({ id: venueHalls.id, name: venueHalls.name, byTime: sql<boolean>`${venueHalls.pricingMode} = 'hourly'`, from: venueHalls.openFrom, to: venueHalls.openTo }).from(venueHalls).where(eq(venueHalls.isActive, true)).orderBy(asc(venueHalls.name)) : [],
    db.select({ id: trnProgrammeFiles.id, fileId: files.id, name: files.fileName }).from(trnProgrammeFiles).innerJoin(files, eq(files.id, trnProgrammeFiles.fileId)).where(and(eq(trnProgrammeFiles.programmeId, id), isNull(trnProgrammeFiles.removedAt))).orderBy(asc(trnProgrammeFiles.id)),
    ids.length ? db.select({ r: trnAttendance.registrationId, day: trnAttendance.day, present: trnAttendance.present }).from(trnAttendance).where(inArray(trnAttendance.registrationId, ids)) : [],
    ids.length ? db.select().from(trnFeedback).where(inArray(trnFeedback.registrationId, ids)) : [],
    billable ? db.select({ id: crmCompanies.id, name: crmCompanies.name }).from(crmCompanies).where(isNull(crmCompanies.deletedAt)).orderBy(asc(crmCompanies.name)) : [],
    p.status === "WAITING" && p.flowRequestId ? flowLineFor(db, p.flowRequestId, me.id) : null,
  ]);
  const days = daysOf(p.startsOn, p.endsOn);
  const maySeeInvoice = !off.includes("invoicing") && can(me, "invoicing.view", { dept: SKILL });
  const paper = (docId: string | null) => {
    const d = docId ? money.byStart.get(docId) : null;
    if (!d) return null;
    const raised = d.status === "RAISED";
    return { label: d.number ?? "Draft invoice", raised, state: !raised ? "Draft invoice" : d.owedPaise <= 0 ? "Paid" : d.receivedPaise > 0 ? "Part paid" : "Not paid yet", href: maySeeInvoice ? `/invoicing/invoices/${d.id}` : null };
  };
  const people = regs.map((r) => {
    const present = marks.filter((m) => m.r === r.id && m.present).map((m) => m.day);
    return {
      id: r.id, name: r.name, phone: r.phone, email: r.email, organisation: r.organisation, designation: r.designation, fee: r.fee, cancelled: r.status === "CANCELLED" ? (r.cancelReason ?? "") : null,
      companyId: r.companyId, present, enough: attendedEnough(present.length, days.length, set.minAttendancePct), certificateNo: r.certificateNo,
      receipt: r.receiptNo ? { no: r.receiptNo, on: r.receivedOn!, amount: r.receivedAmount!, mode: r.receivedMode! } : null,
      invoice: paper(r.invoiceDocId),
      feedback: feedback.find((f) => f.registrationId === r.id) ?? null,
    };
  });
  const here = people.filter((x) => x.cancelled == null);
  return {
    manage, today, billable, faculty, homeState: st?.home ?? "", companies, days, markedDays: [...new Set(marks.map((m) => m.day))].sort(), minAttendancePct: set.minAttendancePct, questions: set.questions, history,
    p: { id: p.id, number: p.number, kind: p.kind as ProgrammeKind, title: p.title, description: p.description, startsOn: p.startsOn, endsOn: p.endsOn, timing: p.timing, venue: p.venue, seats: p.seats, payMethod: p.payMethod as PayMethod, fee: p.fee, receiptOnly: p.receiptOnly, gstApplies: p.gstApplies, status: shownStatus(p, today), cancelReason: p.cancelReason, facultyIds: chosen.map((c) => c.id) },
    waitingFor: line?.waitingFor ?? "",
    invoice: paper(p.invoiceDocId),
    receipt: p.receiptNo ? { no: p.receiptNo, on: p.receivedOn!, amount: p.receivedAmount!, from: p.receivedFrom ?? "" } : null,
    money: { fees: money.fees, lines: money.lines, totals: money.totals },
    late: {
      locked: late.locked && p.status !== "CANCELLED", closesOn: late.closesOn, openUntil: late.openUntil,
      waiting: late.last?.status === "WAITING" ? { id: late.last.id, reason: late.last.reason, mayAnswer: [...dir.agm, ...dir.md].includes(me.id) && late.last.requestedBy !== me.id } : null,
      refused: late.locked && late.last?.status === "REFUSED" ? late.last.note : "",
    },
    trainers: chosen.map((c) => {
      const said = trainerSays.find((x) => x.facultyId === c.id);
      const e = evaluations.find((x) => x.facultyId === c.id);
      return { id: c.id, name: faculty.find((f) => f.id === c.id)?.name ?? "", feedback: said ? { answers: said.answers, comment: said.comment } : null, evaluation: e ? { score: e.score, remarks: e.remarks } : null };
    }),
    trainerQuestions: set.trainerQuestions,
    halls, papers, uploadEnv: blobEnv(),
    hall: hall ? { name: hall.hall, bookingNo: hall.bookingNo, live: hall.live, time: hall.startTime && hall.endTime ? slotLabel(hall.startTime, hall.endTime) : "", state: hall.status === "REQUESTED" ? ("WAITING" as const) : hall.live ? ("CONFIRMED" as const) : ("GONE" as const), why: hall.why ?? hall.cancelled ?? "" } : null,
    people, taken: here.length,
    averages: averages(feedback.filter((f) => here.some((r) => r.id === f.registrationId))),
    certificatesDue: p.status === "OPEN" && p.endsOn <= today ? here.filter((r) => r.enough && !r.certificateNo).length : 0,
  };
}
export type ProgrammeView = Awaited<ReturnType<typeof getProgramme>>;
export type PersonView = ProgrammeView["people"][number];

export async function getTrainingPeople() {
  const { me, manage } = await who();
  const [marks, keep, faculty, committee, history, [dept]] = await Promise.all([
    db.select({ id: trnFacultyEvaluations.facultyId, average: sql<number>`round(avg(${trnFacultyEvaluations.score}), 1)::float`, n: sql<number>`count(*)::int` }).from(trnFacultyEvaluations).groupBy(trnFacultyEvaluations.facultyId),
    mayKeepFaculty(db, me),
    db.select().from(trnFaculty).orderBy(desc(trnFaculty.isActive), asc(trnFaculty.name)),
    db.select().from(trnCommittee).orderBy(desc(trnCommittee.isActive), asc(trnCommittee.id)),
    historyOf(["faculty", "committee"]),
    db.select({ name: departments.name }).from(departments).where(eq(departments.code, SKILL)),
  ]);
  return {
    manage, keepFaculty: keep, deptName: dept?.name ?? "Skill Development", history,
    faculty: faculty.map((f) => ({ id: f.id, name: f.name, organisation: f.organisation, qualification: f.qualification, topics: f.topics, phone: f.phone, email: f.email, isActive: f.isActive, evaluation: marks.find((m) => m.id === f.id) ?? null })),
    committee: committee.map((c) => ({ id: c.id, name: c.name, role: c.role, isActive: c.isActive })),
  };
}
export type TrainingPeopleView = Awaited<ReturnType<typeof getTrainingPeople>>;

export async function getTrainingSettings() {
  await connection();
  await need("training.settings");
  const s = await getTrnSettings(db);
  return { questions: s.questions.join("\n"), trainerQuestions: s.trainerQuestions.join("\n"), lateDays: String(s.lateDays), sacCode: s.sacCode, gstPct: String(Number(s.gstPct)), minAttendancePct: String(s.minAttendancePct), certificateTitle: s.certificateTitle, certificateText: s.certificateText, signatoryName: s.signatoryName, signatoryTitle: s.signatoryTitle, history: await historyOf(["settings"]) };
}
export type TrainingSettingsView = Awaited<ReturnType<typeof getTrainingSettings>>;

async function paperHead() {
  const org = await sheetOrg();
  return { orgName: org.orgName, isoLine: org.isoLine, letterhead: org.letterhead, registeredOffice: org.registeredOffice, website: org.website };
}

/** The receipt of a programme with one fee for all. */
async function programmeReceipt(programmeId: string) {
  const [p] = await db.select().from(trnProgrammes).where(eq(trnProgrammes.id, programmeId));
  if (!p?.receiptNo || !p.receivedOn || !p.receivedAmount) return null;
  return { kind: "receipt", org: await paperHead(), number: p.receiptNo, on: p.receivedOn, name: p.receivedFrom ?? "", organisation: "", amount: p.receivedAmount, mode: p.receivedMode ?? "", reference: p.receivedRef ?? "", programme: `${p.title}, ${datesText(p.startsOn, p.endsOn)}`, programmeNo: p.number, cancelled: p.status === "CANCELLED" } as const;
}

/** The paper of one person: their certificate, or the receipt of a "receipt only" programme. Null: not given, or not theirs to see. */
export async function getTrainingPaper(registrationId: string, kind: "certificate" | "receipt") {
  const { me } = await who();
  void me;
  if (!isUuid(registrationId)) return null;
  const [row] = await db.select({ r: trnRegistrations, p: trnProgrammes }).from(trnRegistrations).innerJoin(trnProgrammes, eq(trnProgrammes.id, trnRegistrations.programmeId)).where(eq(trnRegistrations.id, registrationId));
  if (!row) return kind === "receipt" ? programmeReceipt(registrationId) : null;
  const { r, p } = row;
  const [s, head] = await Promise.all([getTrnSettings(db), paperHead()]);
  if (kind === "certificate") {
    if (!r.certificateNo || !r.certificateOn) return null;
    return { kind, org: head, number: r.certificateNo, on: r.certificateOn, title: s.certificateTitle, text: fillCertificate(s.certificateText, { name: r.name, programme: p.title, dates: datesText(p.startsOn, p.endsOn) }), name: r.name, signatoryName: s.signatoryName, signatoryTitle: s.signatoryTitle } as const;
  }
  if (!r.receiptNo || !r.receivedOn || !r.receivedAmount) return null;
  return { kind, org: head, number: r.receiptNo, on: r.receivedOn, name: r.name, organisation: r.organisation, amount: r.receivedAmount, mode: r.receivedMode ?? "", reference: r.receivedRef ?? "", programme: `${p.title}, ${datesText(p.startsOn, p.endsOn)}`, programmeNo: p.number, cancelled: r.status === "CANCELLED" } as const;
}
export type TrainingPaper = NonNullable<Awaited<ReturnType<typeof getTrainingPaper>>>;
