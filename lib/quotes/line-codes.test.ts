import { describe, expect, it } from "vitest";
import { lineCode, startingCode } from "./line-codes";

describe("HSN / SAC on a quotation's lines", () => {
  it("a line shows its facility's code, else the quotation's", () => {
    expect([lineCode("39269099", "998346"), lineCode("", "998346"), lineCode(undefined, " 998346 ")]).toEqual(["39269099", "998346", "998346"]);
  });
  it("a new quotation starts with the code all its facilities share, else the usual one", () => {
    expect(startingCode(["39269099", "39269099"], "998346")).toBe("39269099");
    expect(startingCode(["39269099", "998346"], "998346")).toBe("998346");
    expect(startingCode(["39269099", ""], "998346")).toBe("998346");
    expect(startingCode([""], "998346")).toBe("998346");
    expect(startingCode([], "998346")).toBe("998346");
  });
});
