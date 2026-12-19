import { describe, expect, it } from "vitest";
import { approvalPayBy, bankDetailsOf, bankDetailsText, mayTurnOnOnlinePayments, requestHoldUntil, venueFlow } from "./booking-rules";
import { venuePaymentsSchema } from "./rules";

const at = (d: string, t: string) => new Date(`${d}T${t}:00+05:30`);
const NOBANK = { venueBankAccountName: null, venueBankName: null, venueBankBranch: null, venueBankAccountNo: null, venueBankIfsc: null, venueUpiId: null };

describe("online payments on or off", () => {
  it("off means every website booking is a request paid offline; on follows Settings > Venues", () => {
    expect(venueFlow({ venueOnlinePayments: false, venuePaymentMode: "AT_BOOKING" })).toBe("OFFLINE");
    expect(venueFlow({ venueOnlinePayments: false, venuePaymentMode: "AFTER_APPROVAL" })).toBe("OFFLINE");
    expect(venueFlow({ venueOnlinePayments: true, venuePaymentMode: "AT_BOOKING" })).toBe("AT_BOOKING");
    expect(venueFlow({ venueOnlinePayments: true, venuePaymentMode: "AFTER_APPROVAL" })).toBe("AFTER_APPROVAL");
  });

  it("a request holds its dates for the hold days, but not into its first day (at least 6 hours)", () => {
    const now = at("2027-01-10", "10:00");
    expect(requestHoldUntil(now, 3, "2027-02-01")).toEqual(at("2027-01-13", "10:00"));
    expect(requestHoldUntil(now, 3, "2027-01-12")).toEqual(at("2027-01-12", "00:00"));
    expect(requestHoldUntil(now, 3, "2027-01-10")).toEqual(at("2027-01-10", "16:00"));
  });

  it("an approval's pay-by date: the pay days, capped at the first day; the end of the first day when that's under an hour away; none once it's over", () => {
    const now = at("2027-01-10", "10:00");
    expect(approvalPayBy(now, 3, "2027-02-01")).toEqual(at("2027-01-13", "10:00"));
    expect(approvalPayBy(now, 3, "2027-01-12")).toEqual(at("2027-01-12", "00:00"));
    expect(approvalPayBy(now, 3, "2027-01-10")?.toISOString()).toBe(new Date("2027-01-10T23:59:59+05:30").toISOString());
    expect(approvalPayBy(at("2027-01-09", "23:30"), 3, "2027-01-10")?.toISOString()).toBe(new Date("2027-01-10T23:59:59+05:30").toISOString());
    expect(approvalPayBy(now, 3, "2027-01-09")).toBeNull();
  });

  it("bank details: none filled in means none shown; the email lists only what's filled in", () => {
    expect(bankDetailsOf(NOBANK)).toBeNull();
    expect(bankDetailsOf({ ...NOBANK, venueBankName: "  " })).toBeNull();
    const d = bankDetailsOf({ ...NOBANK, venueBankAccountName: "ACDRI", venueBankAccountNo: "1234567890", venueBankIfsc: "MAHB0001234" });
    expect(bankDetailsText(d)).toBe("Account name: ACDRI\nAccount number: 1234567890\nIFSC: MAHB0001234");
    expect(bankDetailsText(null)).toBe("Please call us for the bank details.");
  });

  it("online payments for hall bookings can be switched on only once there is a gateway: ACDRI's Razorpay keys (live or test) or the demo's simulated one", () => {
    expect(mayTurnOnOnlinePayments("off")).toBe(false);
    expect(mayTurnOnOnlinePayments("test")).toBe(true);
    expect(mayTurnOnOnlinePayments("live")).toBe(true);
    expect(mayTurnOnOnlinePayments("simulated")).toBe(true);
  });

  it("the settings form checks the IFSC, UPI ID and account number, and allows them empty", () => {
    const base = { venueOnlinePayments: false, venueRequestHoldDays: 3, venueBankAccountName: "", venueBankName: "", venueBankBranch: "", venueBankAccountNo: "", venueBankIfsc: "", venueUpiId: "" };
    expect(venuePaymentsSchema.safeParse(base).success).toBe(true);
    expect(venuePaymentsSchema.parse({ ...base, venueBankIfsc: "mahb0001234" }).venueBankIfsc).toBe("MAHB0001234");
    const msg = (o: object) => venuePaymentsSchema.safeParse({ ...base, ...o }).error?.issues[0]?.message;
    expect(msg({ venueBankIfsc: "MAHB1234" })).toContain("IFSC");
    expect(msg({ venueUpiId: "nobank" })).toContain("UPI");
    expect(msg({ venueBankAccountNo: "12AB" })).toContain("digits");
    expect(msg({ venueRequestHoldDays: 0 })).toContain("at least 1 day");
  });
});
