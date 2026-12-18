/**
 * "Give ERP access to the people in HR Studio": who gets a sign-in, who becomes a name-only ERP person, who is left alone or skipped, and the
 * password list. Pure rules (lib/hr-link/access-rules.ts). Run: npx vitest run --project unit lib/hr-link/access-rules
 */
import { describe, expect, it } from "vitest";
import { cleanMobile, credentialsCsv, planAccess, type AccessEmployee, type ErpPeopleSnapshot } from "./access-rules";

const emp = (id: string, name: string, email = "", extra: Partial<AccessEmployee> = {}): AccessEmployee => ({ id, name, email, phone: "", status: "Active", ...extra });
const none: ErpPeopleSnapshot = { logins: [], team: [], emailsInUse: new Set() };
const kinds = (employees: AccessEmployee[], erp: ErpPeopleSnapshot = none) => {
  const p = planAccess(employees, erp);
  return { create: p.create.map((c) => `${c.name}:${c.kind}`), skipped: p.skipped.map((s) => `${s.name}:${s.reason}`), already: p.alreadyThere };
};

describe("hr-link access: mobile numbers", () => {
  it("keeps a 10-digit mobile (a leading 91 or spaces are dropped) and leaves out anything else", () => {
    expect(cleanMobile("98220 12345")).toBe("9822012345");
    expect(cleanMobile("+91 98220-12345")).toBe("9822012345");
    expect(cleanMobile("020 2765 1234")).toBeNull(); // a landline
    expect(cleanMobile("12345")).toBeNull();
    expect(cleanMobile("")).toBeNull();
    expect(cleanMobile(undefined)).toBeNull();
  });
});

describe("hr-link access: who gets what", () => {
  it("an email of their own makes a sign-in (lower-cased, mobile kept); no email makes a name-only person", () => {
    const plan = planAccess([emp("1", "Asha Kulkarni", " Asha@Example.com ", { phone: "98220 12345" }), emp("2", "Ravi Patil", "")], none);
    expect(plan.create).toEqual([
      { employeeId: "1", name: "Asha Kulkarni", email: "asha@example.com", mobile: "9822012345", kind: "signin" },
      { employeeId: "2", name: "Ravi Patil", email: null, mobile: null, kind: "name-only" },
    ]);
    expect(plan.alreadyThere).toBe(0);
  });

  it("an email that is not an address is not used: the person is name-only, not refused", () => {
    expect(kinds([emp("1", "Asha Kulkarni", "not an email")]).create).toEqual(["Asha Kulkarni:name-only"]);
  });

  it("a person who already has an ERP login or team member is left alone (same email in another case, or a name only one person has)", () => {
    const erp: ErpPeopleSnapshot = {
      logins: [{ id: "u1", name: "Asha K.", email: "asha@example.com", teamMemberId: "t1", active: true }],
      team: [
        { id: "t1", name: "Asha K.", email: "asha@example.com" },
        { id: "t2", name: "Meera Joshi", email: "" },
      ],
      emailsInUse: new Set(["asha@example.com"]),
    };
    const r = kinds([emp("1", "Asha Kulkarni", "ASHA@example.com"), emp("2", "Meera  Joshi"), emp("3", "New Person", "new@example.com")], erp);
    expect(r.already).toBe(2);
    expect(r.create).toEqual(["New Person:signin"]);
    expect(r.skipped).toEqual([]);
  });

  it("people who are not Active in HR Studio get nothing", () => {
    const r = kinds([emp("1", "Gone Person", "gone@example.com", { status: "Resigned" }), emp("2", "No Status", "", { status: "" })]);
    expect(r.create).toEqual([]);
    expect(r.skipped).toEqual(["Gone Person:inactive", "No Status:inactive"]);
  });

  it("a name that exists in ERP but could not be matched safely (two of them), or that two employees share, is skipped, never doubled", () => {
    const erp: ErpPeopleSnapshot = { logins: [], team: [{ id: "t1", name: "Ravi Patil", email: "" }, { id: "t2", name: "ravi patil", email: "" }], emailsInUse: new Set() };
    expect(kinds([emp("1", "Ravi Patil", "ravi@example.com")], erp).skipped).toEqual(["Ravi Patil:name-in-use"]);
    const same = kinds([emp("1", "Sunil Rao"), emp("2", "Sunil  Rao")]);
    expect(same.create).toEqual(["Sunil Rao:name-only"]);
    expect(same.skipped).toEqual(["Sunil Rao:name-in-use"]);
  });

  it("an email someone in ERP already uses (without a matching person) or another employee already has is skipped", () => {
    const erp: ErpPeopleSnapshot = { logins: [], team: [], emailsInUse: new Set(["taken@example.com"]) };
    const r = kinds([emp("1", "First One", "taken@example.com"), emp("2", "Second One", "dup@example.com"), emp("3", "Third One", "DUP@example.com")], erp);
    expect(r.create).toEqual(["Second One:signin"]);
    expect(r.skipped).toEqual(["First One:email-in-use", "Third One:duplicate-email"]);
  });

  it("running the plan again after everyone was made finds nothing left to do", () => {
    const first = planAccess([emp("1", "Asha Kulkarni", "asha@example.com"), emp("2", "Ravi Patil")], none);
    const erp: ErpPeopleSnapshot = {
      logins: [
        { id: "u1", name: "Asha Kulkarni", email: "asha@example.com", teamMemberId: "t1", active: true },
        { id: "u2", name: "Ravi Patil", email: "", teamMemberId: "t2", active: false },
      ],
      team: [
        { id: "t1", name: "Asha Kulkarni", email: "asha@example.com" },
        { id: "t2", name: "Ravi Patil", email: "" },
      ],
      emailsInUse: new Set(["asha@example.com"]),
    };
    expect(first.create).toHaveLength(2);
    const second = planAccess([emp("1", "Asha Kulkarni", "asha@example.com"), emp("2", "Ravi Patil")], erp);
    expect(second.create).toEqual([]);
    expect(second.alreadyThere).toBe(2);
  });
});

describe("hr-link access: the password list", () => {
  it("is CSV with a header, quotes cells that need it and stops a spreadsheet from running a formula", () => {
    const csv = credentialsCsv([
      { name: 'Asha "AK" Kulkarni', email: "asha@example.com", role: "Staff", tempPassword: "Mango-Delta-River-Cedar-42" },
      { name: "Patil, Ravi", email: "ravi@example.com", role: "Staff", tempPassword: "=1+1" },
    ]);
    expect(csv).toBe(
      'Name,Sign-in email,Temporary password,Role\r\n"Asha ""AK"" Kulkarni",asha@example.com,Mango-Delta-River-Cedar-42,Staff\r\n"Patil, Ravi",ravi@example.com,\'=1+1,Staff\r\n',
    );
  });
});
