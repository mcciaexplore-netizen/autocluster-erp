import { describe, expect, it } from "vitest";
import { buildGrants, can } from "@/lib/auth/can";
import { isScoped } from "@/lib/auth/permissions";
import { overrideFrom } from "@/lib/invoicing-access";
import { AUTHORITY_LEVELS } from "@/lib/org/authority-levels";

const level = (no: number) => AUTHORITY_LEVELS.find((l) => l.no === no)!;
const who = (no: number, depts: string[] | "all") => ({ grants: buildGrants([{ scopeOwnDepartments: level(no).scopeOwnDepartments, permissions: level(no).permissions }], depts === "all" ? { allDepartments: true, departments: [] } : { allDepartments: false, departments: depts }) });

describe("who may do what in Invoicing", () => {
  it("viewing, making a sales order, raising an invoice and cancelling are rights for a department; the rest are not", () => {
    // Viewing is for a department too since Pratik's answers: a head of department or an Assistant Manager sees only their own departments' invoices.
    for (const p of ["invoicing.view", "invoicing.so", "invoicing.raise", "invoicing.cancel"] as const) expect(isScoped(p), p).toBe(true);
    for (const p of ["invoicing.notes", "invoicing.einvoice", "invoicing.payments", "invoicing.settings", "invoicing.override"] as const) expect(isScoped(p), p).toBe(false);
  });

  it("Customer Support (Level 1) sees invoices everywhere (it sends them with the test reports); the Assistant Manager (Level 5) sees their own department's only; neither changes anything", () => {
    const support = who(1, "all");
    const asst = who(5, ["ENV"]);
    for (const dept of ["ENV", "PPF"]) expect(can(support, "invoicing.view", { dept }), `Level 1 ${dept}`).toBe(true);
    expect(can(asst, "invoicing.view", { dept: "ENV" })).toBe(true);
    expect(can(asst, "invoicing.view", { dept: "PPF" })).toBe(false);
    for (const p of ["invoicing.so", "invoicing.raise", "invoicing.notes", "invoicing.einvoice", "invoicing.payments", "invoicing.settings", "invoicing.override"] as const) {
      expect(can(support, p, { dept: "ENV" }), `Level 1 ${p}`).toBe(false);
      expect(can(asst, p, { dept: "ENV" }), `Level 5 ${p}`).toBe(false);
    }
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
    expect(can(rita, "invoicing.override")).toBe(false); // Level 3 cannot go past a PO balance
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
    for (const p of ["invoicing.raise", "invoicing.einvoice", "invoicing.notes", "invoicing.payments", "invoicing.settings", "invoicing.cancel", "invoicing.override"] as const) expect(can(fiona, p, isScoped(p) ? { dept: "PPF" } : undefined), p).toBe(true);
    expect(can(fiona, "invoicing.so")).toBe(false);
  });

  it("going past a limit needs invoicing.override and a reason: Finance may, Level 3 and the head of department are refused in plain words", () => {
    const fiona = who(11, ["ENV"]) as never;
    const rita = who(3, ["ENV"]) as never;
    const hema = who(4, ["ENV"]) as never;
    expect(overrideFrom(fiona, "The customer agreed to the extra work by email")).toEqual({ reason: "The customer agreed to the extra work by email" });
    expect(overrideFrom(fiona, "")).toBeNull(); // no reason typed: no override asked for
    expect(overrideFrom(fiona, "   ")).toBeNull();
    expect(() => overrideFrom(fiona, "no")).toThrow(/at least 5 letters/); // a reason is a real reason
    expect(() => overrideFrom(rita, "The customer agreed to the extra work by email")).toThrow(/permission/i);
    expect(() => overrideFrom(hema, "The customer agreed to the extra work by email")).toThrow(/permission/i);
    expect(overrideFrom(rita, undefined)).toBeNull(); // asking for nothing is allowed for everybody
  });

  it("nobody signed in can do nothing", () => {
    expect(can(null, "invoicing.view")).toBe(false);
    expect(can(null, "invoicing.so", { dept: "ENV" })).toBe(false);
  });
});
