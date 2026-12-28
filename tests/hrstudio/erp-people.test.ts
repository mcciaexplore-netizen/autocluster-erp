// ERPOne addition: the ERP's people and departments are HR Studio's directory (lib/hrstudio/erp-people.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { Store } from "../../lib/hrstudio/server/store";
import { ensureHrSession } from "../../lib/hrstudio/sso";
import { syncErpDirectory, GENERAL_DEPARTMENT, type ErpPerson } from "../../lib/hrstudio/erp-people";

const person = (over: Partial<ErpPerson>): ErpPerson => ({
  erpUserId: "u-" + (over.email ?? "x"), name: "Someone", email: "someone@erp.example", mobile: null, department: null, designation: null, joined: "2026-04-01", active: true, ...over,
});

test("every ERP user gets one HR employee record; ERP fields follow the ERP, HR-only employees are left alone", async () => {
  const store = new Store(":memory:");
  try {
    // Nothing happens before the company workspace exists.
    assert.equal(await syncErpDirectory(store, { people: [], departments: [] }), null);
    const admin = { name: "Asha Admin", email: "asha@erp.example", admin: true, companyName: async () => "Erp Co" };
    assert.equal((await ensureHrSession(store, admin, "")).ok, true);
    const orgId = String((await store.db.prepare("SELECT id FROM organizations").get()).id);

    // HR added someone who doesn't use the ERP, in an HR-only department.
    const hrActor = { id: "hr", orgId, name: "HR", email: "", accessRole: "owner" as const, employeeId: null, mustChangePassword: false };
    const settings = JSON.parse(String((await store.db.prepare("SELECT settings FROM organizations").get()).settings));
    await store.db.prepare("UPDATE organizations SET settings=?").run(JSON.stringify({ ...settings, departments: [...settings.departments, "Canteen"] }));
    await store.save(hrActor, "employees", { name: "Kiran Cook", email: "kiran@outside.example", role: "Cook", department: "Canteen", contact: "", hireDate: "2025-01-01", avatar: "", salary: { basic: 1, hra: 0, allowances: 0, deductions: 0 }, status: "Active" });

    const people = [
      person({ name: "Asha Admin", email: "Asha@erp.example" }),
      person({ name: "Ravi Rao", email: "ravi@erp.example", department: "Machining", mobile: "9000000001" }),
      person({ name: "Old Timer", email: "old@erp.example", active: false }),
    ];
    const first = await syncErpDirectory(store, { people, departments: ["Machining", "Testing"] });
    assert.deepEqual(first, { created: 2, updated: 0, switchedOff: 0, switchedOn: 0 });
    const company = await store.company(orgId);
    assert.deepEqual(company.departments, ["Machining", "Testing", GENERAL_DEPARTMENT, "Canteen"]);
    const list = await store.list(orgId, "employees");
    assert.equal(list.length, 3);
    const ravi = list.find((e) => e.email === "ravi@erp.example");
    assert.equal(ravi.department, "Machining");
    assert.equal(ravi.contact, "9000000001");
    assert.equal(list.find((e) => e.email === "asha@erp.example").department, GENERAL_DEPARTMENT);
    // The admin's HR account is linked to their new record.
    assert.ok((await store.db.prepare("SELECT employee_id FROM users WHERE lower(email)='asha@erp.example'").get()).employee_id);

    // Running again changes nothing; a rename and a department move follow the ERP; HR's own fields stay.
    assert.deepEqual(await syncErpDirectory(store, { people, departments: ["Machining", "Testing"] }), { created: 0, updated: 0, switchedOff: 0, switchedOn: 0 });
    await store.save(hrActor, "employees", { ...ravi, salary: { basic: 30000, hra: 0, allowances: 0, deductions: 0 } }, ravi.id, ravi.version);
    people[1] = { ...people[1], name: "Ravi K Rao", department: "Testing" };
    assert.deepEqual(await syncErpDirectory(store, { people, departments: ["Machining", "Testing"] }), { created: 0, updated: 1, switchedOff: 0, switchedOn: 0 });
    const moved = (await store.list(orgId, "employees")).find((e) => e.email === "ravi@erp.example");
    assert.equal(moved.name, "Ravi K Rao");
    assert.equal(moved.department, "Testing");
    assert.equal(moved.salary.basic, 30000);
    assert.equal((await store.list(orgId, "employees")).find((e) => e.email === "kiran@outside.example").department, "Canteen");

    // Deactivated in the ERP: their HR account is switched off.
    await ensureHrSession(store, { ...admin, name: "Ravi K Rao", email: "ravi@erp.example", admin: false }, "");
    people[1] = { ...people[1], active: false };
    assert.equal((await syncErpDirectory(store, { people, departments: ["Machining", "Testing"] }))!.switchedOff, 1);
    const off = await ensureHrSession(store, { ...admin, name: "Ravi K Rao", email: "ravi@erp.example", admin: false }, "");
    assert.equal(off.ok, false);

    // Reactivated in the ERP: their HR account is switched back on, and they can open HR Studio again.
    people[1] = { ...people[1], active: true };
    assert.equal((await syncErpDirectory(store, { people, departments: ["Machining", "Testing"] }))!.switchedOn, 1);
    const back = await ensureHrSession(store, { ...admin, name: "Ravi K Rao", email: "ravi@erp.example", admin: false }, "");
    assert.equal(back.ok, true);
  } finally {
    await store.close();
  }
});

test("an ERP account marked 'Not an employee' gets no HR employee record and is never changed or deleted by the sync; everyone else still syncs (Issue #90)", async () => {
  const store = new Store(":memory:");
  try {
    const admin = { name: "Demo Admin", email: "demo.admin@erp.example", admin: true, companyName: async () => "Erp Co" };
    assert.equal((await ensureHrSession(store, admin, "")).ok, true);
    const orgId = String((await store.db.prepare("SELECT id FROM organizations").get()).id);
    const dirs = ["Machining"];
    const emails = async () => (await store.list(orgId, "employees")).map((e) => String(e.email)).sort();
    const counts = (over: object = {}) => ({ created: 0, updated: 0, switchedOff: 0, switchedOn: 0, ...over });
    const signIn = (name: string, email: string) => ensureHrSession(store, { ...admin, name, email, admin: false }, "");
    const everything = async () => ({
      records: await store.db.prepare("SELECT id, kind, data, version, employee_id FROM records WHERE org_id=? ORDER BY id").all(orgId),
      accounts: await store.db.prepare("SELECT email, employee_id FROM users WHERE org_id=? ORDER BY email").all(orgId),
    });

    // Before the switch: the system sign-in is in HR's list like everyone else (what the live ERP has today), and has an HR account.
    const system = person({ name: "Demo System Admin", email: "system@erp.example" });
    const staff = person({ name: "Ravi Rao", email: "ravi@erp.example", department: "Machining" });
    assert.deepEqual(await syncErpDirectory(store, { people: [system, staff], departments: dirs }), counts({ created: 2 }));
    assert.equal((await signIn("Demo System Admin", "system@erp.example")).ok, true);
    await syncErpDirectory(store, { people: [system, staff], departments: dirs });

    // The switch goes on, and the ERP also renames and moves them: nothing about their HR record changes (no update, no delete,
    // no new history line), while other people still follow the ERP.
    const before = JSON.stringify((await everything()).records.filter((r) => String(r.data).includes("system@erp.example") || r.kind === "employeeHistory" && String(r.data).includes("Demo System Admin")));
    const kept = { ...system, keepOutOfHr: true, name: "Demo System Admin (renamed)", department: "Machining", designation: "Director" };
    const ravi = { ...staff, name: "Ravi K Rao" };
    assert.deepEqual(await syncErpDirectory(store, { people: [kept, ravi], departments: dirs }), counts({ updated: 1 }));
    const after = JSON.stringify((await everything()).records.filter((r) => String(r.data).includes("system@erp.example") || r.kind === "employeeHistory" && String(r.data).includes("Demo System Admin")));
    assert.equal(after, before, "their records are exactly as they were");
    assert.deepEqual(await emails(), ["ravi@erp.example", "system@erp.example"]);
    assert.equal((await store.list(orgId, "employees")).find((e) => e.email === "ravi@erp.example").name, "Ravi K Rao");
    // The sync is run about once a minute: still nothing changes.
    const snapshot = JSON.stringify(await everything());
    for (let i = 0; i < 3; i++) assert.deepEqual(await syncErpDirectory(store, { people: [kept, ravi], departments: dirs }), counts());
    assert.equal(JSON.stringify(await everything()), snapshot);

    // A new ERP account marked from the start never gets a record; its HR sign-in still follows the ERP (on / off).
    const service = person({ name: "Demo Service Account", email: "service@erp.example", keepOutOfHr: true });
    assert.deepEqual(await syncErpDirectory(store, { people: [kept, ravi, service], departments: dirs }), counts());
    assert.equal((await signIn("Demo Service Account", "service@erp.example")).ok, true);
    assert.deepEqual(await syncErpDirectory(store, { people: [kept, ravi, { ...service, active: false }], departments: dirs }), counts({ switchedOff: 1 }));
    assert.equal((await signIn("Demo Service Account", "service@erp.example")).ok, false);
    assert.deepEqual(await emails(), ["ravi@erp.example", "system@erp.example"], "no record was made for the service account");

    // The switch goes off again: the sync follows the ERP for them like anyone else (their record is updated, a missing one is made).
    const back = await syncErpDirectory(store, { people: [{ ...kept, keepOutOfHr: false }, ravi, { ...service, keepOutOfHr: false }], departments: dirs });
    assert.deepEqual(back, counts({ created: 1, updated: 1, switchedOn: 1 }));
    assert.deepEqual(await emails(), ["ravi@erp.example", "service@erp.example", "system@erp.example"]);
    assert.equal((await store.list(orgId, "employees")).find((e) => e.email === "system@erp.example").name, "Demo System Admin (renamed)");
  } finally {
    await store.close();
  }
});
