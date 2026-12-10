import { describe, expect, it } from "vitest";
import { authoritiesNamed, normalizeAuthorityName, resolveAuthorityByName } from "./authority-name";

const list = [
  { id: "1", name: "RAJNIKANT  GAIKWAD" },
  { id: "2", name: "Aniruddha Brahma" },
  { id: "3", name: "Dup Name" },
  { id: "4", name: "dup  name" },
];

describe("authority names", () => {
  it("lower-cases, trims and collapses spaces", () => {
    expect(normalizeAuthorityName("  Aniruddha   BRAHMA ")).toBe("aniruddha brahma");
    expect(normalizeAuthorityName(null)).toBe("");
    expect(normalizeAuthorityName(undefined)).toBe("");
  });

  it("matches ignoring case and extra spaces (the original's double-space names)", () => {
    expect(resolveAuthorityByName(list, "rajnikant gaikwad")?.id).toBe("1");
    expect(resolveAuthorityByName(list, "  ANIRUDDHA brahma  ")?.id).toBe("2");
  });

  it("matches nothing for empty or unknown text", () => {
    expect(authoritiesNamed(list, "")).toEqual([]);
    expect(authoritiesNamed(list, "   ")).toEqual([]);
    expect(resolveAuthorityByName(list, "Somebody Else")).toBeNull();
    expect(resolveAuthorityByName(list, "Aniruddha")).toBeNull();
  });

  it("does not guess between two authorities with the same name", () => {
    expect(authoritiesNamed(list, "dup name").map((a) => a.id)).toEqual(["3", "4"]);
    expect(resolveAuthorityByName(list, "dup name")).toBeNull();
  });
});
