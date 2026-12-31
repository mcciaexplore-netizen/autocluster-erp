/**
 * What is owed, and when to remind: plain functions over amounts in paise and India-time dates (YYYY-MM-DD), so the screens, the reminder
 * job and the tests all use the same rules.
 *
 *   balance = the tax invoice + the debit notes on it - the credit notes on it - what was received (cash and TDS)
 *
 * Ageing is counted from the DUE date (the invoice date plus the credit days): an invoice not yet due is its own column; "0-30" is due
 * today up to 30 days late; and so on. A balance of nothing is not owed and is left out. A balance BELOW nothing (the customer paid, then a
 * credit note came) is not owed either: it is shown as a credit the customer has with us, never as a negative amount in an age column.
 */
export const AGE_BUCKETS = [
  { key: "NOT_DUE", label: "Not yet due" },
  { key: "D0_30", label: "0-30 days" },
  { key: "D31_60", label: "31-60 days" },
  { key: "D61_90", label: "61-90 days" },
  { key: "OVER_90", label: "Over 90 days" },
] as const;
export type AgeBucket = (typeof AGE_BUCKETS)[number]["key"];

const dayNumber = (iso: string) => Math.round(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 86_400_000);

/** Days since a date (the invoice date): 0 on the day itself. Shown next to the age from the due date. */
export function daysSince(date: string, today: string): number {
  return dayNumber(today) - dayNumber(date);
}

/** Days past the due date (negative: not due yet; 0: due today). */
export function daysOverdue(dueDate: string, today: string): number {
  return dayNumber(today) - dayNumber(dueDate);
}

export function bucketOf(daysLate: number): AgeBucket {
  if (daysLate < 0) return "NOT_DUE";
  if (daysLate <= 30) return "D0_30";
  if (daysLate <= 60) return "D31_60";
  if (daysLate <= 90) return "D61_90";
  return "OVER_90";
}

/** What is still owed on a tax invoice, in paise (can be below zero when the customer has paid more than a credit note left: a refund is due). */
export function balanceOf(x: { grandPaise: number; debitPaise: number; creditPaise: number; receivedPaise: number; tdsPaise: number }): number {
  return x.grandPaise + x.debitPaise - x.creditPaise - x.receivedPaise - x.tdsPaise;
}

export interface DueRow {
  docId: string;
  companyId: string;
  company: string;
  number: string;
  dueDate: string;
  balancePaise: number;
}

export interface CompanyAgeing {
  companyId: string;
  company: string;
  invoices: number;
  totalPaise: number;
  buckets: Record<AgeBucket, number>;
}

const emptyBuckets = (): Record<AgeBucket, number> => ({ NOT_DUE: 0, D0_30: 0, D31_60: 0, D61_90: 0, OVER_90: 0 });

/** The outstanding amount of each customer, by age; the biggest first. Rows with nothing owed are left out. */
export function ageing(rows: readonly DueRow[], today: string): { companies: CompanyAgeing[]; totals: Record<AgeBucket, number>; totalPaise: number } {
  const by = new Map<string, CompanyAgeing>();
  const totals = emptyBuckets();
  let totalPaise = 0;
  for (const r of rows) {
    if (r.balancePaise <= 0) continue;
    const b = bucketOf(daysOverdue(r.dueDate, today));
    const c = by.get(r.companyId) ?? { companyId: r.companyId, company: r.company, invoices: 0, totalPaise: 0, buckets: emptyBuckets() };
    c.invoices += 1;
    c.totalPaise += r.balancePaise;
    c.buckets[b] += r.balancePaise;
    by.set(r.companyId, c);
    totals[b] += r.balancePaise;
    totalPaise += r.balancePaise;
  }
  return { companies: [...by.values()].sort((a, b) => b.totalPaise - a.totalPaise || a.company.localeCompare(b.company)), totals, totalPaise };
}

export interface CompanyCredit {
  companyId: string;
  company: string;
  invoices: number;
  /** What the customer has paid beyond what is due on these invoices (a positive amount). */
  creditPaise: number;
}

/** What each customer is in credit for (rows below nothing only), the biggest first. Never mixed into the age columns. */
export function creditsOf(rows: readonly DueRow[]): { companies: CompanyCredit[]; totalPaise: number } {
  const by = new Map<string, CompanyCredit>();
  let totalPaise = 0;
  for (const r of rows) {
    if (r.balancePaise >= 0) continue;
    const c = by.get(r.companyId) ?? { companyId: r.companyId, company: r.company, invoices: 0, creditPaise: 0 };
    c.invoices += 1;
    c.creditPaise += -r.balancePaise;
    by.set(r.companyId, c);
    totalPaise += -r.balancePaise;
  }
  return { companies: [...by.values()].sort((a, b) => b.creditPaise - a.creditPaise || a.company.localeCompare(b.company)), totalPaise };
}

export interface ReminderRules {
  remindersOn: boolean;
  remindDaysBefore: number;
  remindEveryDays: number;
}

/** The day the last reminder of each kind went out for this invoice (null: none yet). */
export interface ReminderLog {
  BEFORE_DUE: string | null;
  OVERDUE: string | null;
}

/**
 * Which reminder is due for an unpaid invoice today, if any. One before the due date (from `remindDaysBefore` days ahead, once), then,
 * once it is late, one every `remindEveryDays` days until it is paid. Worked out from what was sent before, so a day the job did not run
 * does not lose a reminder.
 */
export function reminderKind(dueDate: string, today: string, rules: ReminderRules, log: ReminderLog): "BEFORE_DUE" | "OVERDUE" | null {
  if (!rules.remindersOn) return null;
  const late = daysOverdue(dueDate, today);
  if (late < 0) {
    if (log.BEFORE_DUE) return null;
    return -late <= rules.remindDaysBefore ? "BEFORE_DUE" : null;
  }
  if (late === 0 && !log.BEFORE_DUE && rules.remindDaysBefore >= 0) return "BEFORE_DUE";
  if (late === 0) return null;
  if (!log.OVERDUE) return "OVERDUE";
  return daysOverdue(log.OVERDUE, today) >= Math.max(1, rules.remindEveryDays) ? "OVERDUE" : null;
}

/** The notice for a reminder, in plain words. */
export function reminderText(kind: "BEFORE_DUE" | "OVERDUE", x: { number: string; company: string; dueDate: string; balance: string; daysLate: number }): { title: string; body: string } {
  if (kind === "BEFORE_DUE") {
    return { title: `Payment due soon: ${x.number}`, body: `${x.company} owes ${x.balance} on invoice ${x.number}, due on ${x.dueDate}.` };
  }
  return { title: `Payment overdue: ${x.number}`, body: `${x.company} owes ${x.balance} on invoice ${x.number}. It was due on ${x.dueDate} (${x.daysLate} ${x.daysLate === 1 ? "day" : "days"} ago).` };
}

/** Which invoices the Dues list shows: all, due in the coming days, late, or late by more than 30 days. */
export const DUES_SHOW = { "": "All that is owed", soon: "Due soon (next 7 days)", overdue: "Overdue", over30: "More than 30 days overdue" } as const;
export type DuesShow = keyof typeof DUES_SHOW;
export const readShow = (v: string | null | undefined): DuesShow => (v && Object.prototype.hasOwnProperty.call(DUES_SHOW, v) ? (v as DuesShow) : "");
export function showsDue(show: DuesShow, dueDate: string, today: string): boolean {
  const late = daysOverdue(dueDate, today);
  return show === "soon" ? late <= 0 && late >= -7 : show === "overdue" ? late > 0 : show === "over30" ? late > 30 : true;
}
