import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { isRequestStatus, nextStatuses, requestCounts, requestNo, STARTING_REQUEST_CATEGORIES, STATUS_LABEL } from "./requests";

describe("Admin maintenance requests: the pure rules", () => {
  it("knows the four statuses and says them in plain words", () => {
    for (const s of ["OPEN", "IN_PROGRESS", "DONE", "CANCELLED"]) expect(isRequestStatus(s)).toBe(true);
    for (const s of ["", "open", "CLOSED", null, 3]) expect(isRequestStatus(s)).toBe(false);
    expect(STATUS_LABEL).toEqual({ OPEN: "Open", IN_PROGRESS: "In progress", DONE: "Done", CANCELLED: "Cancelled" });
  });

  it("an open request can start, finish or be cancelled; one in progress can finish or be cancelled; Done and Cancelled are final", () => {
    expect(nextStatuses("OPEN")).toEqual(["IN_PROGRESS", "DONE", "CANCELLED"]);
    expect(nextStatuses("IN_PROGRESS")).toEqual(["DONE", "CANCELLED"]);
    expect(nextStatuses("DONE")).toEqual([]);
    expect(nextStatuses("CANCELLED")).toEqual([]);
  });

  it("the number people quote has four digits", () => {
    expect(requestNo(1)).toBe("ADM-0001");
    expect(requestNo(12)).toBe("ADM-0012");
    expect(requestNo(12345)).toBe("ADM-12345");
  });

  it("the starting categories are the same in the code and in the SQL file", () => {
    const sqlText = readFileSync("db/manual/2026-12-admin-requests.sql", "utf8");
    const inSql = [...sqlText.matchAll(/^\s*\('CATEGORY', '([^']+)'\)/gm)].map((m) => m[1]);
    expect(inSql).toEqual([...STARTING_REQUEST_CATEGORIES]);
  });

  it("counts each status, and ignores anything else", () => {
    expect(requestCounts(["OPEN", "OPEN", "IN_PROGRESS", "DONE", "CANCELLED", "CANCELLED", "x"])).toEqual({ open: 2, inProgress: 1, done: 1, cancelled: 2 });
    expect(requestCounts([])).toEqual({ open: 0, inProgress: 0, done: 0, cancelled: 0 });
  });
});
