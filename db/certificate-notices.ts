/**
 * The expiry notice for a company's MSME or MCCIA certificate (Issue #25, decision 3): a bell notice to Customer Support (Level 1) and the
 * Quotation person (Level 2) once the certificate is within the warning period (Settings > CRM, 30 days to start with) of running out.
 * One notice per certificate and expiry date: sendNotices keeps one per person and key, so running the job every day, or twice a day,
 * never repeats it, and a renewed certificate (a new date) is warned about again when its own time comes. Kept free of Next.js imports.
 */
import { and, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { CERTIFICATE_KINDS, isCertificateKind } from "../lib/crm/companies";
import { formatDate } from "../lib/format";
import { daysBetween, todayInIndia } from "../lib/tickets";
import type { DB, Tx } from "./client";
import { sendNotices, type NoticeInput } from "./notice-writer";
import { loadDirectory } from "./org-writer";
import { crmCertificates, crmCompanies, settings } from "./schema";
import { hrNotifications } from "./schema-attendance";

export const CERTIFICATE_NOTICE_KIND = "certificate";

export interface CertificateNoticeResult {
  /** Certificates inside the warning period (running out in the next N days, not yet run out). */
  certificates: number;
  /** Notices made now (people who already had one are not counted). */
  notices: number;
}

export async function sendCertificateExpiryNotices(db: DB | Tx, now: Date = new Date()): Promise<CertificateNoticeResult> {
  const today = todayInIndia(now);
  const [set] = await db.select({ days: settings.certificateAlertDays }).from(settings).where(eq(settings.id, 1));
  const alertDays = set?.days ?? 30;
  const rows = await db
    .select({ id: crmCertificates.id, kind: crmCertificates.kind, expiresOn: crmCertificates.expiresOn, companyId: crmCompanies.id, company: crmCompanies.name })
    .from(crmCertificates)
    .innerJoin(crmCompanies, eq(crmCompanies.id, crmCertificates.companyId))
    .where(and(isNotNull(crmCertificates.expiresOn), isNull(crmCompanies.deletedAt)));
  const due = rows.filter((c) => isCertificateKind(c.kind) && c.expiresOn && daysBetween(today, c.expiresOn) >= 0 && daysBetween(today, c.expiresOn) <= alertDays);
  if (!due.length) return { certificates: 0, notices: 0 };

  const dir = await loadDirectory(db);
  const people = [...new Set([...(dir.levelHolders.get(1) ?? []), ...(dir.levelHolders.get(2) ?? [])])];
  if (!people.length) return { certificates: due.length, notices: 0 };

  const notices: NoticeInput[] = due.flatMap((c) => {
    const left = daysBetween(today, c.expiresOn!);
    const when = left === 0 ? "today" : left === 1 ? "tomorrow" : `in ${left} days`;
    const kind = CERTIFICATE_KINDS[c.kind as keyof typeof CERTIFICATE_KINDS];
    return people.map((userId) => ({
      userId,
      title: `${c.company}: the ${kind} runs out ${when}`,
      body: `It is valid until ${formatDate(c.expiresOn!)}. Ask the company for the renewed certificate and upload it on the company page.`,
      link: `/crm/companies/${c.companyId}`,
      key: `${c.id}:${c.expiresOn}`,
    }));
  });
  const have = await db
    .select({ userId: hrNotifications.userId, dedupeKey: hrNotifications.dedupeKey })
    .from(hrNotifications)
    .where(and(eq(hrNotifications.kind, CERTIFICATE_NOTICE_KIND), inArray(hrNotifications.userId, people)));
  const had = new Set(have.map((h) => `${h.userId}|${h.dedupeKey}`));
  const fresh = notices.filter((n) => !had.has(`${n.userId}|${CERTIFICATE_NOTICE_KIND}:${n.key}`));
  await sendNotices(db, CERTIFICATE_NOTICE_KIND, fresh);
  return { certificates: due.length, notices: fresh.length };
}
