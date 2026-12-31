import { describe, expect, it } from "vitest";
import { codeOfLine, missingCodeProblem, printedCodes, readCode, startingCode } from "./line-codes";

describe("HSN / SAC on a quotation's lines", () => {
  it("a listed facility gives its code, or needs one typed; it never takes the quotation's. Other lines use the quotation's", () => {
    expect([codeOfLine("39269099", "1234"), codeOfLine("", "84661010"), codeOfLine("", ""), codeOfLine("", "abc"), codeOfLine(undefined, "1234")]).toEqual(["39269099", "84661010", "", "", null]);
  });
  it("reads only 4 to 8 digits", () => {
    expect([readCode(" 3926 9099 "), readCode(""), readCode(null), readCode("0x10"), readCode("123"), readCode("123456789")]).toEqual(["39269099", "", "", null, null, null]);
  });
  it("a new quotation starts with the code its facilities share, else the usual one", () => {
    expect(startingCode(["39269099", "39269099", null], "998346")).toBe("39269099");
    for (const l of [["39269099", "998346"], ["39269099", ""], [""], [null], []]) expect(startingCode(l, "998346")).toBe("998346");
  });
  it("prints each code once, and never the usual code for a line that still needs its own", () => {
    expect(printedCodes([{ hsnSac: "39269099" }, { hsnSac: "39269099" }], "998346")).toBe("39269099");
    expect(printedCodes([{ hsnSac: "39269099" }, { hsnSac: "40169990" }], "998346")).toBe("39269099, 40169990");
    expect(printedCodes([{ hsnSac: "" }], "998346")).toBe("");
    expect(printedCodes([{ hsnSac: "39269099" }, { hsnSac: null }], "998346")).toBe("39269099, 998346");
    expect(printedCodes([{}], "998346")).toBe("998346"); // saved before the lines had codes
  });
  it("names the line without a code", () => {
    expect(missingCodeProblem([{ hsnSac: "998346", description: "A" }, { hsnSac: "", description: "Demo bracket" }], "A sales order")).toBe("Line 2 (Demo bracket): HSN/SAC code needed. Please type the code on the line. A sales order needs it on every line.");
    expect(missingCodeProblem([{ hsnSac: "998346", description: "A" }], "A sales order")).toBeNull();
  });
});
