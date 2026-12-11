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
