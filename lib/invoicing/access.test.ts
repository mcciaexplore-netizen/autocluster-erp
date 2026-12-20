import { describe, expect, it } from "vitest";
import { buildGrants, can } from "@/lib/auth/can";
import { isScoped } from "@/lib/auth/permissions";
import { AUTHORITY_LEVELS } from "@/lib/org/authority-levels";

const level = (no: number) => AUTHORITY_LEVELS.find((l) => l.no === no)!;
const who = (no: number, depts: string[] | "all") => ({ grants: buildGrants([{ scopeOwnDepartments: level(no).scopeOwnDepartments, permissions: level(no).permissions }], depts === "all" ? { allDepartments: true, departments: [] } : { allDepartments: false, departments: depts }) });

describe("who may do what in Invoicing", () => {
  it("making a sales order, raising an invoice and cancelling are rights for a department; viewing is not", () => {
    for (const p of ["invoicing.so", "invoicing.raise", "invoicing.cancel"] as const) expect(isScoped(p), p).toBe(true);
    for (const p of ["invoicing.view", "invoicing.notes", "invoicing.einvoice", "invoicing.payments", "invoicing.settings"] as const) expect(isScoped(p), p).toBe(false);
  });

  it("Level 3 (ERP / Sales Order) makes sales orders and raises invoices for every department", () => {
    const rita = who(3, ["ENV"]);
    for (const dept of ["ENV", "PPF", "RPT"]) {
      expect(can(rita, "invoicing.so", { dept }), dept).toBe(true);
      expect(can(rita, "invoicing.raise", { dept }), dept).toBe(true);
    }
    expect(can(rita, "invoicing.einvoice")).toBe(false);
    expect(can(rita, "invoicing.payments")).toBe(false);
    expect(can(rita, "invoicing.settings")).toBe(false);
  });

  it("a head of department may ask to cancel in their own department only, and cannot make or raise anything", () => {
    const hema = who(4, ["ENV"]);
    expect(can(hema, "invoicing.cancel", { dept: "ENV" })).toBe(true);
    expect(can(hema, "invoicing.cancel", { dept: "PPF" })).toBe(false);
    expect(can(hema, "invoicing.so")).toBe(false);
    expect(can(hema, "invoicing.raise")).toBe(false);
    expect(can(hema, "invoicing.view")).toBe(true);
  });

  it("Finance (Level 11) raises, types in the e-invoice details, records payments and sets Invoicing up, but does not make sales orders", () => {
    const fiona = who(11, ["ENV"]);
    for (const p of ["invoicing.raise", "invoicing.einvoice", "invoicing.notes", "invoicing.payments", "invoicing.settings", "invoicing.cancel"] as const) expect(can(fiona, p, isScoped(p) ? { dept: "PPF" } : undefined), p).toBe(true);
    expect(can(fiona, "invoicing.so")).toBe(false);
  });

  it("nobody signed in can do nothing", () => {
    expect(can(null, "invoicing.view")).toBe(false);
    expect(can(null, "invoicing.so", { dept: "ENV" })).toBe(false);
  });
});
