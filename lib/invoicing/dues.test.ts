import { describe, expect, it } from "vitest";
import { ageing, balanceOf, bucketOf, creditsOf, daysOverdue, daysSince, reminderKind, reminderText, type DueRow, type ReminderLog } from "./dues";

const rules = { remindersOn: true, remindDaysBefore: 3, remindEveryDays: 7 };
const none: ReminderLog = { BEFORE_DUE: null, OVERDUE: null };

describe("days since the invoice (shown next to the age from the due date)", () => {
  it("is zero on the invoice date and counts across month and year ends", () => {
    expect(daysSince("2026-12-20", "2026-12-20")).toBe(0);
    expect(daysSince("2026-12-20", "2027-01-19")).toBe(30);
    expect(daysSince("2026-12-31", "2027-01-01")).toBe(1);
  });
});

describe("days overdue and the age columns", () => {
  it("counts from the due date: negative before it, zero on it", () => {
    expect(daysOverdue("2026-12-20", "2026-12-18")).toBe(-2);
    expect(daysOverdue("2026-12-20", "2026-12-20")).toBe(0);
    expect(daysOverdue("2026-12-20", "2027-01-19")).toBe(30);
    expect(daysOverdue("2026-12-31", "2027-01-01")).toBe(1); // across the year end
  });

  it("not yet due, 0-30 (due today to 30 days late), 31-60, 61-90, over 90", () => {
    expect([-1, 0, 30, 31, 60, 61, 90, 91, 400].map(bucketOf)).toEqual(["NOT_DUE", "D0_30", "D0_30", "D31_60", "D31_60", "D61_90", "D61_90", "OVER_90", "OVER_90"]);
  });
});

describe("what is owed", () => {
  it("the invoice plus debit notes, less credit notes, cash and TDS", () => {
    expect(balanceOf({ grandPaise: 1_000_000, debitPaise: 50_000, creditPaise: 20_000, receivedPaise: 600_000, tdsPaise: 10_000 })).toBe(420_000);
    expect(balanceOf({ grandPaise: 100, debitPaise: 0, creditPaise: 300, receivedPaise: 0, tdsPaise: 0 })).toBe(-200);
  });

  it("ageing adds each customer up by column, the biggest debt first, and leaves out what is settled", () => {
    const rows: DueRow[] = [
      { docId: "1", companyId: "a", company: "Demo A", number: "I1", dueDate: "2026-12-30", balancePaise: 100_00 }, // not yet due
      { docId: "2", companyId: "a", company: "Demo A", number: "I2", dueDate: "2026-12-10", balancePaise: 200_00 }, // 10 days late
      { docId: "3", companyId: "b", company: "Demo B", number: "I3", dueDate: "2026-09-01", balancePaise: 900_00 }, // over 90
      { docId: "4", companyId: "b", company: "Demo B", number: "I4", dueDate: "2026-11-10", balancePaise: 0 }, // settled
      { docId: "5", companyId: "c", company: "Demo C", number: "I5", dueDate: "2026-11-01", balancePaise: -50_00 }, // refund due: not owed
    ];
    const a = ageing(rows, "2026-12-20");
    expect(a.companies.map((c) => [c.company, c.invoices, c.totalPaise])).toEqual([["Demo B", 1, 900_00], ["Demo A", 2, 300_00]]);
    expect(a.companies[1].buckets).toEqual({ NOT_DUE: 100_00, D0_30: 200_00, D31_60: 0, D61_90: 0, OVER_90: 0 });
    expect(a.totals).toEqual({ NOT_DUE: 100_00, D0_30: 200_00, D31_60: 0, D61_90: 0, OVER_90: 900_00 });
    expect(a.totalPaise).toBe(1200_00);
  });

  it("a customer in credit is shown as a credit, never as a negative amount in an age column or in the total", () => {
    const rows: DueRow[] = [
      { docId: "1", companyId: "a", company: "Demo A", number: "I1", dueDate: "2026-12-10", balancePaise: 200_00 },
      { docId: "2", companyId: "a", company: "Demo A", number: "I2", dueDate: "2026-11-01", balancePaise: -50_00 }, // paid more than is due
      { docId: "3", companyId: "c", company: "Demo C", number: "I3", dueDate: "2026-09-01", balancePaise: -75_00 },
      { docId: "4", companyId: "c", company: "Demo C", number: "I4", dueDate: "2026-09-02", balancePaise: -25_00 },
    ];
    const a = ageing(rows, "2026-12-20");
    expect(a.companies.map((c) => c.company)).toEqual(["Demo A"]); // Demo C owes nothing: it is not in the age columns at all
    for (const v of [...Object.values(a.totals), a.totalPaise, ...a.companies.flatMap((c) => [c.totalPaise, ...Object.values(c.buckets)])]) expect(v).toBeGreaterThanOrEqual(0);
    expect(a.totalPaise).toBe(200_00); // the credit is not set off against what others owe
    const c = creditsOf(rows);
    expect(c.companies).toEqual([
      { companyId: "c", company: "Demo C", invoices: 2, creditPaise: 100_00 },
      { companyId: "a", company: "Demo A", invoices: 1, creditPaise: 50_00 },
    ]);
    expect(c.totalPaise).toBe(150_00);
    expect(creditsOf([{ docId: "1", companyId: "a", company: "Demo A", number: "I1", dueDate: "2026-12-10", balancePaise: 0 }])).toEqual({ companies: [], totalPaise: 0 });
  });
});

describe("which reminder is due", () => {
  it("one before the due date, from the number of days ahead set in Settings, and only once", () => {
    expect(reminderKind("2026-12-30", "2026-12-26", rules, none)).toBeNull(); // 4 days ahead
    expect(reminderKind("2026-12-30", "2026-12-27", rules, none)).toBe("BEFORE_DUE"); // 3 days ahead
    expect(reminderKind("2026-12-30", "2026-12-29", rules, none)).toBe("BEFORE_DUE"); // the job missed two days: still sent once
    expect(reminderKind("2026-12-30", "2026-12-29", rules, { ...none, BEFORE_DUE: "2026-12-27" })).toBeNull();
  });

  it("on the due date itself the 'before' reminder is still sent if it never was; after that nothing until it is late", () => {
    expect(reminderKind("2026-12-30", "2026-12-30", rules, none)).toBe("BEFORE_DUE");
    expect(reminderKind("2026-12-30", "2026-12-30", rules, { ...none, BEFORE_DUE: "2026-12-27" })).toBeNull();
  });

  it("once late: one the first day, then one every N days", () => {
    expect(reminderKind("2026-12-30", "2026-12-31", rules, { ...none, BEFORE_DUE: "2026-12-27" })).toBe("OVERDUE");
    const sent = { BEFORE_DUE: "2026-12-27", OVERDUE: "2026-12-31" };
    expect(reminderKind("2026-12-30", "2027-01-06", rules, sent)).toBeNull(); // 6 days after the last
    expect(reminderKind("2026-12-30", "2027-01-07", rules, sent)).toBe("OVERDUE"); // 7 days after the last
    expect(reminderKind("2026-12-30", "2027-01-20", rules, sent)).toBe("OVERDUE"); // the job was down: still due
  });

  it("nothing when reminders are switched off; an interval of 0 is treated as every day", () => {
    expect(reminderKind("2026-12-30", "2027-01-05", { ...rules, remindersOn: false }, none)).toBeNull();
    expect(reminderKind("2026-12-30", "2027-01-02", { ...rules, remindEveryDays: 0 }, { ...none, OVERDUE: "2027-01-01" })).toBe("OVERDUE");
  });
});

describe("the reminder wording", () => {
  it("is plain and says how late it is", () => {
    expect(reminderText("BEFORE_DUE", { number: "I1", company: "Demo A", dueDate: "2026-12-30", balance: "Rs 100.00", daysLate: 0 }).title).toBe("Payment due soon: I1");
    const t = reminderText("OVERDUE", { number: "I1", company: "Demo A", dueDate: "2026-12-30", balance: "Rs 100.00", daysLate: 1 });
    expect(t.title).toBe("Payment overdue: I1");
    expect(t.body).toContain("1 day ago");
  });
});
