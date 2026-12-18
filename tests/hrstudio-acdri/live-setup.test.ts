/* eslint-disable */
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Actor } from "../../lib/hrstudio/server/store";
import { WORKSPACE_SLUG } from "../../lib/hrstudio/sso";
import { ensureCompanyWorkspace, seedWhosWhoOnce } from "../../lib/hrstudio-import/live-setup";
import type { WhosWhoFile } from "../../lib/hrstudio-import/whos-who-plan";
import { openTestStore } from "../hrstudio/database-fixture";

const file: WhosWhoFile = JSON.parse(readFileSync(resolve("scripts/hrstudio/data/autocluster-whos-who.json"), "utf8"));
const NAME = "Auto Cluster Development and Research Institute (ACDRI)";

test("live setup: the company workspace is made once, with HR Studio's own starting settings, and no account", async () => {
  const store = await openTestStore();
  try {
    const first = await ensureCompanyWorkspace(store, NAME);
    assert.equal(first.created, true);
    assert.equal(first.slug, WORKSPACE_SLUG);
    const second = await ensureCompanyWorkspace(store, "Another name");
    assert.equal(second.created, false);
    assert.equal(second.id, first.id);
    const orgs = await store.db.prepare("SELECT id,settings FROM organizations").all();
    assert.equal(orgs.length, 1);
    const settings = JSON.parse(orgs[0].settings);
    assert.equal(settings.name, NAME, "the second call changed nothing");
    assert.deepEqual(settings.departments, ["Operations", "Sales", "Finance", "HR"]);
    assert.equal(settings.timezone, "Asia/Kolkata");
    assert.equal(Number((await store.db.prepare("SELECT COUNT(*) AS n FROM users").get())!.n), 0, "no account is created: the first ERP Admin becomes the owner");
    // a blank company name still gives a usable workspace
    const other = await openTestStore();
    try {
      await ensureCompanyWorkspace(other, "   ");
      assert.equal(JSON.parse((await other.db.prepare("SELECT settings FROM organizations").get())!.settings).name, "My company");
    } finally {
      await other.close();
    }
  } finally {
    await store.close();
  }
});

test("live setup: the Who's Who goes into an empty workspace once, and never again", async () => {
  const store = await openTestStore();
  try {
    const ws = await ensureCompanyWorkspace(store, NAME);
    const first = await seedWhosWhoOnce(store, ws, file);
    assert.equal(first.done, true);
    const employees = await store.list(ws.id, "employees");
    assert.equal(employees.length, 42);
    assert.equal(employees.filter((e: any) => !e.email).length, 18);
    const departments: string[] = (await store.company(ws.id)).departments;
    assert.equal(departments.length, 15);
    assert.equal(departments[0], file.departmentsInPageOrder[0]);

    // a second build: nothing happens, nothing is written
    const before = JSON.stringify([await store.list(ws.id, "employees"), (await store.company(ws.id)).version]);
    const second = await seedWhosWhoOnce(store, ws, file);
    assert.equal(second.done, false);
    assert.match((second as any).reason, /already has 42 employees/);
    assert.equal(JSON.stringify([await store.list(ws.id, "employees"), (await store.company(ws.id)).version]), before);

    // HR edits a person: a later build does not put the website's text back
    const person: any = employees.find((e: any) => e.name === "Amit Desai");
    const owner: Actor = { id: randomUUID(), orgId: ws.id, name: "HR", email: "", accessRole: "hr", employeeId: null, mustChangePassword: false };
    await store.save(owner, "employees", { ...person, role: "Chief Technologist" }, person.id, person.version);
    assert.equal((await seedWhosWhoOnce(store, ws, file)).done, false);
    assert.equal(((await store.list(ws.id, "employees")) as any[]).find((e) => e.name === "Amit Desai").role, "Chief Technologist");
  } finally {
    await store.close();
  }
});

test("live setup: a workspace that already has its own people is left alone, and the sample workspace is refused", async () => {
  const store = await openTestStore();
  try {
    const ws = await ensureCompanyWorkspace(store, NAME);
    const owner: Actor = { id: randomUUID(), orgId: ws.id, name: "HR", email: "", accessRole: "hr", employeeId: null, mustChangePassword: false };
    await store.save(owner, "employees", { name: "Existing Person", email: "existing@example.org", avatar: "", department: "HR", role: "Staff", status: "Active", contact: "1", hireDate: "2020-01-06", salary: { basic: 0, hra: 0, allowances: 0, deductions: 0 } });
    const r = await seedWhosWhoOnce(store, ws, file);
    assert.equal(r.done, false);
    assert.equal((await store.list(ws.id, "employees")).length, 1, "nobody was added");
    await assert.rejects(() => seedWhosWhoOnce(store, { id: ws.id, slug: "mccia-demo" }, file), /sample|demo/i);
  } finally {
    await store.close();
  }
});
