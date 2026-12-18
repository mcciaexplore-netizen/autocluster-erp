import { describe, expect, it } from "vitest";
import { checkMealsAddress } from "./meals-url";

describe("meals: the meal app's addresses", () => {
  it("accepts empty (not set) and https addresses", () => {
    expect(checkMealsAddress("  ", "admin address")).toEqual({ ok: true, value: null });
    expect(checkMealsAddress("https://meals.example.com/admin", "admin address")).toEqual({ ok: true, value: "https://meals.example.com/admin" });
  });
  it("refuses anything that isn't a proper https address", () => {
    for (const bad of ["http://meals.example.com", "meals.example.com", "javascript:alert(1)", "https://localhost", "https://user:pw@meals.example.com"]) {
      expect(checkMealsAddress(bad, "admin address").ok, bad).toBe(false);
    }
  });
});
