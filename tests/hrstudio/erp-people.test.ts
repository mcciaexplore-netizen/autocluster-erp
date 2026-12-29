// ERPOne addition: the ERP's people and departments are HR Studio's directory (lib/hrstudio/erp-people.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Store, type Kind } from "../../lib/hrstudio/server/store";
import { postgresTestDatabase } from "./database-fixture";
import { ensureHrSession } from "../../lib/hrstudio/sso";
import { syncErpDirectory, GENERAL_DEPARTMENT, type ErpPerson } from "../../lib/hrstudio/erp-people";

const person = (over: Partial<ErpPerson>): ErpPerson => ({
  erpUserId: "u-" + (over.email ?? "x"), name: "Someone", email: "someone@erp.example", mobile: null, department: null, designation: null, joined: "2026-04-01", active: true, ...over,
});

const NOTHING = { created: 0, updated: 0, switchedOff: 0, switchedOn: 0, removed: 0, archived: 0, restored: 0 };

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
    assert.deepEqual(first, { ...NOTHING, created: 2 });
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
    assert.deepEqual(await syncErpDirectory(store, { people, departments: ["Machining", "Testing"] }), NOTHING);
    await store.save(hrActor, "employees", { ...ravi, salary: { basic: 30000, hra: 0, allowances: 0, deductions: 0 } }, ravi.id, ravi.version);
    people[1] = { ...people[1], name: "Ravi K Rao", department: "Testing" };
    assert.deepEqual(await syncErpDirectory(store, { people, departments: ["Machining", "Testing"] }), { ...NOTHING, updated: 1 });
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

/**
 * "Not an employee" (Issue #90, Pratik's decision of 29 Dec 2026): a record without history is deleted, one with history is archived and hidden,
 * switching off brings back one clean record, and the person's sign-in never changes. Run on both databases HR Studio can use.
 */
const STORES: [string, () => Promise<Store>][] = [
  ["SQLite", async () => new Store(":memory:")],
  ["PostgreSQL", async () => {
    const db = await postgresTestDatabase();
    await db.exec(readFileSync(resolve("lib/hrstudio/database/schema.sql"), "utf8"));
    return new Store(db);
  }],
];

for (const [name, open] of STORES) {
  async function setUp() {
    const store = await open();
    const admin = { name: "Demo Admin", email: "demo.admin@erp.example", admin: true, companyName: async () => "Erp Co" };
    assert.equal((await ensureHrSession(store, admin, "")).ok, true);
    const orgId = String((await store.db.prepare("SELECT id FROM organizations").get()).id);
    const hr = { id: "hr", orgId, name: "Hema HR", email: "", accessRole: "hr" as const, employeeId: null, mustChangePassword: false };
    const system = person({ name: "MCCIA Admin (demo)", email: "system@erp.example", erpUserId: "erp-system" });
    const ravi = person({ name: "Ravi Rao", email: "ravi@erp.example", erpUserId: "erp-ravi", department: "Machining" });
    const sync = (...people: ErpPerson[]) => syncErpDirectory(store, { people, departments: ["Machining"] });
    const kept = { ...system, keepOutOfHr: true };
    const signIn = () => ensureHrSession(store, { ...admin, name: system.name, email: system.email! }, "");
    const account = async () => store.db.prepare("SELECT role,active,employee_id FROM users WHERE email='system@erp.example'").get();
    const mine = async () => (await store.list(orgId, "employees")).filter((e) => e.email === system.email);
    const everything = async () => JSON.stringify(await store.db.prepare("SELECT id,kind,data,version,employee_id FROM records ORDER BY id").all());
    return { store, orgId, hr, system, kept, ravi, sync, signIn, account, mine, everything };
  }

  test(`${name}: "Not an employee" deletes a record that has no history, and it does not come back on repeated syncs (Issue #90)`, async () => {
    const t = await setUp();
    try {
      assert.deepEqual(await t.sync(t.system, t.ravi), { ...NOTHING, created: 2 });
      assert.equal((await t.signIn()).ok, true);
      await t.sync(t.system, t.ravi);
      assert.ok((await t.account()).employee_id, "linked to the record, as on live today");

      assert.deepEqual(await t.sync(t.kept, t.ravi), { ...NOTHING, removed: 1 });
      assert.deepEqual((await t.store.list(t.orgId, "employees")).map((e) => e.name), ["Ravi Rao"]);
      assert.equal((await t.store.list(t.orgId, "archivedEmployees")).length, 0);
      assert.equal((await t.store.list(t.orgId, "employeeHistory")).filter((h) => h.employeeName === t.system.name).length, 0);
      const after = await t.everything();
      for (let i = 0; i < 3; i++) assert.deepEqual(await t.sync(t.kept, t.ravi), NOTHING);
      assert.equal(await t.everything(), after, "repeated syncs change nothing");

      // They sign in to HR Studio at the same level as before, and signing in makes no record either.
      assert.equal((await t.signIn()).ok, true);
      const account = await t.account();
      assert.deepEqual({ role: account.role, active: Number(account.active), employee: account.employee_id }, { role: "owner", active: 1, employee: null });
      assert.equal((await t.mine()).length, 0);

      // Off again: one clean record, linked to the same account.
      assert.deepEqual(await t.sync(t.system, t.ravi), { ...NOTHING, created: 1 });
      const [back] = await t.mine();
      assert.equal((await t.mine()).length, 1);
      assert.equal((await t.account()).employee_id, back.id);
      assert.deepEqual(await t.sync(t.system, t.ravi), NOTHING);
    } finally {
      await t.store.close();
    }
  });

  test(`${name}: a record with history is archived, never deleted: on, off and on again keep the one record and all its history (Issue #90)`, async () => {
    const t = await setUp();
    try {
      await t.sync(t.system, t.ravi);
      await t.signIn();
      await t.sync(t.system, t.ravi);
      const [record] = await t.mine();
      const leave = await t.store.save(t.hr, "leaves", { employeeId: record.id, employeeName: record.name, status: "Pending", days: 1 });
      // Payroll names its people inside the month's record, not in the employee column.
      const payroll = await t.store.save(t.hr, "payroll", { month: "2026-11", lines: [{ employeeId: record.id, employeeName: record.name, net: 100 }] });
      const profile = JSON.stringify({ ...record, version: 0 });

      for (let round = 0; round < 2; round++) {
        assert.deepEqual(await t.sync(t.kept, t.ravi), { ...NOTHING, archived: 1 });
        assert.equal((await t.mine()).length, 0, "in no HR list");
        assert.equal(JSON.stringify({ ...(await t.store.list(t.orgId, "archivedEmployees"))[0], version: 0 }), profile, "archived as it was");
        assert.equal((await t.store.get(t.orgId, "leaves", leave.id)).employeeId, record.id);
        assert.equal((await t.store.get(t.orgId, "payroll", payroll.id)).lines[0].employeeId, record.id);
        assert.ok((await t.store.list(t.orgId, "employeeHistory")).some((h) => h.employeeId === record.id));
        // HR opening something that still names them gets plain words, not a raw error.
        await assert.rejects(t.store.get(t.orgId, "employees", record.id), /marked “Not an employee”.*history is kept/);
        const still = await t.everything();
        for (let i = 0; i < 3; i++) assert.deepEqual(await t.sync(t.kept, t.ravi), NOTHING);
        assert.equal(await t.everything(), still);
        assert.equal((await t.signIn()).ok, true);
        assert.equal((await t.account()).role, "owner");

        assert.deepEqual(await t.sync(t.system, t.ravi), { ...NOTHING, restored: 1 });
        assert.deepEqual((await t.mine()).map((e) => e.id), [record.id], "the same record, once");
        assert.equal((await t.store.list(t.orgId, "archivedEmployees")).length, 0);
        assert.equal((await t.account()).employee_id, record.id);
      }
    } finally {
      await t.store.close();
    }
  });

  test(`${name}: what counts as history: a change made in HR, a document, being somebody's manager; the sync's own notes do not (Issue #90)`, async () => {
    const t = await setUp();
    try {
      const outcome = async (change: (id: string) => Promise<unknown>) => {
        await t.sync(t.system, t.ravi);
        const [record] = await t.mine();
        await change(record.id);
        const r = (await t.sync(t.kept, t.ravi))!;
        return { removed: r.removed, archived: r.archived };
      };
      // The ERP renaming them is the sync's own note.
      assert.deepEqual(await outcome(() => t.sync({ ...t.system, name: "MCCIA Admin (demo), renamed" }, t.ravi)), { removed: 1, archived: 0 });
      assert.deepEqual(await outcome(async (id) => {
        const e = await t.store.get(t.orgId, "employees", id);
        await t.store.save(t.hr, "employees", { ...e, contact: "9000100009" }, id, e.version);
      }), { removed: 0, archived: 1 });
      for (const kind of ["documents", "attendance", "expenses"] as Kind[]) {
        assert.deepEqual(await outcome((id) => t.store.save(t.hr, kind, { employeeId: id })), { removed: 0, archived: 1 }, kind);
      }
      const other = await setUp();
      try {
        await other.sync(other.system, other.ravi);
        const [boss] = await other.mine();
        const r = (await other.store.list(other.orgId, "employees")).find((e) => e.erpUserId === "erp-ravi");
        await other.store.save(other.hr, "employees", { ...r, managerId: boss.id }, r.id, r.version);
        assert.equal((await other.sync(other.kept, other.ravi))!.archived, 1);
        assert.equal((await other.store.list(other.orgId, "employees")).find((e) => e.erpUserId === "erp-ravi").managerId, boss.id);
      } finally {
        await other.store.close();
      }
    } finally {
      await t.store.close();
    }
  });

  test(`${name}: after a rollback the older version makes a new empty record; the newer version ends with one record again (Issue #90)`, async () => {
    const t = await setUp();
    try {
      await t.sync(t.system, t.ravi);
      const [record] = await t.mine();
      await t.store.save(t.hr, "leaves", { employeeId: record.id, status: "Approved" });
      await t.sync(t.kept, t.ravi);
      // The older version doesn't know the switch or the archive: it only sees no record, so it makes one.
      const actor = { ...t.hr, id: "erpone", name: "ERPOne" };
      const older = () => t.store.save(actor, "employees", { name: t.system.name, email: t.system.email, erpUserId: t.system.erpUserId, status: "Active", hireDate: "2026-04-01" });
      await older();
      assert.deepEqual(await t.sync(t.kept, t.ravi), { ...NOTHING, removed: 1 }, "still switched on: the empty record goes, the archive stays");
      assert.equal((await t.store.list(t.orgId, "archivedEmployees")).length, 1);
      await older();
      const back = (await t.sync(t.system, t.ravi))!;
      assert.equal(back.restored, 1);
      assert.deepEqual((await t.mine()).map((e) => e.id), [record.id]);
    } finally {
      await t.store.close();
    }
  });

  test(`${name}: an account marked from the start gets no record; its HR sign-in still follows the ERP; a deactivated or email-less one is taken out too (Issue #90)`, async () => {
    const t = await setUp();
    try {
      assert.deepEqual(await t.sync(t.kept, t.ravi), { ...NOTHING, created: 1 });
      assert.equal((await t.signIn()).ok, true);
      assert.deepEqual(await t.sync({ ...t.kept, active: false }, t.ravi), { ...NOTHING, switchedOff: 1 });
      assert.equal((await t.signIn()).ok, false);
      assert.deepEqual(await t.sync(t.system, t.ravi), { ...NOTHING, created: 1, switchedOn: 1 });
      assert.deepEqual(await t.sync({ ...t.kept, email: null }, t.ravi), { ...NOTHING, removed: 1 });
      // Somebody else's record is never touched, also when it carries the flagged person's email.
      const [r] = (await t.store.list(t.orgId, "employees")).filter((e) => e.erpUserId === "erp-ravi");
      assert.deepEqual(await t.sync({ ...t.kept, email: "ravi@erp.example" }, t.ravi), NOTHING);
      assert.equal((await t.store.get(t.orgId, "employees", r.id)).version, r.version);
    } finally {
      await t.store.close();
    }
  });
}
