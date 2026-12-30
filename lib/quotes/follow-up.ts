/** When a sent quotation is followed up on the bell: 3 days after it was sent, then every 7 days, until it is accepted, lost or expired. */
import { daysBetween } from "@/lib/tickets";

export const FIRST_AFTER_DAYS = 3;
export const THEN_EVERY_DAYS = 7;

export function followUpDue(q: { sentOn: string; remindedOn: string | null; validUntil: string }, today: string): boolean {
  if (q.validUntil < today || daysBetween(q.sentOn, today) < FIRST_AFTER_DAYS) return false;
  return !q.remindedOn || daysBetween(q.remindedOn, today) >= THEN_EVERY_DAYS;
}

/** One person's notice for the day: every follow-up in it. */
export function followUpNotice(items: { text: string; link: string }[]): { title: string; body: string; link: string } {
  const one = items.length === 1;
  const body = items.map((i) => i.text).join("; ");
  return {
    title: one ? "Follow up with a customer today" : `${items.length} follow-ups with customers today`,
    body: body.length > 500 ? `${body.slice(0, 497)}...` : body,
    link: items[0].link,
  };
}
