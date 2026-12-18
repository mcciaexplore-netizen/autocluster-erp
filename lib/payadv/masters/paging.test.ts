import { describe, expect, it } from "vitest";
import { likeContains, pageHref, pageNumber, vendorPageHref } from "./paging";

describe("vendorPageHref (ported from the original)", () => {
  it("links to the requested vendor page", () => {
    expect(vendorPageHref(2, "")).toBe("/payment-desk/vendors?page=2");
  });
  it("preserves and safely encodes the vendor search", () => {
    expect(vendorPageHref(3, "  A & B  ")).toBe("/payment-desk/vendors?q=A+%26+B&page=3");
  });
  it("never produces a page below one", () => {
    expect(vendorPageHref(0, "vendor")).toBe("/payment-desk/vendors?q=vendor&page=1");
  });
  it("keeps the status filter", () => {
    expect(vendorPageHref(2, "x", "active")).toBe("/payment-desk/vendors?q=x&status=active&page=2");
  });
});

describe("pageNumber", () => {
  it("makes any junk a sensible page", () => {
    expect(pageNumber(undefined)).toBe(1);
    expect(pageNumber("abc")).toBe(1);
    expect(pageNumber("0")).toBe(1);
    expect(pageNumber("-3")).toBe(1);
    expect(pageNumber("2.7")).toBe(2);
    expect(pageNumber(["4", "5"])).toBe(4);
  });
});

describe("pageHref / likeContains", () => {
  it("leaves empty filters out", () => expect(pageHref("/x", { q: " ", department: "d1" }, 2)).toBe("/x?department=d1&page=2"));
  it("searches for % and _ literally", () => expect(likeContains(" 50%_off\\ ")).toBe("%50\\%\\_off\\\\%"));
});
