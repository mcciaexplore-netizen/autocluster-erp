/**
 * The scheduled reminders of Documents and NABL, from 09:00 India time: a NABL certificate that is about to end (on each of the days set in
 * Settings > Documents, and once when it has ended) and a document whose review date has come. Each goes to the Quality Manager and the HOD, once.
 * Kept free of Next.js imports.
 */
import { and, eq, exists, isNotNull, isNull, lte } from "drizzle-orm";
import { daysBetween, dueReminder, reminderDays } from "../lib/documents/rules";
import { formatDate } from "../lib/format";
import { addDays, todayInIndia } from "../lib/tickets";
import type { DB } from "./client";
import { docPeople, getDocSettings, qualityPeople, tellDoc } from "./documents-common";
import { istHour } from "./maintenance-jobs";
import { departments } from "./schema";
import { docDocuments, docNablCertificates, docVersions } from "./schema-documents";

export async function documentsEvery15Minutes(db: DB, now: Date = new Date()): Promise<{ nabl: number; reviews: number }> {
  const out = { nabl: 0, reviews: 0 };
  if (istHour(now) < 9) return out;
  const today = todayInIndia(now);
  const s = await getDocSettings(db);
  const parsed = reminderDays(s.nablReminderDays);
  const days = parsed.ok ? parsed.days : [90, 60, 30];
  const people = await docPeople(db);
  const to = (dept: string | null) => [...qualityPeople(people), ...(dept ? (people.heads.get(dept) ?? []) : [])];

  const certs = await db
    .select({ c: docNablCertificates, dept: departments.name })
    .from(docNablCertificates)
    .innerJoin(departments, eq(departments.code, docNablCertificates.deptCode))
    .where(and(isNull(docNablCertificates.removedAt), lte(docNablCertificates.validUntil, addDays(today, Math.max(...days)))));
  // A lab whose renewed certificate is already entered is not reminded about the old one.
  const latest = new Map<string, string>();
  for (const x of await db.select().from(docNablCertificates).where(isNull(docNablCertificates.removedAt))) if ((latest.get(x.deptCode) ?? "") < x.validUntil) latest.set(x.deptCode, x.validUntil);
  for (const { c, dept } of certs) {
    if (latest.get(c.deptCode)! > c.validUntil) continue;
    const left = daysBetween(today, c.validUntil);
    const reached = dueReminder(left, days);
    if (reached === null) continue;
    out.nabl += await tellDoc(db, to(c.deptCode), {
      title: left < 0 ? `NABL certificate ${c.certificateNo} has ended` : `NABL certificate ${c.certificateNo} ends ${left === 0 ? "today" : `in ${left} ${left === 1 ? "day" : "days"}`}`,
      body: left < 0 ? `${dept}: it ended on ${formatDate(c.validUntil)}. Reports from then on say the tests are not covered.` : `${dept}: valid until ${formatDate(c.validUntil)}. Please arrange the renewal.`,
      link: "/documents/nabl",
      key: `nabl:${c.id}:${c.validUntil}:${left < 0 ? "ended" : reached}`,
    });
  }

  const current = db.select({ id: docVersions.id }).from(docVersions).where(and(eq(docVersions.documentId, docDocuments.id), eq(docVersions.status, "CURRENT")));
  const due = await db.select().from(docDocuments).where(and(isNull(docDocuments.withdrawnAt), isNotNull(docDocuments.reviewOn), lte(docDocuments.reviewOn, addDays(today, s.reviewLeadDays)), exists(current)));
  for (const d of due)
    out.reviews += await tellDoc(db, to(d.deptCode), { title: `${d.number} is due for review`, body: `${d.title}. Review date: ${formatDate(d.reviewOn!)}.`, link: `/documents/${d.id}`, key: `review:${d.id}:${d.reviewOn}` });
  return out;
}
