import { describe, expect, it } from "vitest";
import { acceptBlock } from "./revision-open";

describe("why a quotation cannot be marked accepted yet", () => {
  const r = (kind: string, status: string) => ({ kind, status, label: "R2" });
  it("names the revision that waits for approval, or for the head to ask", () => {
    expect(acceptBlock([r("REVISION", "WAITING")])).toMatch(/Revision R2 is waiting for approval/);
    expect(acceptBlock([r("AMENDMENT", "TO_ASK")])).toMatch(/approved or refused/);
  });
  it("nothing once it is decided or withdrawn, and never for a supplementary quotation", () => {
    for (const s of ["APPLIED", "REJECTED", "CANCELLED"]) expect(acceptBlock([r("REVISION", s)])).toBeNull();
    expect(acceptBlock([r("SUPPLEMENTARY", "WAITING")])).toBeNull();
    expect(acceptBlock([])).toBeNull();
  });
});
