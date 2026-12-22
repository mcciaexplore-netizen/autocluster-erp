import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Issue #76: a company name with no spaces ran out of its card on the Customer list and made the page scroll sideways (2,658 px on a laptop).
 * Measured in Chrome with a 190-letter name: page width 2,080 px on a 1,440 px laptop and 1,824 px on a 390 px phone before; 1,425 and 390 after.
 * Same rule as #38 (the enquiry page): the box may shrink (min-w-0) and long words break anywhere (wrap-anywhere).
 */
describe("Issue #76: the Customer list wraps long names inside their cards", () => {
  const src = readFileSync("components/crm/customer-list-view.tsx", "utf8");

  it("the page, the list and each company card may shrink, and the company name breaks anywhere", () => {
    expect(src).toMatch(/<div className="flex min-w-0 flex-col gap-4 wrap-anywhere">/);
    expect(src).toMatch(/<ul className="flex min-w-0 flex-col gap-3" aria-label="Companies">/);
    expect(src).toMatch(/<li key=\{c\.id\} className="min-w-0 rounded-2xl border bg-card p-4">/);
    expect(src).toMatch(/<h2 className="text-lg font-semibold wrap-anywhere">\{c\.name\}<\/h2>/);
  });

  it("each contact person's box may shrink too, so a long contact name or designation wraps as well", () => {
    expect(src).toMatch(/<li key=\{k\.id\} className="min-w-0 rounded-xl bg-secondary\/50 p-3">/);
  });
});
