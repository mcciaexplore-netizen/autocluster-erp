/** Incubation's plain rules (Module 10). No database and no Next.js, so the screens, the writers and the tests share them. */
export const PROFILE_STATUS = { ACTIVE: "With us", GRADUATED: "Graduated", LEFT: "Left" } as const;
export type ProfileStatus = keyof typeof PROFILE_STATUS;
export const REQUEST_STATUS = { OPEN: "New", IN_PROGRESS: "Being worked on", DONE: "Done", CANCELLED: "Cancelled" } as const;
export type RequestStatus = keyof typeof REQUEST_STATUS;
export const APPLICANT_STATUS = { ENQUIRY: "Enquiry", SELECTED: "Selected", REJECTED: "Not selected", WITHDRAWN: "Withdrew", JOINED: "Joined" } as const;
export type ApplicantStatus = keyof typeof APPLICANT_STATUS;
export const ROUND_STATUS = { PLANNED: "Planned", HELD: "Held", CANCELLED: "Cancelled" } as const;
export type RoundStatus = keyof typeof ROUND_STATUS;
export const ROUND_RESULT = { SELECTED: "Selected", REJECTED: "Not selected", AGAIN: "To be seen again" } as const;
export type RoundResult = keyof typeof ROUND_RESULT;
export const ASK_STATUS = { ASKED: "Waiting for Skill Development", MADE: "Being planned", DECLINED: "Declined", WITHDRAWN: "Withdrawn" } as const;
export type AskStatus = keyof typeof ASK_STATUS;
export const EXTENSION_STATUS = { WAITING: "Waiting for approval", APPROVED: "Approved", REJECTED: "Refused", CANCELLED: "Taken back" } as const;
export type ExtensionStatus = keyof typeof EXTENSION_STATUS;
export const DEPOSIT_STATUS = { DUE: "To be received", HELD: "Held", SETTLED: "Settled" } as const;
export type DepositStatus = keyof typeof DEPOSIT_STATUS;
export const MONEY_MODES = ["Bank transfer", "Cheque", "UPI", "Cash"] as const;

export const depositStatus = (d: { receivedOn: string | null; refundedOn: string | null }): DepositStatus => (d.refundedOn ? "SETTLED" : d.receivedOn ? "HELD" : "DUE");

const lastOf = (y: number, m: number) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate();

/** The end date some whole months later. The last day of a month stays the last day of a month (31 Dec + 2 months = 28 Feb; 28 Feb + 1 month = 31 Mar). */
export function monthsLater(day: string, months: number): string {
  const [y, m, d] = day.split("-").map(Number);
  const at = m - 1 + months;
  const ny = y + Math.floor(at / 12);
  const nm = ((at % 12) + 12) % 12;
  const nd = d === lastOf(y, m - 1) ? lastOf(ny, nm) : Math.min(d, lastOf(ny, nm));
  return `${ny}-${String(nm + 1).padStart(2, "0")}-${String(nd).padStart(2, "0")}`;
}

/** The last day of a stay of some whole months: 1 Jan for 18 months ends on 30 Jun of the next year; 15 Jan for 1 month on 14 Feb. */
export function lastDayOfStay(startsOn: string, months: number): string {
  const [y, m, d] = startsOn.split("-").map(Number);
  const first = new Date(Date.UTC(y, m - 1 + months, 1));
  const same = Math.min(d, lastOf(first.getUTCFullYear(), first.getUTCMonth()) + 1);
  return new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), same - 1)).toISOString().slice(0, 10);
}
