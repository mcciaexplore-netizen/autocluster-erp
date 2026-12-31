/** The training report (Module 10): the programmes that start in a period, with who came and the money. Read in a few queries, however many programmes there are. */
import { and, asc, eq, gte, inArray, isNull, lte } from "drizzle-orm";
import { toPaise } from "../lib/pricing";
import { shownStatus, type ShownStatus } from "../lib/training/rules";
import type { DB, Tx } from "./client";
import { trnAttendance, trnFeedback, trnMoneyLines, trnProgrammes, trnRegistrations } from "./schema-training";
import { invoiceMoneyOf } from "./training-money";

export async function trainingReport(db: DB | Tx, q: { from: string; to: string; kind?: string; status?: string }, today: string) {
  const all = await db.select().from(trnProgrammes).where(and(gte(trnProgrammes.startsOn, q.from), lte(trnProgrammes.startsOn, q.to), q.kind ? eq(trnProgrammes.kind, q.kind) : undefined)).orderBy(asc(trnProgrammes.startsOn), asc(trnProgrammes.number));
  // Without a status, cancelled programmes are left out: they were not held.
  const ps = all.map((p) => ({ p, status: shownStatus(p, today) })).filter((x) => (q.status ? x.status === (q.status as ShownStatus) : x.status !== "CANCELLED"));
  const ids = ps.map((x) => x.p.id);
  const [regs, came, feedback, lines] = ids.length
    ? await Promise.all([
        db.select().from(trnRegistrations).where(inArray(trnRegistrations.programmeId, ids)),
        db.selectDistinct({ id: trnAttendance.registrationId }).from(trnAttendance).innerJoin(trnRegistrations, eq(trnRegistrations.id, trnAttendance.registrationId)).where(and(inArray(trnRegistrations.programmeId, ids), eq(trnAttendance.present, true))),
        db.select({ p: trnRegistrations.programmeId, answers: trnFeedback.answers }).from(trnFeedback).innerJoin(trnRegistrations, eq(trnRegistrations.id, trnFeedback.registrationId)).where(inArray(trnRegistrations.programmeId, ids)),
        db.select().from(trnMoneyLines).where(and(inArray(trnMoneyLines.programmeId, ids), isNull(trnMoneyLines.removedAt))),
      ])
    : [[], [], [], []];
  const invoices = await invoiceMoneyOf(db, [...ps.map((x) => x.p.invoiceDocId), ...regs.map((r) => r.invoiceDocId)]);
  const present = new Set(came.map((c) => c.id));
  const mean = (s: number[]) => (s.length ? Math.round((s.reduce((a, b) => a + b, 0) / s.length) * 10) / 10 : null);
  const marks = new Map<string, number[]>();
  for (const f of feedback) marks.set(f.p, [...(marks.get(f.p) ?? []), ...f.answers.map((a) => a.score)]);

  const rows = ps.map(({ p, status }) => {
    const mine = regs.filter((r) => r.programmeId === p.id);
    const live = mine.filter((r) => r.status === "REGISTERED");
    const docs = [...new Map([p.invoiceDocId, ...mine.map((r) => r.invoiceDocId)].flatMap((id) => { const d = id ? invoices.get(id) : null; return d ? [[d.id, d] as const] : []; })).values()];
    const sum = (k: "billedPaise" | "receivedPaise" | "owedPaise") => docs.reduce((n, d) => n + d[k], 0);
    const receipts = toPaise(p.receivedAmount ?? "0") + mine.reduce((n, r) => n + toPaise(r.receivedAmount ?? "0"), 0);
    const actual = (side: string) => lines.filter((l) => l.programmeId === p.id && l.side === side).reduce((n, l) => n + toPaise(l.actual ?? "0"), 0);
    const [receivedPaise, otherPaise, expensesPaise] = [sum("receivedPaise") + receipts, actual("INCOME"), actual("EXPENSE")];
    return {
      id: p.id, number: p.number, title: p.title, kind: p.kind, status, startsOn: p.startsOn, endsOn: p.endsOn, timing: p.timing, venue: p.venue, seats: p.seats, registered: live.length, attended: live.filter((r) => present.has(r.id)).length,
      organisations: [...new Set(live.map((r) => r.organisation).filter(Boolean))].join(", "),
      billedPaise: sum("billedPaise") + receipts, receivedPaise, owedPaise: sum("owedPaise"), otherPaise, expensesPaise, netPaise: receivedPaise + otherPaise - expensesPaise, feedback: mean(marks.get(p.id) ?? []),
    };
  });
  const add = (k: "seats" | "registered" | "attended" | "billedPaise" | "receivedPaise" | "owedPaise" | "otherPaise" | "expensesPaise" | "netPaise") => rows.reduce((n, r) => n + r[k], 0);
  return {
    from: q.from, to: q.to, rows,
    totals: { seats: add("seats"), registered: add("registered"), attended: add("attended"), billedPaise: add("billedPaise"), receivedPaise: add("receivedPaise"), owedPaise: add("owedPaise"), otherPaise: add("otherPaise"), expensesPaise: add("expensesPaise"), netPaise: add("netPaise"), feedback: mean([...marks.values()].flat()) },
  };
}
export type TrainingReport = Awaited<ReturnType<typeof trainingReport>>;
