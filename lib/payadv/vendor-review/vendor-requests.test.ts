import { describe, expect, it } from "vitest";
import {
  DUPLICATE_WARNING_THRESHOLD,
  VENDOR_REQUEST_MESSAGES,
  approvedBlockedByStatus,
  clientIpFrom,
  findPossibleDuplicateVendors,
  formatRupees,
  isDetachedRequest,
  isMsmeFromStatus,
  msmeBlobPathname,
  msmeContentType,
  msmeStatusLabel,
  needsMsmeFollowUp,
  trimmedOrNull,
  vendorRequestState,
} from "./vendor-requests";

const vendors = [
  { id: "1", companyName: "Acme Industries Pvt Ltd" },
  { id: "2", companyName: "ACME INDUSTRIES LLP-CR" },
  { id: "3", companyName: "Zenith Traders" },
];

describe("findPossibleDuplicateVendors (the lenient, warning-only check before approving)", () => {
  it("lists the vendors at or above the 80% bar, best first, and leaves the rest out", () => {
    const found = findPossibleDuplicateVendors("Acme Industries", vendors);
    expect(found.map((f) => f.vendor.id)).toEqual(["1", "2"]);
    expect(found.every((f) => f.score >= DUPLICATE_WARNING_THRESHOLD)).toBe(true);
    expect(found[0].score).toBe(1);
  });

  it("finds a small typo, but not an unrelated name", () => {
    expect(findPossibleDuplicateVendors("Zenith Trader", vendors).map((f) => f.vendor.id)).toEqual(["3"]);
    expect(findPossibleDuplicateVendors("Completely Different Name", vendors)).toEqual([]);
  });

  it("takes another bar, and never fails on no vendors or an empty name", () => {
    expect(findPossibleDuplicateVendors("Zenith", vendors, 0.4).map((f) => f.vendor.id)).toContain("3");
    expect(findPossibleDuplicateVendors("Acme", [])).toEqual([]);
    expect(findPossibleDuplicateVendors("   ", vendors)).toEqual([]);
  });
});

describe("the state of a vendor request", () => {
  const at = new Date("2026-12-01T10:00:00Z");
  it("is Approved when approved (even if it was also sent back), Sent Back, or Pending", () => {
    expect(vendorRequestState({ approvedAt: at, sentBackAt: null })).toBe("Approved");
    expect(vendorRequestState({ approvedAt: at, sentBackAt: at })).toBe("Approved");
    expect(vendorRequestState({ approvedAt: null, sentBackAt: at })).toBe("Sent Back");
    expect(vendorRequestState({ approvedAt: null, sentBackAt: null })).toBe("Pending");
  });

  it("is detached only while pending and the Payment Advice points at another request (or at none)", () => {
    const pending = { id: "r1", approvedAt: null, sentBackAt: null };
    expect(isDetachedRequest(pending, "r1")).toBe(false);
    expect(isDetachedRequest(pending, "r2")).toBe(true);
    expect(isDetachedRequest(pending, null)).toBe(true);
    expect(isDetachedRequest({ ...pending, approvedAt: at }, null)).toBe(false);
    expect(isDetachedRequest({ ...pending, sentBackAt: at }, "r2")).toBe(false);
  });

  it("needs an MSME follow-up only while pending with no document on file", () => {
    expect(needsMsmeFollowUp({ approvedAt: null, sentBackAt: null }, false)).toBe(true);
    expect(needsMsmeFollowUp({ approvedAt: null, sentBackAt: null }, true)).toBe(false);
    expect(needsMsmeFollowUp({ approvedAt: at, sentBackAt: null }, false)).toBe(false);
  });
});

describe("MSME status", () => {
  it("has the original's labels; an empty or unknown status reads Not Sure", () => {
    expect(["MICRO", "SMALL", "MEDIUM", "NOT_REGISTERED", "UNKNOWN"].map(msmeStatusLabel)).toEqual(["Micro", "Small", "Medium", "Not Registered", "Not Sure"]);
    expect(msmeStatusLabel(null)).toBe("Not Sure");
    expect(msmeStatusLabel("SOMETHING_ELSE")).toBe("Not Sure");
  });

  it("makes a vendor an MSME only for micro, small and medium", () => {
    expect(["MICRO", "SMALL", "MEDIUM"].every(isMsmeFromStatus)).toBe(true);
    expect([null, undefined, "", "NOT_REGISTERED", "UNKNOWN"].some(isMsmeFromStatus)).toBe(false);
  });
});

describe("small helpers", () => {
  it("trimmedOrNull", () => {
    expect(trimmedOrNull("  x ")).toBe("x");
    expect(trimmedOrNull("   ")).toBeNull();
    expect(trimmedOrNull(null)).toBeNull();
    expect(trimmedOrNull(undefined)).toBeNull();
  });

  it("formats rupees with Indian digit grouping and two decimals", () => {
    expect(formatRupees("1234567.5")).toBe("₹ 12,34,567.50");
    expect(formatRupees(0)).toBe("₹ 0.00");
  });

  it("takes the sender's address from the first x-forwarded-for entry", () => {
    expect(clientIpFrom("203.0.113.10, 10.0.0.1")).toBe("203.0.113.10");
    expect(clientIpFrom("")).toBeNull();
    expect(clientIpFrom(null)).toBeNull();
  });
});

describe("the MSME document's location", () => {
  const org = "11111111-1111-4111-8111-111111111111";
  const other = "22222222-2222-4222-8222-222222222222";

  it("reads a storage address or a path, only inside the organisation's own folder", () => {
    expect(msmeBlobPathname(org, `pa/${org}/pending-uploads/a-b.pdf`)).toBe(`pa/${org}/pending-uploads/a-b.pdf`);
    expect(msmeBlobPathname(org, `/pa/${org}/x.pdf`)).toBe(`pa/${org}/x.pdf`);
    expect(msmeBlobPathname(org, `https://store.private.blob.vercel-storage.com/pa/${org}/pending-uploads/msme%20doc.pdf`)).toBe(`pa/${org}/pending-uploads/msme doc.pdf`);
  });

  it("refuses another organisation's folder, other folders, traversal and nonsense", () => {
    expect(msmeBlobPathname(org, `pa/${other}/x.pdf`)).toBeNull();
    expect(msmeBlobPathname(org, `https://store.private.blob.vercel-storage.com/pa/${other}/x.pdf`)).toBeNull();
    expect(msmeBlobPathname(org, "local/po/x.pdf")).toBeNull();
    expect(msmeBlobPathname(org, `pa/${org}/../${other}/x.pdf`)).toBeNull();
    expect(msmeBlobPathname(org, `pa/${org}`)).toBeNull();
    expect(msmeBlobPathname(org, "")).toBeNull();
    expect(msmeBlobPathname(org, null)).toBeNull();
    expect(msmeBlobPathname(org, "http://")).toBeNull();
  });

  it("serves JPEG and PNG by their extension and anything else as a PDF (the original's rule)", () => {
    expect(msmeContentType("https://x/y/doc.JPG")).toBe("image/jpeg");
    expect(msmeContentType("https://x/y/doc.jpeg?x=1")).toBe("image/jpeg");
    expect(msmeContentType("https://x/y/doc.png")).toBe("image/png");
    expect(msmeContentType("https://x/y/doc.pdf")).toBe("application/pdf");
    expect(msmeContentType("https://x/y/doc")).toBe("application/pdf");
  });
});

describe("the original's words", () => {
  it("are kept as written", () => {
    expect(VENDOR_REQUEST_MESSAGES.requestNotFound).toBe("Vendor request not found.");
    expect(VENDOR_REQUEST_MESSAGES.alreadyApproved).toBe("Already approved.");
    expect(VENDOR_REQUEST_MESSAGES.sentBackMustResubmit).toBe("This request was sent back - it must be resubmitted first.");
    expect(VENDOR_REQUEST_MESSAGES.exactDuplicate).toContain("A vendor with this exact name already exists.");
    expect(VENDOR_REQUEST_MESSAGES.exactDuplicate).toContain("Historical Review tab on Vendor Addition Requests");
    expect(VENDOR_REQUEST_MESSAGES.alreadyLinked).toBe("This submission is already linked to a vendor.");
    expect(VENDOR_REQUEST_MESSAGES.sameNameExists).toBe("A vendor with this name already exists. Link to the existing vendor instead.");
    expect(VENDOR_REQUEST_MESSAGES.noMsmeConfirm).toBe("This vendor has no MSME document attached. Approve anyway?");
    expect(approvedBlockedByStatus("Payment Advice")).toBe("An approved Payment Advice cannot be sent back.");
  });
});
