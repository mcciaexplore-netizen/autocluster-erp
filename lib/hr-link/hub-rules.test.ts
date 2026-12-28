import { describe, expect, it } from "vitest";
import { countedOnBoard, hoursLabel, linkPeople, normName, share, type ErpLogin, type ErpTeamMember, type HrPerson } from "./hub-rules";

const emp = (id: string, name: string, email?: string): HrPerson => ({ id, name, email });
const login = (id: string, name: string, email: string, teamMemberId: string | null = null, active = true): ErpLogin => ({ id, name, email, teamMemberId, active });
const team = (id: string, name: string, email = ""): ErpTeamMember => ({ id, name, email });

describe("normName", () => {
  it("ignores case, dots, commas and extra spaces", () => {
    expect(normName("  Dr. A.  Kulkarni ")).toBe("dr a kulkarni");
    expect(normName("Kulkarni, Asha")).toBe("kulkarni asha");
    expect(normName(null)).toBe("");
  });
});

describe("linkPeople: which ERP records belong to which HR Studio employee", () => {
  it("the same email wins (case and spaces ignored), and brings the login's team member along", () => {
    const r = linkPeople([emp("e1", "Asha Kulkarni", " Asha@Example.org ")], [login("u1", "A. Kulkarni", "asha@example.org", "t1")], [team("t1", "Asha K")]);
    expect(r.links[0]).toMatchObject({ employeeId: "e1", by: "email" });
    expect(r.links[0].login?.id).toBe("u1");
    expect(r.links[0].teamMember?.id).toBe("t1");
    expect(r.unlinkedLogins).toEqual([]);
    expect(r.unlinkedTeamMembers).toEqual([]);
  });

  it("a person with no email in HR Studio is matched by a name that is unique on both sides", () => {
    const r = linkPeople([emp("e1", "Meera Joshi", "")], [login("u1", "meera  joshi", "m@x.org")], []);
    expect(r.links[0]).toMatchObject({ by: "name" });
    expect(r.links[0].login?.id).toBe("u1");
  });

  it("a name shared by two employees, or by two ERP people, joins nobody", () => {
    const twoEmployees = linkPeople([emp("e1", "Asha Example"), emp("e2", "Asha Example")], [login("u1", "Asha Example", "a@x.org")], []);
    expect(twoEmployees.links.every((l) => l.login === null)).toBe(true);
    const twoLogins = linkPeople([emp("e1", "Asha Example")], [login("u1", "Asha Example", "a@x.org"), login("u2", "Asha Example", "b@x.org")], []);
    expect(twoLogins.links[0].login).toBeNull();
    expect(twoLogins.unlinkedLogins.map((l) => l.id).sort()).toEqual(["u1", "u2"]);
  });

  it("an ERP login is given to one employee only", () => {
    const r = linkPeople([emp("e1", "Asha", "a@x.org"), emp("e2", "Asha", "")], [login("u1", "Asha", "a@x.org")], []);
    expect(r.links[0].login?.id).toBe("u1");
    expect(r.links[1].login).toBeNull();
  });

  it("a team member without a login is matched by its own email or unique name", () => {
    const r = linkPeople([emp("e1", "Rahul Patil", "rahul@x.org"), emp("e2", "Neha Rane")], [], [team("t1", "R. P.", "RAHUL@x.org"), team("t2", "Neha Rane")]);
    expect(r.links[0].teamMember?.id).toBe("t1");
    expect(r.links[1].teamMember?.id).toBe("t2");
  });

  it("lists the ERP people nobody in HR Studio claims, a login and its team member only once, and leaves out switched-off logins", () => {
    const r = linkPeople(
      [emp("e1", "Asha", "a@x.org")],
      [login("u1", "Asha", "a@x.org", "t1"), login("u2", "Kiran", "k@x.org", "t2"), login("u3", "Left Person", "l@x.org", "t3", false)],
      [team("t1", "Asha"), team("t2", "Kiran"), team("t3", "Left Person"), team("t4", "Floor Operator")],
    );
    expect(r.unlinkedLogins.map((l) => l.id)).toEqual(["u2"]);
    expect(r.unlinkedTeamMembers.map((t) => t.id)).toEqual(["t4"]);
  });

  it("an employee with nothing in ERP has no links", () => {
    const r = linkPeople([emp("e1", "Nobody", "n@x.org")], [], []);
    expect(r.links[0]).toEqual({ employeeId: "e1", login: null, teamMember: null, by: null });
  });
});

describe("countedOnBoard: the overview's Attendance numbers leave out accounts kept out of HR (Issue #90)", () => {
  const board = [{ id: "u1" }, { id: "u2" }, { id: "u3" }];
  it("counts everyone when nobody is kept out, and everyone but the kept-out accounts otherwise", () => {
    expect(countedOnBoard(board, new Set())).toBe(3);
    expect(countedOnBoard(board, new Set(["u2"]))).toBe(2);
    expect(countedOnBoard(board, new Set(["u1", "u2", "u3", "u9"]))).toBe(0);
    expect(countedOnBoard([], new Set(["u1"]))).toBe(0);
  });
});

describe("labels", () => {
  it("share never divides by zero; hours have one decimal", () => {
    expect(share(3, 42)).toBe("3 of 42");
    expect(share(0, 0)).toBe("0");
    expect(hoursLabel(12.34)).toBe("12.3 h");
    expect(hoursLabel(0)).toBe("0 h");
    expect(hoursLabel(NaN)).toBe("0 h");
  });
});
