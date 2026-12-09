import { describe, expect, it } from "vitest";
import { checkStaffRows, parseYesNo, type StaffImportLists, type StaffRawRow } from "./staff";

const lists: StaffImportLists = {
  departments: [
    { id: "d1", name: "Accounts", code: "ACC", isActive: true },
    { id: "d2", name: "Old Dept", code: null, isActive: false },
  ],
  branches: [{ id: "b1", name: "Head Office", code: null, isActive: true }],
  designations: [{ id: "g1", name: "Executive", isActive: true }],
  authorities: [
    { id: "a1", name: "Director", email: "director@example.org", isActive: true },
    { id: "a2", name: "Secretary", email: null, isActive: true },
    { id: "a3", name: "Retired", email: null, isActive: false },
  ],
  employees: [
    { id: "e1", fullName: "Ravi Deshmukh", email: "ravi@example.org", isActive: true, reportingManagerId: null },
    { id: "e2", fullName: "Meena Joshi", email: null, isActive: true, reportingManagerId: "e1" },
    { id: "e3", fullName: "Twin Name", email: "t1@example.org", isActive: true, reportingManagerId: null },
    { id: "e4", fullName: "Twin Name", email: "t2@example.org", isActive: true, reportingManagerId: null },
    { id: "e5", fullName: "Gone Person", email: null, isActive: false, reportingManagerId: null },
  ],
};

const check = (rows: StaffRawRow[]) => checkStaffRows(rows.map((raw, i) => ({ rowNo: i + 3, raw })), lists);
const problems = (rows: StaffRawRow[]) => check(rows).flatMap((r) => r.problems);

describe("checkStaffRows", () => {
  it("a good new row becomes an input with the ids resolved (names and codes both work)", () => {
    const [r] = check([{ fullName: "Asha  Kulkarni", email: "Asha@Example.org", department: "acc", branch: "head office", designation: "Executive", firstAuthority: "Director", secondAuthority: "Secretary", reportingManager: "Ravi Deshmukh", active: "Yes" }]);
    expect(r.problems).toEqual([]);
    expect(r.action).toBe("add");
    expect(r.input).toEqual({ rowNo: 3, existingId: null, fullName: "Asha Kulkarni", email: "asha@example.org", departmentId: "d1", branchId: "b1", designationId: "g1", manager: { employeeId: "e1" }, authorityIds: ["a1", "a2"], isActive: true });
  });

  it("unknown department / branch / designation / authority are reported, never created", () => {
    const p = problems([{ fullName: "A", department: "Nowhere", branch: "Moon Base", designation: "Wizard", firstAuthority: "Nobody" }]);
    expect(p).toHaveLength(4);
    expect(p[0]).toMatch(/^Row 3: department “Nowhere” isn't set up\. Use one of: Accounts\./);
    expect(p[1]).toMatch(/branch “Moon Base” isn't set up/);
    expect(p[2]).toMatch(/designation “Wizard” isn't set up/);
    expect(p[3]).toMatch(/recommending authority “Nobody” isn't set up/);
    expect(check([{ fullName: "A", department: "Nowhere" }])[0].input).toBeNull();
  });

  it("a switched-off department or authority is not accepted for a new choice", () => {
    expect(problems([{ fullName: "A", department: "Old Dept" }])[0]).toMatch(/switched off/);
    expect(problems([{ fullName: "A", firstAuthority: "Retired" }])[0]).toMatch(/switched off/);
  });

  it("authorities: a second needs a first, and they must differ", () => {
    expect(problems([{ fullName: "A", secondAuthority: "Director" }])[0]).toMatch(/needs a first one/);
    expect(problems([{ fullName: "A", firstAuthority: "Director", secondAuthority: "director" }])[0]).toMatch(/must be different/);
    expect(check([{ fullName: "A", firstAuthority: "director@example.org" }])[0].input?.authorityIds).toEqual(["a1"]);
  });

  it("a person already on the roster is updated, and blank cells are left out of the input", () => {
    const [r] = check([{ fullName: "ravi deshmukh", email: "RAVI@example.org", department: "Accounts" }]);
    expect(r.action).toBe("update");
    expect(r.input).toEqual({ rowNo: 3, existingId: "e1", fullName: "ravi deshmukh", email: "ravi@example.org", departmentId: "d1" });
    // no email in the row: matched by name
    expect(check([{ fullName: "Meena Joshi" }])[0]).toMatchObject({ action: "update", input: { existingId: "e2" } });
  });

  it("a name with no email that several people share can't be told apart", () => {
    expect(problems([{ fullName: "Twin Name" }])[0]).toMatch(/2 people on the roster are called “Twin Name”/);
    expect(check([{ fullName: "Twin Name", email: "t2@example.org" }])[0].input?.existingId).toBe("e4");
  });

  it("the same person twice in the file is a problem on the second row", () => {
    const p = problems([{ fullName: "Asha", email: "asha@example.org" }, { fullName: "Asha K", email: "ASHA@example.org" }]);
    expect(p).toEqual(["Row 4: “Asha K” is already on row 3. Each person should appear once."]);
  });

  it("checks name, email and Active", () => {
    const p = problems([{ email: "x@y.org" }, { fullName: "B", email: "not-an-email", active: "maybe" }]);
    expect(p[0]).toMatch(/full name is missing/);
    expect(p[1]).toMatch(/email “not-an-email” doesn't look right/);
    expect(p[2]).toMatch(/Active should be Yes or No/);
  });

  it("reporting manager: by name or email, from the roster or the file; unknown, ambiguous, self and inactive are reported", () => {
    const rows = check([
      { fullName: "Boss New" },
      { fullName: "Staff One", reportingManager: "Boss New" },
      { fullName: "Staff Two", reportingManager: "ravi@example.org" },
      { fullName: "Staff Three", reportingManager: "Nobody At All" },
      { fullName: "Staff Four", reportingManager: "Twin Name" },
      { fullName: "Staff Five", reportingManager: "Staff Five" },
      { fullName: "Staff Six", reportingManager: "Gone Person" },
    ]);
    expect(rows[1].input?.manager).toEqual({ rowNo: 3 });
    expect(rows[2].input?.manager).toEqual({ employeeId: "e1" });
    expect(rows[3].problems[0]).toMatch(/isn't on the roster or in this file/);
    expect(rows[4].problems[0]).toMatch(/more than one person is called “Twin Name”/);
    expect(rows[5].problems[0]).toMatch(/own reporting manager/);
    expect(rows[6].problems[0]).toMatch(/not active/);
  });

  it("people who would report to each other are reported (through the file and the roster)", () => {
    // roster: Meena -> Ravi. The file makes Ravi report to Meena.
    const p = problems([{ fullName: "Ravi Deshmukh", email: "ravi@example.org", reportingManager: "Meena Joshi" }]);
    expect(p[0]).toMatch(/report to each other/);
    const two = problems([{ fullName: "P One", reportingManager: "P Two" }, { fullName: "P Two", reportingManager: "P One" }]);
    expect(two.length).toBeGreaterThan(0);
  });
});

describe("parseYesNo", () => {
  it("understands the usual words", () => {
    expect(["Yes", "y", "TRUE", "1", "Active"].map(parseYesNo)).toEqual([true, true, true, true, true]);
    expect(["No", "n", "false", "0", "Inactive"].map(parseYesNo)).toEqual([false, false, false, false, false]);
    expect(parseYesNo("perhaps")).toBeNull();
    expect(parseYesNo(null)).toBeNull();
  });
});
