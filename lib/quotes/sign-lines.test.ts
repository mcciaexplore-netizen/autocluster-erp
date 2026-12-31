import { describe, expect, it } from "vitest";
import { approverSigns, signoffMode } from "./sign-lines";

const lines = [{ position: 1, label: "Created by" }, { position: 2, label: "Checked by" }, { position: 3, label: "Approved by" }];
const step = (requestId: string, stage: string, action: string, userId: string | null) => ({ requestId, stage, action, userId });
const name = (id: string) => ({ a: "Demo AGM", h: "Demo HOD", m: "Demo MD" })[id] ?? "";

describe("the quotation's sign-off lines with the actual approvers", () => {
  it("no approval: only the maker is printed", () => {
    expect(approverSigns(lines, "Demo Maker", null, [step("r1", "FIRST", "APPROVE", "a")], name)).toEqual([{ label: "Created by", name: "Demo Maker", signature: null }]);
  });
  it("first approval is Checked by, final approval is Approved by; raising, refusing and other requests do not count", () => {
    const steps = [step("r1", "RAISED", "RAISE", "h"), step("r0", "FINAL", "APPROVE", "h"), step("r1", "FIRST", "APPROVE", "a"), step("r1", "FINAL", "REJECT", "h"), step("r1", "FINAL", "APPROVE", "m")];
    expect(approverSigns(lines, "Demo Maker", "r1", steps, name).map((l) => `${l.label}: ${l.name}`)).toEqual(["Created by: Demo Maker", "Checked by: Demo AGM", "Approved by: Demo MD"]);
  });
  it("a request with only a final approval has no Checked by; two approvers of one step are both printed", () => {
    expect(approverSigns(lines, "X", "r1", [step("r1", "FINAL", "APPROVE", "m"), step("r1", "FINAL", "APPROVE", "a")], name).slice(1)).toEqual([{ label: "Approved by", name: "Demo MD / Demo AGM", signature: null }]);
  });
  it("anything but FIXED means the default, the actual approvers", () => {
    expect([signoffMode("FIXED"), signoffMode("APPROVERS"), signoffMode(""), signoffMode(null)]).toEqual(["FIXED", "APPROVERS", "APPROVERS", "APPROVERS"]);
  });
});
