// Issue #91: editing an ERP person's employee record in HR Studio keeps the link to their ERP user (erpUserId).
import { test } from "node:test";
import assert from "node:assert/strict";
import { Store } from "../../lib/hrstudio/server/store";
import { validateRecord } from "../../lib/hrstudio/server/validation";
import { ensureHrSession } from "../../lib/hrstudio/sso";
import { syncErpDirectory, type ErpPerson } from "../../lib/hrstudio/erp-people";

const person = (over: Partial<ErpPerson>): ErpPerson => ({
  erpUserId: "u-" + (over.email ?? "x"), name: "Someone", email: "someone@erp.example", mobile: null, department: null, designation: null, joined: "2026-04-01", active: true, ...over,
});

test("an edit in HR Studio keeps the ERP link, also for a person with no email, and a request cannot set or change it", async () => {
  const store = new Store(":memory:");
  try {
    const admin = { name: "Asha Admin", email: "asha@erp.example", admin: true, companyName: async () => "Erp Co" };
    assert.equal((await ensureHrSession(store, admin, "")).ok, true);
    const orgId = String((await store.db.prepare("SELECT id FROM organizations").get()).id);
    const hrActor = { id: "hr", orgId, name: "HR", email: "", accessRole: "owner" as const, employeeId: null, mustChangePassword: false };
    const people = [
      person({ name: "Asha Admin", email: "asha@erp.example" }),
      person({ name: "Ravi Rao", email: "ravi@erp.example", department: "Machining", designation: "Engineer", mobile: "9000100001", erpUserId: "erp-ravi" }),
    ];
    await syncErpDirectory(store, { people, departments: ["Machining"] });
    const ravi = (await store.list(orgId, "employees")).find((e) => e.email === "ravi@erp.example");
    assert.equal(ravi.erpUserId, "erp-ravi");

    // The way the HR Studio screen saves (the PUT route): the record as stored plus the changes, validated against the stored one.
    type Stored = { id: string; version: number; [field: string]: unknown };
    const edit = async (record: Stored, changes: Record<string, unknown>) =>
      store.save(hrActor, "employees", await validateRecord(store, hrActor, "employees", { ...record, ...changes }, record), record.id, record.version);

    const edited = await edit(ravi, { role: "Senior Engineer" });
    assert.equal(edited.role, "Senior Engineer");
    assert.equal(edited.erpUserId, "erp-ravi"); // the link survives the edit

    // A request cannot point the record at another ERP user, or remove the link.
    assert.equal((await edit(edited, { erpUserId: "someone-else" })).erpUserId, "erp-ravi");
    assert.equal((await edit(await store.get(orgId, "employees", ravi.id), { erpUserId: "" })).erpUserId, "erp-ravi");

    // A person with no email is skipped by the sync's email match, so only an edit that keeps the link can leave it in place.
    const noEmail = await store.save(hrActor, "employees", { name: "No Email Person", email: "", role: "Helper", department: "Machining", contact: "9000100002", hireDate: "2025-01-01", avatar: "", salary: { basic: 0, hra: 0, allowances: 0, deductions: 0 }, status: "Active", erpUserId: "erp-noemail" });
    assert.equal((await edit(noEmail, { role: "Senior Helper" })).erpUserId, "erp-noemail");

    // A record that was never linked stays unlinked, and a request cannot link it.
    const hrOnly = await store.save(hrActor, "employees", { name: "Kiran Cook", email: "kiran@outside.example", role: "Cook", department: "Machining", contact: "9000100003", hireDate: "2025-01-01", avatar: "", salary: { basic: 0, hra: 0, allowances: 0, deductions: 0 }, status: "Active" });
    const hrEdited = await edit(hrOnly, { role: "Head Cook", erpUserId: "erp-ravi" });
    assert.equal(hrEdited.role, "Head Cook");
    assert.equal(hrEdited.erpUserId, undefined);
  } finally {
    store.close?.();
  }
});
