/** Skill Development (Module 10): the plain rules, shared by the writers and the screens. No database here. */
import { formatDate } from "@/lib/format";

export const TRN_LIMIT = { title: 200, venue: 200, timing: 80, text: 2000, name: 120, short: 160, phone: 20, email: 160 } as const;
export const RECEIPT_MODES = ["UPI", "Bank transfer", "Cheque", "Cash", "Card"] as const;

export const KIND_LABEL = { TRAINING: "Training programme", VISIT: "Industrial visit", AWARENESS: "Awareness session" } as const;
export type ProgrammeKind = keyof typeof KIND_LABEL;
export const kindLabel = (k: string): string => KIND_LABEL[k as ProgrammeKind] ?? k;

export const PAY_LABEL = { PERSON: "For each person", LUMP: "One sum for the whole programme" } as const;
export type PayMethod = keyof typeof PAY_LABEL;
/** For how many days a yes of the AGM or the MD opens a closed programme. */
export const LATE_OPEN_DAYS = 7;

export type ProgrammeStatus = "DRAFT" | "WAITING" | "OPEN" | "CANCELLED";
export type ShownStatus = ProgrammeStatus | "FINISHED";
export const STATUS_LABEL: Record<ShownStatus, string> = { DRAFT: "Draft", WAITING: "Waiting for approval", OPEN: "Open for registration", FINISHED: "Finished", CANCELLED: "Cancelled" };
/** An approved programme is Finished once its last day has passed. */
export const shownStatus = (p: { status: string; endsOn: string }, today: string): ShownStatus => (p.status === "OPEN" && p.endsOn < today ? "FINISHED" : (p.status as ProgrammeStatus));

/** Every day of a programme, first to last. */
export function daysOf(startsOn: string, endsOn: string): string[] {
  const out: string[] = [];
  for (let t = Date.parse(startsOn); t <= Date.parse(endsOn) && out.length < 400; t += 86_400_000) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
}

export const datesText = (startsOn: string, endsOn: string): string => (startsOn === endsOn ? `on ${formatDate(startsOn)}` : `from ${formatDate(startsOn)} to ${formatDate(endsOn)}`);

/** Whether a person attended enough for a certificate: at least one day, and at least the share set in Settings. */
export const attendedEnough = (daysPresent: number, allDays: number, minPct: number): boolean => daysPresent > 0 && daysPresent * 100 >= allDays * minPct;

/** The average of each question over the feedback recorded, in the order the questions were first asked; one decimal. */
export function averages(rows: readonly { answers: readonly { question: string; score: number }[] }[]): { question: string; average: number; count: number }[] {
  const m = new Map<string, number[]>();
  for (const r of rows) for (const a of r.answers) m.set(a.question, [...(m.get(a.question) ?? []), a.score]);
  return [...m].map(([question, s]) => ({ question, average: Math.round((s.reduce((x, y) => x + y, 0) / s.length) * 10) / 10, count: s.length }));
}

export const fillCertificate = (text: string, v: { name: string; programme: string; dates: string }): string =>
  text.replace(/\{(name|programme|dates)\}/g, (_, k: "name" | "programme" | "dates") => v[k]);

/** The questions typed one on each line in Settings, or a plain message. */
export function parseQuestions(text: string): { ok: true; questions: string[] } | { ok: false; message: string } {
  const questions = text.split("\n").map((q) => q.trim()).filter(Boolean);
  if (!questions.length) return { ok: false, message: "Please write at least one feedback question." };
  if (questions.length > 10) return { ok: false, message: "Please keep the feedback to 10 questions." };
  if (questions.some((q) => q.length > 120)) return { ok: false, message: "Please keep each feedback question under 120 characters." };
  if (new Set(questions.map((q) => q.toLowerCase())).size !== questions.length) return { ok: false, message: "The same feedback question is there twice." };
  return { ok: true, questions };
}
