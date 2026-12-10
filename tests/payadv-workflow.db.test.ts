import { and, eq, inArray } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { approverCandidates, approvalRecordsFor, canMemberActOnStage, listApprovals, listRefundApprovals, maxApprovalLevelsInFlight, pendingApprovalsForMember, recordApproval } from "@/db/payadv/approval-writer";
import { addOrgMember, createOrganization } from "@/db/payadv/org-writer";
import {
  addStage,
  createWorkflow,
  deleteWorkflow,
  findDepartmentId,
  getWorkflowDetail,
  listWorkflows,
  removeStage,
  renameWorkflow,
  reorderStages,
  resolveStagePlan,
  resolveWorkflow,
  setWorkflowActive,
  snapshotStagePlan,
  updateStage,
} from "@/db/payadv/workflow-writer";
import * as pa from "@/db/schema-payadv";
import { createAuth } from "@/lib/auth/better-auth";
import { DEFAULT_STAGE_PLAN, STAGE_TABS, approvalTab, pipelineStageInfo, stageCondition, type PipelineRow, type StageTab } from "@/lib/payadv/pipeline";
import { PA_REQUEST_TYPES } from "@/lib/payadv/permissions";
import { testDb } from "./helpers";

const skip = !!process.env.SKIP_DB_TESTS;
const { db, pool } = testDb();
const pw = () => "river lanterns 2026";
const auth = () => createAuth(db);

let seq = 0;
const uniq = () => `${Date.now().toString(36)}${(seq++).toString(36)}`;

async function newOrg(code: string) {
  const org = await createOrganization(db, { name: `Org ${code}`, code });
  const roles = await db.select().from(pa.paRoles).where(eq(pa.paRoles.orgId, org.id));
  const roleId = (key: string) => roles.find((r) => r.key === key)!.id;
  return { org, roleId };
}

async function addPerson(orgId: string, name: string, roleId: string, extra: { employeeId?: string | null; authorityId?: string | null } = {}) {
  const r = await addOrgMember(db, auth(), orgId, { name, email: `${name.toLowerCase().replace(/\W+/g, ".")}.${uniq()}@wf.test`, roleIds: [roleId], ...extra }, pw);
  return r.memberId;
}

async function addAuthority(orgId: string, name = "Secretary General") {
  const [a] = await db.insert(pa.paAuthorities).values({ orgId, name }).returning();
  return a;
}

async function insertRequest(over: Partial<typeof pa.paRequests.$inferInsert> & { orgId: string; recommendingAuthorityId: string }) {
  const [r] = await db
    .insert(pa.paRequests)
    .values({
      requestType: "PAYMENT_ADVICE",
      serialNo: `T/${uniq()}`,
      financialYear: "2026-27",
      status: "SUBMITTED",
      formDate: "2026-11-01",
      payeeName: "Vendor",
      payeeAddress: "Pune",
      billNo: "B1",
      billDate: "2026-11-01",
      amount: "1000.00",
      natureOfExpenditure: "Supplies",
      paymentMode: "NEFT",
      submittedByName: "Sub Mitter",
      submittedByEmail: "sub@wf.test",
      submittedByDepartment: "Accounts",
      submittedAt: new Date("2026-11-01T05:00:00Z"),
      ...over,
    })
    .returning();
  return r;
}

const at = new Date("2026-11-02T05:00:00Z");
const rowOf = (r: typeof pa.paRequests.$inferSelect): PipelineRow => ({
  status: r.status,
  paymentMode: r.paymentMode,
  totalPaid: r.totalPaid,
  authorityApprovedAt: r.authorityApprovedAt,
  financeReceivedAt: r.financeReceivedAt,
  verifiedAt: r.verifiedAt,
  paymentDoneAt: r.paymentDoneAt,
  revisionCount: r.revisionCount,
});

const stagesOf = async (workflowId: string) => db.select().from(pa.paWorkflowStages).where(eq(pa.paWorkflowStages.workflowId, workflowId)).orderBy(pa.paWorkflowStages.position);
const kindsOf = async (workflowId: string) => (await stagesOf(workflowId)).map((s) => s.kind);
const namesOf = async (workflowId: string) => (await stagesOf(workflowId)).map((s) => s.name);

describe.skipIf(skip)("Payment Desk approval workflows (database)", () => {
  afterAll(() => pool.end());

  // -------------------------------------------------------------------------------------------------
  it("a new organisation's default workflows resolve and reproduce the original pipeline", async () => {
    const { org } = await newOrg("WFDEF");
    for (const type of PA_REQUEST_TYPES) {
      const wf = await resolveWorkflow(db, org.id, type, null);
      expect(wf).toMatchObject({ orgId: org.id, requestType: type, departmentId: null, isActive: true });
    }
    const advice = await resolveStagePlan(db, org.id, "PAYMENT_ADVICE", null);
    expect(advice.stagePlan.map((s) => [s.position, s.kind, s.name])).toEqual([
      [1, "AUTHORITY", "Recommending Authority"],
      [2, "RECEIVE", "Received & In Process"],
      [3, "VERIFY", "Verified"],
      [4, "PAYMENT", "Payment"],
    ]);
    // Ids are the stage rows' ids (so approvals can name them) and no approver details are carried by typed steps.
    const rows = await stagesOf(advice.workflowId);
    expect(advice.stagePlan.map((s) => s.id)).toEqual(rows.map((r) => r.id));
    expect(advice.stagePlan[0]).not.toHaveProperty("approverMode");
    const refund = await resolveStagePlan(db, org.id, "REFUND", null);
    expect(refund.stagePlan.map((s) => s.kind)).toEqual(["AUTHORITY"]);

    // A department that has no workflow of its own gets the general one.
    const [dept] = await db.insert(pa.paDepartments).values({ orgId: org.id, name: "Accounts" }).returning();
    expect((await resolveWorkflow(db, org.id, "CASH_VOUCHER", dept.id)).departmentId).toBeNull();
    expect(await findDepartmentId(db, org.id, "  accounts ")).toBe(dept.id);
    expect(await findDepartmentId(db, org.id, "Nowhere")).toBeNull();
    expect(await findDepartmentId(db, org.id, "")).toBeNull();
  });

  it("an organisation without a workflow for the type gets a clear error, and an unknown type is refused", async () => {
    const { org } = await newOrg("WFNONE");
    await db.delete(pa.paWorkflows).where(and(eq(pa.paWorkflows.orgId, org.id), eq(pa.paWorkflows.requestType, "REIMBURSEMENT")));
    await expect(resolveWorkflow(db, org.id, "REIMBURSEMENT", null)).rejects.toThrow(/No approval workflow is set up/);
    await expect(resolveWorkflow(db, org.id, "ADVANCE", null)).rejects.toThrow(/not known/);
  });

  // -------------------------------------------------------------------------------------------------
  it("a department-specific workflow wins over the request-type one, only for that department and type", async () => {
    const { org } = await newOrg("WFDEPT");
    const [accounts] = await db.insert(pa.paDepartments).values({ orgId: org.id, name: "Accounts" }).returning();
    const [projects] = await db.insert(pa.paDepartments).values({ orgId: org.id, name: "Projects" }).returning();
    const general = await resolveWorkflow(db, org.id, "PAYMENT_ADVICE", null);

    const own = await createWorkflow(db, org.id, { name: "Accounts payments", requestType: "PAYMENT_ADVICE", departmentId: accounts.id });
    expect((await resolveWorkflow(db, org.id, "PAYMENT_ADVICE", accounts.id)).id).toBe(own.id);
    expect((await resolveWorkflow(db, org.id, "PAYMENT_ADVICE", projects.id)).id).toBe(general.id);
    expect((await resolveWorkflow(db, org.id, "PAYMENT_ADVICE", null)).id).toBe(general.id);
    expect((await resolveWorkflow(db, org.id, "CASH_VOUCHER", accounts.id)).id).not.toBe(own.id);

    // Only one active workflow per type and department.
    await expect(createWorkflow(db, org.id, { name: "Again", requestType: "PAYMENT_ADVICE", departmentId: accounts.id })).rejects.toThrow(/already the active workflow/);
    await expect(createWorkflow(db, org.id, { name: "General again", requestType: "PAYMENT_ADVICE" })).rejects.toThrow(/already the active workflow/);
    // ... but a switched-off one may exist, and switching it on is refused while another is on.
    const spare = await createWorkflow(db, org.id, { name: "Spare", requestType: "PAYMENT_ADVICE", departmentId: accounts.id, isActive: false });
    await expect(setWorkflowActive(db, org.id, spare.id, true)).rejects.toThrow(/already the active workflow/);

    // Switching the department's workflow off falls back to the general one.
    await setWorkflowActive(db, org.id, own.id, false);
    expect((await resolveWorkflow(db, org.id, "PAYMENT_ADVICE", accounts.id)).id).toBe(general.id);
    await setWorkflowActive(db, org.id, spare.id, true);
    expect((await resolveWorkflow(db, org.id, "PAYMENT_ADVICE", accounts.id)).id).toBe(spare.id);

    // The last workflow that applies to every department must stay on (or new requests could not be submitted).
    await expect(setWorkflowActive(db, org.id, general.id, false)).rejects.toThrow(/must stay on/);
    await expect(deleteWorkflow(db, org.id, general.id)).rejects.toThrow(/must stay on/);

    // A new workflow can start from another's steps.
    const detail = await getWorkflowDetail(db, org.id, own.id);
    expect(detail?.departmentName).toBe("Accounts");
    const copied = await createWorkflow(db, org.id, { name: "Projects copy", requestType: "PAYMENT_ADVICE", departmentId: projects.id, copyFromWorkflowId: general.id });
    expect(await kindsOf(copied.id)).toEqual(["AUTHORITY", "RECEIVE", "VERIFY", "PAYMENT"]);
    await expect(createWorkflow(db, org.id, { name: "  ", requestType: "PAYMENT_ADVICE" })).rejects.toThrow(/name/);
    expect(await renameWorkflow(db, org.id, copied.id, "  Projects   flow ")).toMatchObject({ name: "Projects flow" });
  });

  // -------------------------------------------------------------------------------------------------
  it("editing a workflow never changes a request's saved steps or its approval history", async () => {
    const { org, roleId } = await newOrg("WFSNAP");
    const authority = await addAuthority(org.id);
    const finance = await addPerson(org.id, "Fin One", roleId("FINANCE_ALL"));
    const wf = await resolveWorkflow(db, org.id, "PAYMENT_ADVICE", null);
    const director = await addStage(db, org.id, wf.id, { name: "Director", approverMode: "ROLE", approverRoleId: roleId("FINANCE_ALL") });
    expect(await namesOf(wf.id)).toEqual(["Recommending Authority", "Received & In Process", "Verified", "Director", "Payment"]);

    const snap = await resolveStagePlan(db, org.id, "PAYMENT_ADVICE", null);
    expect(snap.stagePlan.map((s) => s.name)).toEqual(["Recommending Authority", "Received & In Process", "Verified", "Director", "Payment"]);
    const request = await insertRequest({ orgId: org.id, recommendingAuthorityId: authority.id, workflowId: wf.id, stagePlan: snap.stagePlan, authorityApprovedAt: at, financeReceivedAt: at, verifiedAt: at });
    const refund = await db
      .insert(pa.paRefundRequests)
      .values({ orgId: org.id, serialNo: `R/${uniq()}`, financialYear: "2026-27", requestDate: "2026-11-02", submittedByName: "S", submittedByEmail: "s@wf.test", submittedByDepartment: "Accounts", branch: "Pune", recommendingAuthority: authority.name, authorityId: authority.id, payeeName: "P", basicAmount: "100.00", gstAmount: "18.00", totalAmount: "118.00", natureOfExpenditure: "x", fromDate: "2026-10-01", workflowId: (await resolveWorkflow(db, org.id, "REFUND", null)).id, stagePlan: [{ id: "r1", position: 1, kind: "AUTHORITY", name: "Recommending Authority" }] })
      .returning()
      .then((r) => r[0]);
    // The Director level approves (a row in the approval history).
    await db.transaction((tx) => recordApproval(tx, { orgId: org.id, request: { id: request.id }, stageId: director.id, decision: "APPROVED", actor: { memberId: finance, name: "Fin One" } }));

    const snapshot = async () => ({
      requests: await db.select().from(pa.paRequests).where(eq(pa.paRequests.orgId, org.id)),
      refunds: await db.select().from(pa.paRefundRequests).where(eq(pa.paRefundRequests.orgId, org.id)),
      approvals: await db.select().from(pa.paRequestApprovals).where(eq(pa.paRequestApprovals.orgId, org.id)),
    });
    const before = await snapshot();
    expect(before.approvals).toHaveLength(1);

    // Every kind of edit, including removing the very step the request and its approval refer to.
    const trustee = await addStage(db, org.id, wf.id, { name: "Trustee", approverMode: "REPORTING_MANAGER", afterStageId: director.id });
    await updateStage(db, org.id, director.id, { name: "Chief Director", approverMode: "DEPARTMENT_HEAD" });
    await updateStage(db, org.id, trustee.id, { isActive: false });
    const all = await stagesOf(wf.id);
    await reorderStages(db, org.id, wf.id, [all[0], all[1], all[3], all[2], all[4], all[5]].map((s) => s.id));
    await removeStage(db, org.id, trustee.id, "delete");
    await removeStage(db, org.id, director.id, "delete");
    expect(await namesOf(wf.id)).toEqual(["Recommending Authority", "Received & In Process", "Verified", "Payment"]);
    const outcome = await deleteWorkflow(db, org.id, (await createWorkflow(db, org.id, { name: "Scratch", requestType: "PAYMENT_ADVICE", departmentId: null, isActive: false })).id);
    expect(outcome.outcome).toBe("deleted");
    // The workflow the request followed is in use: it can only be switched off, not deleted.
    const refundWf = await resolveWorkflow(db, org.id, "REFUND", null);
    expect((await listWorkflows(db, org.id)).find((w) => w.id === refundWf.id)?.requestsUsing).toBe(1);

    const after = await snapshot();
    expect(after).toEqual(before);
    expect(after.requests[0].stagePlan).toEqual(snap.stagePlan);
    expect(after.requests[0].id).toBe(request.id);
    expect(refund.id).toBe(after.refunds[0].id);
    // ... and new requests get the edited steps.
    expect((await snapshotStagePlan(db, org.id, wf.id)).map((s) => s.name)).toEqual(["Recommending Authority", "Received & In Process", "Verified", "Payment"]);
  });

  it("a workflow that requests have used is switched off instead of deleted", async () => {
    const { org } = await newOrg("WFUSED");
    const authority = await addAuthority(org.id);
    const [dept] = await db.insert(pa.paDepartments).values({ orgId: org.id, name: "Accounts" }).returning();
    const own = await createWorkflow(db, org.id, { name: "Accounts", requestType: "CASH_VOUCHER", departmentId: dept.id });
    await insertRequest({ orgId: org.id, recommendingAuthorityId: authority.id, requestType: "CASH_VOUCHER", paymentMode: "CASH", workflowId: own.id, stagePlan: await snapshotStagePlan(db, org.id, own.id) });
    const r = await deleteWorkflow(db, org.id, own.id);
    expect(r.outcome).toBe("deactivated");
    expect(r.workflow.isActive).toBe(false);
    expect((await listWorkflows(db, org.id)).find((w) => w.id === own.id)).toMatchObject({ isActive: false, requestsUsing: 1 });
  });

  // -------------------------------------------------------------------------------------------------
  it("organisation A cannot read or change organisation B's workflows, steps, people, roles or departments", async () => {
    const a = await newOrg("WFISOA");
    const b = await newOrg("WFISOB");
    const bWf = await resolveWorkflow(db, b.org.id, "PAYMENT_ADVICE", null);
    const bStages = await stagesOf(bWf.id);
    const bMember = await addPerson(b.org.id, "Bee Person", b.roleId("FINANCE_ALL"));
    const aMember = await addPerson(a.org.id, "Aye Person", a.roleId("FINANCE_ALL"));
    const [bDept] = await db.insert(pa.paDepartments).values({ orgId: b.org.id, name: "B Dept" }).returning();
    const aWf = await resolveWorkflow(db, a.org.id, "PAYMENT_ADVICE", null);
    const snapB = async () => ({ wfs: await db.select().from(pa.paWorkflows).where(eq(pa.paWorkflows.orgId, b.org.id)), stages: await db.select().from(pa.paWorkflowStages).where(eq(pa.paWorkflowStages.orgId, b.org.id)).orderBy(pa.paWorkflowStages.id) });
    const before = await snapB();

    const refused = /could not be found|work in this organisation|role of this organisation|department of this organisation/;
    await expect(renameWorkflow(db, a.org.id, bWf.id, "Hijacked")).rejects.toThrow(refused);
    await expect(setWorkflowActive(db, a.org.id, bWf.id, false)).rejects.toThrow(refused);
    await expect(deleteWorkflow(db, a.org.id, bWf.id)).rejects.toThrow(refused);
    await expect(addStage(db, a.org.id, bWf.id, { name: "Sneaky", approverMode: "REPORTING_MANAGER" })).rejects.toThrow(refused);
    await expect(updateStage(db, a.org.id, bStages[1].id, { name: "Hijacked" })).rejects.toThrow(refused);
    await expect(removeStage(db, a.org.id, bStages[1].id, "delete")).rejects.toThrow(refused);
    await expect(removeStage(db, a.org.id, bStages[1].id, "deactivate")).rejects.toThrow(refused);
    await expect(reorderStages(db, a.org.id, bWf.id, bStages.map((s) => s.id).reverse())).rejects.toThrow(refused);
    await expect(snapshotStagePlan(db, a.org.id, bWf.id)).rejects.toThrow(refused);
    await expect(createWorkflow(db, a.org.id, { name: "Copy of B", requestType: "PAYMENT_ADVICE", departmentId: null, copyFromWorkflowId: bWf.id, isActive: false })).rejects.toThrow(refused);
    expect(await getWorkflowDetail(db, a.org.id, bWf.id)).toBeNull();
    expect((await listWorkflows(db, a.org.id)).some((w) => w.id === bWf.id)).toBe(false);

    // Ids of the other organisation's people, roles and departments are refused too.
    await expect(addStage(db, a.org.id, aWf.id, { name: "Level", approverMode: "USER", approverMemberId: bMember })).rejects.toThrow(refused);
    await expect(addStage(db, a.org.id, aWf.id, { name: "Level", approverMode: "ROLE", approverRoleId: b.roleId("FINANCE_ALL") })).rejects.toThrow(refused);
    await expect(addStage(db, a.org.id, aWf.id, { name: "Level", approverMode: "REPORTING_MANAGER", alternateMemberId: bMember })).rejects.toThrow(refused);
    await expect(createWorkflow(db, a.org.id, { name: "Dept of B", requestType: "PAYMENT_ADVICE", departmentId: bDept.id })).rejects.toThrow(refused);
    const mine = await addStage(db, a.org.id, aWf.id, { name: "Mine", approverMode: "USER", approverMemberId: aMember });
    await expect(updateStage(db, a.org.id, mine.id, { approverMemberId: bMember })).rejects.toThrow(refused);
    await expect(updateStage(db, a.org.id, mine.id, { approverMode: "ROLE", approverRoleId: b.roleId("FINANCE_ALL") })).rejects.toThrow(refused);

    // Nothing of B's changed.
    expect(await snapB()).toEqual(before);
    // A person from another organisation is never an approver, even if a stored step names them.
    const stage: pa.StagePlanItem = { id: "x", position: 2, kind: "APPROVAL", name: "L", approverMode: "USER", approverMemberId: bMember };
    expect(await approverCandidates(db, a.org.id, stage, {})).toEqual([]);
    expect(await canMemberActOnStage(db, a.org.id, bMember, stage, {})).toBe(false);
  });

  // -------------------------------------------------------------------------------------------------
  it("reordering keeps positions unique and 1..n, refuses an order the pipeline cannot run, and survives two edits at once", async () => {
    const { org, roleId } = await newOrg("WFORDER");
    const wf = await resolveWorkflow(db, org.id, "PAYMENT_ADVICE", null);
    const m = await addPerson(org.id, "Order Person", roleId("FINANCE_ALL"));
    const a = await addStage(db, org.id, wf.id, { name: "Level A", approverMode: "USER", approverMemberId: m });
    const b = await addStage(db, org.id, wf.id, { name: "Level B", approverMode: "ROLE", approverRoleId: roleId("FINANCE_ALL"), afterStageId: a.id });
    const c = await addStage(db, org.id, wf.id, { name: "Level C", approverMode: "REPORTING_MANAGER" });
    expect(await namesOf(wf.id)).toEqual(["Recommending Authority", "Received & In Process", "Verified", "Level A", "Level B", "Level C", "Payment"]);
    const positions = async () => (await stagesOf(wf.id)).map((s) => s.position);
    expect(await positions()).toEqual([1, 2, 3, 4, 5, 6, 7]);

    const [auth, recv, ver, , , , pay] = await stagesOf(wf.id);
    // Move levels between the typed steps (typed steps keep their relative order).
    await reorderStages(db, org.id, wf.id, [auth.id, c.id, recv.id, b.id, ver.id, a.id, pay.id]);
    expect(await namesOf(wf.id)).toEqual(["Recommending Authority", "Level C", "Received & In Process", "Level B", "Verified", "Level A", "Payment"]);
    expect(await positions()).toEqual([1, 2, 3, 4, 5, 6, 7]);

    const before = await namesOf(wf.id);
    const wrong = [
      [recv.id, auth.id, ver.id, pay.id, a.id, b.id, c.id], // authority not first, payment not last
      [auth.id, ver.id, recv.id, a.id, b.id, c.id, pay.id], // Verified before Received
      [auth.id, recv.id, ver.id, a.id, b.id, pay.id, c.id], // a level after Payment
      [auth.id, recv.id, ver.id, a.id, b.id, c.id], // a step missing
      [auth.id, auth.id, recv.id, ver.id, a.id, b.id, pay.id], // a step twice
    ];
    for (const order of wrong) await expect(reorderStages(db, org.id, wf.id, order)).rejects.toThrow();
    expect(await namesOf(wf.id)).toEqual(before);
    expect(await positions()).toEqual([1, 2, 3, 4, 5, 6, 7]);

    // Two people reordering at the same time: both succeed one after the other, positions stay unique.
    const order1 = [auth.id, recv.id, a.id, ver.id, b.id, c.id, pay.id];
    const order2 = [auth.id, recv.id, ver.id, c.id, b.id, a.id, pay.id];
    const results = await Promise.allSettled([reorderStages(db, org.id, wf.id, order1), reorderStages(db, org.id, wf.id, order2)]);
    expect(results.every((r) => r.status === "fulfilled")).toBe(true);
    expect(await positions()).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect([order1, order2].map((o) => o.join())).toContain((await stagesOf(wf.id)).map((s) => s.id).join());

    // Removing a step closes the gap; switched-off steps keep their place.
    await updateStage(db, org.id, b.id, { isActive: false });
    await removeStage(db, org.id, c.id, "delete");
    expect(await positions()).toEqual([1, 2, 3, 4, 5, 6]);
    expect((await snapshotStagePlan(db, org.id, wf.id)).map((s) => [s.position, s.name])).toEqual(expect.arrayContaining([[1, "Recommending Authority"]]));
    const plan = await snapshotStagePlan(db, org.id, wf.id);
    expect(plan.map((s) => s.position)).toEqual(plan.map((_, i) => i + 1));
    expect(plan.some((s) => s.name === "Level B")).toBe(false);
    await updateStage(db, org.id, b.id, { isActive: true });
    expect((await snapshotStagePlan(db, org.id, wf.id)).some((s) => s.name === "Level B")).toBe(true);
  });

  it("the original steps cannot be removed, switched off or moved out of order; they can be renamed", async () => {
    const { org } = await newOrg("WFTYPED");
    const wf = await resolveWorkflow(db, org.id, "CASH_VOUCHER", null);
    const [auth, recv, ver, pay] = await stagesOf(wf.id);
    for (const s of [auth, recv, ver, pay]) {
      await expect(removeStage(db, org.id, s.id, "delete")).rejects.toThrow();
      await expect(removeStage(db, org.id, s.id, "deactivate")).rejects.toThrow(/can't be switched off/);
      await expect(updateStage(db, org.id, s.id, { isActive: false })).rejects.toThrow(/can't be switched off/);
    }
    expect((await updateStage(db, org.id, ver.id, { name: "Checked" })).name).toBe("Checked");
    await expect(updateStage(db, org.id, ver.id, { name: "Payment" })).rejects.toThrow(/Two steps are called/);
    await expect(updateStage(db, org.id, ver.id, { name: "  " })).rejects.toThrow(/needs a name/);
    // Approver details are ignored on a typed step.
    const kept = await updateStage(db, org.id, recv.id, { approverMode: "USER", approverMemberId: null });
    expect(kept.approverMode).toBeNull();
    // A new level needs an approver, and can't be added after Payment.
    await expect(addStage(db, org.id, wf.id, { name: "No one" })).rejects.toThrow(/who approves/);
    await expect(addStage(db, org.id, wf.id, { name: "After pay", approverMode: "DEPARTMENT_HEAD", afterStageId: pay.id })).rejects.toThrow(/Payment step must be the last/);
    // A refund workflow takes only approval levels.
    const refund = await resolveWorkflow(db, org.id, "REFUND", null);
    await expect(addStage(db, org.id, refund.id, { kind: "VERIFY", name: "Verified" })).rejects.toThrow(/no Finance steps/);
    const level = await addStage(db, org.id, refund.id, { name: "Chairman", approverMode: "DEPARTMENT_HEAD" });
    expect(await kindsOf(refund.id)).toEqual(["AUTHORITY", "APPROVAL"]);
    expect(level.position).toBe(2);
  });

  // -------------------------------------------------------------------------------------------------
  it("works out the approver for each mode, including the alternate", async () => {
    const { org, roleId } = await newOrg("WFWHO");
    const authority = await addAuthority(org.id);
    const [accounts] = await db.insert(pa.paDepartments).values({ orgId: org.id, name: "Accounts" }).returning();
    const emp = async (fullName: string, email: string | null, extra: Partial<typeof pa.paEmployees.$inferInsert> = {}) => (await db.insert(pa.paEmployees).values({ orgId: org.id, fullName, email, ...extra }).returning())[0];
    const managerEmp = await emp("Manager Emp", "manager@wf.test");
    const headEmp = await emp("Head Emp", "head@wf.test");
    const submitterEmp = await emp("Submitter Emp", "submitter@wf.test", { departmentId: accounts.id, reportingManagerId: managerEmp.id });
    const lonelyEmp = await emp("Lonely Emp", "lonely@wf.test");
    await db.update(pa.paDepartments).set({ headEmployeeId: headEmp.id }).where(eq(pa.paDepartments.id, accounts.id));

    const employee = roleId("EMPLOYEE");
    const fin1 = await addPerson(org.id, "Fin One", roleId("FINANCE_ALL"));
    const fin2 = await addPerson(org.id, "Fin Two", roleId("FINANCE_ALL"));
    const finOff = await addPerson(org.id, "Fin Off", roleId("FINANCE_ALL"));
    const manager = await addPerson(org.id, "The Manager", employee, { employeeId: managerEmp.id });
    const head = await addPerson(org.id, "The Head", employee, { employeeId: headEmp.id });
    const submitter = await addPerson(org.id, "The Submitter", employee, { employeeId: submitterEmp.id });
    const lonely = await addPerson(org.id, "The Lonely", employee, { employeeId: lonelyEmp.id });
    const alternate = await addPerson(org.id, "The Alternate", employee);
    const specific = await addPerson(org.id, "Specific Person", employee);
    const authorityPerson = await addPerson(org.id, "The Authority", roleId("AUTHORITY"), { authorityId: authority.id });
    await db.update(pa.paOrgMembers).set({ isActive: false }).where(eq(pa.paOrgMembers.id, finOff));

    const level = (over: Partial<pa.StagePlanItem>): pa.StagePlanItem => ({ id: `lvl-${uniq()}`, position: 2, kind: "APPROVAL", name: "Level", ...over });
    const ids = async (stage: pa.StagePlanItem, request = {}) => (await approverCandidates(db, org.id, stage, request)).map((c) => `${c.memberId}:${c.via}`).sort();
    const sorted = (...x: string[]) => x.sort();

    // USER: exactly that member; the alternate may act in their place.
    expect(await ids(level({ approverMode: "USER", approverMemberId: specific }))).toEqual([`${specific}:PRIMARY`]);
    expect(await ids(level({ approverMode: "USER", approverMemberId: specific, alternateMemberId: alternate }))).toEqual(sorted(`${specific}:PRIMARY`, `${alternate}:ALTERNATE`));
    expect(await canMemberActOnStage(db, org.id, alternate, level({ approverMode: "USER", approverMemberId: specific, alternateMemberId: alternate }), {})).toBe(true);
    expect(await canMemberActOnStage(db, org.id, manager, level({ approverMode: "USER", approverMemberId: specific, alternateMemberId: alternate }), {})).toBe(false);
    // A person who has left (inactive membership) is not an approver, but the alternate still is.
    expect(await ids(level({ approverMode: "USER", approverMemberId: finOff, alternateMemberId: alternate }))).toEqual([`${alternate}:ALTERNATE`]);

    // ROLE: every ACTIVE member holding the role.
    expect(await ids(level({ approverMode: "ROLE", approverRoleId: roleId("FINANCE_ALL") }))).toEqual(sorted(`${fin1}:PRIMARY`, `${fin2}:PRIMARY`));
    expect(await ids(level({ approverMode: "ROLE", approverRoleId: roleId("FINANCE_ALL"), alternateMemberId: alternate }))).toEqual(sorted(`${fin1}:PRIMARY`, `${fin2}:PRIMARY`, `${alternate}:ALTERNATE`));
    // If the alternate already holds the role they are listed once, as primary.
    expect(await ids(level({ approverMode: "ROLE", approverRoleId: roleId("FINANCE_ALL"), alternateMemberId: fin1 }))).toEqual(sorted(`${fin1}:PRIMARY`, `${fin2}:PRIMARY`));

    // REPORTING_MANAGER: the member linked to the submitter's reporting manager.
    const viaMember = { submittedByMemberId: submitter };
    expect(await ids(level({ approverMode: "REPORTING_MANAGER" }), viaMember)).toEqual([`${manager}:PRIMARY`]);
    expect(await ids(level({ approverMode: "REPORTING_MANAGER" }), { submittedByEmail: " Submitter@WF.test " })).toEqual([`${manager}:PRIMARY`]);
    expect(await ids(level({ approverMode: "REPORTING_MANAGER", alternateMemberId: alternate }), viaMember)).toEqual(sorted(`${manager}:PRIMARY`, `${alternate}:ALTERNATE`));
    // No manager known: nobody (the alternate can still act).
    expect(await ids(level({ approverMode: "REPORTING_MANAGER" }), { submittedByMemberId: lonely })).toEqual([]);
    expect(await ids(level({ approverMode: "REPORTING_MANAGER" }), { submittedByEmail: "nobody@wf.test" })).toEqual([]);
    expect(await ids(level({ approverMode: "REPORTING_MANAGER", alternateMemberId: alternate }), {})).toEqual([`${alternate}:ALTERNATE`]);

    // DEPARTMENT_HEAD: the member linked to the department's head, the department read from the form's text or the submitter's record.
    expect(await ids(level({ approverMode: "DEPARTMENT_HEAD" }), { submittedByDepartment: "  accounts" })).toEqual([`${head}:PRIMARY`]);
    expect(await ids(level({ approverMode: "DEPARTMENT_HEAD" }), { submittedByMemberId: submitter, submittedByDepartment: "Unknown dept" })).toEqual([`${head}:PRIMARY`]);
    expect(await ids(level({ approverMode: "DEPARTMENT_HEAD", alternateMemberId: alternate }), { submittedByDepartment: "Accounts" })).toEqual(sorted(`${head}:PRIMARY`, `${alternate}:ALTERNATE`));
    expect(await ids(level({ approverMode: "DEPARTMENT_HEAD" }), { submittedByDepartment: "Nowhere" })).toEqual([]);

    // AUTHORITY step: the people linked to the request's authority. Finance steps have no assigned person.
    const authorityStage: pa.StagePlanItem = { id: "a", position: 1, kind: "AUTHORITY", name: "Recommending Authority" };
    expect(await ids(authorityStage, { recommendingAuthorityId: authority.id })).toEqual([`${authorityPerson}:PRIMARY`]);
    expect(await ids(authorityStage, { authorityId: authority.id })).toEqual([`${authorityPerson}:PRIMARY`]);
    expect(await ids(authorityStage, {})).toEqual([]);
    expect(await ids({ id: "r", position: 2, kind: "RECEIVE", name: "Received" })).toEqual([]);

    const mixed = level({ approverMode: "NOPE" as never });
    expect(await ids(mixed)).toEqual([]);
    const cand = (await approverCandidates(db, org.id, level({ approverMode: "USER", approverMemberId: specific }), {}))[0];
    expect(cand).toMatchObject({ memberId: specific, name: "Specific Person", via: "PRIMARY" });
    expect(cand.email).toMatch(/@wf\.test$/);
  });

  // -------------------------------------------------------------------------------------------------
  it("records approvals: guarded by the plan and by who is assigned, with the level's name copied and history kept", async () => {
    const { org, roleId } = await newOrg("WFREC");
    const b = await newOrg("WFRECB");
    const authority = await addAuthority(org.id);
    const finance = await addPerson(org.id, "Approver One", roleId("FINANCE_ALL"));
    const outsider = await addPerson(org.id, "Not Assigned", roleId("EMPLOYEE"));
    const bPerson = await addPerson(b.org.id, "B Person", b.roleId("FINANCE_ALL"));
    const wf = await resolveWorkflow(db, org.id, "PAYMENT_ADVICE", null);
    const director = await addStage(db, org.id, wf.id, { name: "Director", approverMode: "ROLE", approverRoleId: roleId("FINANCE_ALL"), afterStageId: (await stagesOf(wf.id))[0].id });
    const snap = await resolveStagePlan(db, org.id, "PAYMENT_ADVICE", null);
    expect(snap.stagePlan.map((s) => s.name)).toEqual(["Recommending Authority", "Director", "Received & In Process", "Verified", "Payment"]);
    const req = await insertRequest({ orgId: org.id, recommendingAuthorityId: authority.id, workflowId: wf.id, stagePlan: snap.stagePlan });
    const act = (over: Partial<Parameters<typeof recordApproval>[1]> = {}) =>
      db.transaction((tx) => recordApproval(tx, { orgId: org.id, request: { id: req.id }, stageId: director.id, decision: "APPROVED", actor: { memberId: finance, name: "Approver One" }, ...over }));

    // The authority has not recommended yet.
    await expect(act()).rejects.toThrow(/Awaiting Recommending Authority recommendation first/);
    await db.update(pa.paRequests).set({ authorityApprovedAt: at }).where(eq(pa.paRequests.id, req.id));
    // Not the assigned approver, wrong organisation, wrong stage, missing remarks.
    await expect(act({ actor: { memberId: outsider, name: "Not Assigned" } })).rejects.toThrow(/not one of the people assigned/);
    await expect(act({ actor: { memberId: bPerson, name: "B Person" } })).rejects.toThrow(/not one of the people assigned/);
    await expect(db.transaction((tx) => recordApproval(tx, { orgId: b.org.id, request: { id: req.id }, stageId: director.id, decision: "APPROVED", actor: { memberId: bPerson, name: "B" } }))).rejects.toThrow(/could not be found/);
    await expect(act({ stageId: "not-a-stage" })).rejects.toThrow(/do not include that level/);
    await expect(act({ stageId: snap.stagePlan[0].id })).rejects.toThrow(/Only the approval levels/);
    await expect(act({ decision: "SENT_BACK" })).rejects.toThrow(/what the submitter should correct/);
    await expect(act({ decision: "REJECTED", remarks: "   " })).rejects.toThrow(/reason for rejecting/);
    await expect(act({ decision: "MAYBE" as never })).rejects.toThrow(/Approve, Send back or Reject/);
    expect(await listApprovals(db, org.id, req.id)).toEqual([]);

    // Rename the level afterwards: the request keeps the name it was submitted with, so the row says "Director".
    await updateStage(db, org.id, director.id, { name: "Chief Director" });
    const ok = await act();
    expect(ok).toMatchObject({ revision: 0, decision: "APPROVED", stage: { name: "Director", position: 2 } });
    expect(ok.effect).toMatchObject({ kind: "NEXT_STAGE", next: { kind: "RECEIVE" } });
    const [saved] = await listApprovals(db, org.id, req.id);
    expect(saved).toMatchObject({ stageId: director.id, stageName: "Director", position: 2, decision: "APPROVED", actedByName: "Approver One", actedByMemberId: finance, remarks: null, revision: 0 });
    // Decided once per round.
    await expect(act()).rejects.toThrow(/already been given|already been decided/);
    expect(await listApprovals(db, org.id, req.id)).toHaveLength(1);

    // Send-back / reject are recorded and reported; the request itself is untouched (the caller applies the original behaviour).
    const req2 = await insertRequest({ orgId: org.id, recommendingAuthorityId: authority.id, workflowId: wf.id, stagePlan: snap.stagePlan, authorityApprovedAt: at });
    const sent = await db.transaction((tx) => recordApproval(tx, { orgId: org.id, request: { id: req2.id }, stageId: director.id, decision: "SENT_BACK", remarks: "  Attach the quotation  ", actor: { memberId: finance, name: "Approver One" } }));
    expect(sent.effect).toEqual({ kind: "SEND_BACK" });
    expect((await listApprovals(db, org.id, req2.id))[0]).toMatchObject({ decision: "SENT_BACK", remarks: "Attach the quotation" });
    expect((await db.select().from(pa.paRequests).where(eq(pa.paRequests.id, req2.id)))[0].status).toBe("SUBMITTED");
    // Once the caller has sent it back, nothing more can be recorded until it is resubmitted.
    await db.update(pa.paRequests).set({ status: "SENT_BACK" }).where(eq(pa.paRequests.id, req2.id));
    await expect(db.transaction((tx) => recordApproval(tx, { orgId: org.id, request: { id: req2.id }, stageId: director.id, decision: "APPROVED", actor: { memberId: finance, name: "x" } }))).rejects.toThrow(/sent back/);
    // Resubmission: a new round. The old decision does not count; every level asks again; history keeps both rounds.
    await db.update(pa.paRequests).set({ status: "SUBMITTED", revisionCount: 1, authorityApprovedAt: at }).where(eq(pa.paRequests.id, req2.id));
    const again = await db.transaction((tx) => recordApproval(tx, { orgId: org.id, request: { id: req2.id }, stageId: director.id, decision: "REJECTED", remarks: "Not justified", actor: { memberId: finance, name: "Approver One" } }));
    expect(again).toMatchObject({ revision: 1, effect: { kind: "REJECT" } });
    // (the caller applies the original final reject in the same transaction)
    await db.update(pa.paRequests).set({ status: "REJECTED" }).where(eq(pa.paRequests.id, req2.id));
    expect((await listApprovals(db, org.id, req2.id)).map((r) => [r.revision, r.decision])).toEqual([[0, "SENT_BACK"], [1, "REJECTED"]]);
    expect((await approvalRecordsFor(db, org.id, [req.id, req2.id])).get(req2.id)).toHaveLength(2);
    expect((await approvalRecordsFor(db, b.org.id, [req.id])).size).toBe(0);

    // Waiting-for-me lists and the tab counter.
    const req3 = await insertRequest({ orgId: org.id, recommendingAuthorityId: authority.id, workflowId: wf.id, stagePlan: snap.stagePlan, authorityApprovedAt: at });
    const pending = await pendingApprovalsForMember(db, org.id, finance);
    expect(pending.map((p) => p.id)).toEqual([req3.id]);
    expect(pending[0]).toMatchObject({ kind: "REQUEST", stage: { name: "Director" } });
    expect(await pendingApprovalsForMember(db, org.id, outsider)).toEqual([]);
    expect(await pendingApprovalsForMember(db, b.org.id, bPerson)).toEqual([]);
    expect(await maxApprovalLevelsInFlight(db, org.id)).toBe(1);
    expect(await maxApprovalLevelsInFlight(db, b.org.id)).toBe(0);
  });

  it("works for refunds too: the authority's recommendation, then the extra levels", async () => {
    const { org, roleId } = await newOrg("WFREF");
    const authority = await addAuthority(org.id);
    const finance = await addPerson(org.id, "Refund Approver", roleId("FINANCE_ALL"));
    const wf = await resolveWorkflow(db, org.id, "REFUND", null);
    const level = await addStage(db, org.id, wf.id, { name: "Chairman", approverMode: "USER", approverMemberId: finance });
    const { stagePlan } = await resolveStagePlan(db, org.id, "REFUND", null);
    const [refund] = await db
      .insert(pa.paRefundRequests)
      .values({ orgId: org.id, serialNo: `R/${uniq()}`, financialYear: "2026-27", requestDate: "2026-11-02", submittedByName: "S", submittedByEmail: "s@wf.test", submittedByDepartment: "Accounts", branch: "Pune", recommendingAuthority: authority.name, authorityId: authority.id, payeeName: "P", basicAmount: "100.00", gstAmount: "18.00", totalAmount: "118.00", natureOfExpenditure: "x", fromDate: "2026-10-01", workflowId: wf.id, stagePlan })
      .returning();
    const act = () => db.transaction((tx) => recordApproval(tx, { orgId: org.id, request: { id: refund.id, kind: "REFUND" }, stageId: level.id, decision: "APPROVED", actor: { memberId: finance, name: "Refund Approver" } }));
    await expect(act()).rejects.toThrow(/Awaiting Recommending Authority/);
    await db.insert(pa.paRefundReviews).values({ refundId: refund.id, orgId: org.id, decision: "RECOMMENDED", decidedByName: "Secretary General" });
    expect(await pendingApprovalsForMember(db, org.id, finance)).toMatchObject([{ kind: "REFUND", id: refund.id }]);
    const done = await act();
    expect(done.effect).toEqual({ kind: "CHAIN_COMPLETE" });
    expect(await listApprovals(db, org.id, refund.id)).toEqual([]); // listApprovals is for requests; refunds have their own list
    expect(await listRefundApprovals(db, org.id, refund.id)).toMatchObject([{ stageName: "Chairman", decision: "APPROVED", actedByMemberId: finance }]);
    const stored = await db.select().from(pa.paRequestApprovals).where(eq(pa.paRequestApprovals.refundId, refund.id));
    expect(stored[0].requestId).toBeNull();
    expect(await pendingApprovalsForMember(db, org.id, finance)).toEqual([]);
  });

  // -------------------------------------------------------------------------------------------------
  it("the SQL stage tabs put every request in the same tab as the pure pipeline derivation", async () => {
    const { org, roleId } = await newOrg("WFTABS");
    const other = await newOrg("WFTABS2");
    const authority = await addAuthority(org.id);
    const finance = await addPerson(org.id, "Tab Approver", roleId("FINANCE_ALL"));
    const wf = await resolveWorkflow(db, org.id, "PAYMENT_ADVICE", null);
    const first = (await stagesOf(wf.id))[0];
    const director = await addStage(db, org.id, wf.id, { name: "Director", approverMode: "USER", approverMemberId: finance, afterStageId: first.id });
    const trustee = await addStage(db, org.id, wf.id, { name: "Trustee", approverMode: "USER", approverMemberId: finance, afterStageId: (await stagesOf(wf.id)).find((s) => s.kind === "RECEIVE")!.id });
    const levelled = (await resolveStagePlan(db, org.id, "PAYMENT_ADVICE", null)).stagePlan;
    expect(levelled.map((s) => s.kind)).toEqual(["AUTHORITY", "APPROVAL", "RECEIVE", "APPROVAL", "VERIFY", "PAYMENT"]);

    const D = at;
    type Case = { name: string; plan: pa.StagePlanItem[]; over: Partial<typeof pa.paRequests.$inferInsert>; approve?: { stageId: string; revision?: number; decision?: string }[] };
    const cases: Case[] = [];
    const states: [string, Partial<typeof pa.paRequests.$inferInsert>][] = [
      ["waiting authority", {}],
      ["awaiting finance", { authorityApprovedAt: D }],
      ["received", { authorityApprovedAt: D, financeReceivedAt: D }],
      ["verified neft", { authorityApprovedAt: D, financeReceivedAt: D, verifiedAt: D }],
      ["verified cash", { authorityApprovedAt: D, financeReceivedAt: D, verifiedAt: D, paymentMode: "CASH", requestType: "CASH_VOUCHER" }],
      ["partial neft", { authorityApprovedAt: D, financeReceivedAt: D, verifiedAt: D, totalPaid: "25.00" }],
      ["paid neft", { status: "APPROVED", authorityApprovedAt: D, financeReceivedAt: D, verifiedAt: D, totalPaid: "1000.00" }],
      ["paid cash", { status: "APPROVED", paymentMode: "CASH", requestType: "CASH_VOUCHER", authorityApprovedAt: D, financeReceivedAt: D, verifiedAt: D, paymentDoneAt: D }],
      ["sent back", { status: "SENT_BACK", authorityApprovedAt: D }],
      ["rejected", { status: "REJECTED" }],
    ];
    // The default plan, a request with no stored plan (created before workflows existed), and an empty-array plan behave alike.
    for (const [name, over] of states) {
      cases.push({ name: `default ${name}`, plan: [...DEFAULT_STAGE_PLAN], over });
      cases.push({ name: `no plan ${name}`, plan: [], over });
    }
    // The plan with two extra levels.
    const [dirId, truId] = [director.id, trustee.id];
    cases.push({ name: "levels: waiting authority", plan: levelled, over: {} });
    cases.push({ name: "levels: waiting director", plan: levelled, over: { authorityApprovedAt: D } });
    cases.push({ name: "levels: director done", plan: levelled, over: { authorityApprovedAt: D }, approve: [{ stageId: dirId }] });
    cases.push({ name: "levels: director sent back in an old round", plan: levelled, over: { authorityApprovedAt: D, revisionCount: 1 }, approve: [{ stageId: dirId, revision: 0 }] });
    cases.push({ name: "levels: director approved this round", plan: levelled, over: { authorityApprovedAt: D, revisionCount: 1 }, approve: [{ stageId: dirId, revision: 1 }] });
    cases.push({ name: "levels: a SENT_BACK row is not an approval", plan: levelled, over: { authorityApprovedAt: D }, approve: [{ stageId: dirId, decision: "SENT_BACK" }] });
    cases.push({ name: "levels: waiting trustee", plan: levelled, over: { authorityApprovedAt: D, financeReceivedAt: D }, approve: [{ stageId: dirId }] });
    cases.push({ name: "levels: verify after trustee", plan: levelled, over: { authorityApprovedAt: D, financeReceivedAt: D }, approve: [{ stageId: dirId }, { stageId: truId }] });
    cases.push({ name: "levels: ready for payment", plan: levelled, over: { authorityApprovedAt: D, financeReceivedAt: D, verifiedAt: D }, approve: [{ stageId: dirId }, { stageId: truId }] });
    cases.push({ name: "levels: partial", plan: levelled, over: { authorityApprovedAt: D, financeReceivedAt: D, verifiedAt: D, totalPaid: "10.00" }, approve: [{ stageId: dirId }, { stageId: truId }] });
    cases.push({ name: "levels: paid", plan: levelled, over: { status: "APPROVED", authorityApprovedAt: D, financeReceivedAt: D, verifiedAt: D }, approve: [{ stageId: dirId }, { stageId: truId }] });
    cases.push({ name: "levels: sent back", plan: levelled, over: { status: "SENT_BACK", authorityApprovedAt: D }, approve: [] });

    const made: { id: string; plan: pa.StagePlanItem[]; name: string }[] = [];
    for (const c of cases) {
      const r = await insertRequest({ orgId: org.id, recommendingAuthorityId: authority.id, stagePlan: c.plan, ...c.over });
      for (const a of c.approve ?? []) {
        const stage = levelled.find((s) => s.id === a.stageId)!;
        await db.insert(pa.paRequestApprovals).values({ orgId: org.id, requestId: r.id, revision: a.revision ?? c.over.revisionCount ?? 0, stageId: stage.id, stageName: stage.name, position: stage.position, decision: a.decision ?? "APPROVED", actedByName: "X", actedByMemberId: finance });
      }
      made.push({ id: r.id, plan: c.plan, name: c.name });
    }
    // An approval row filed under another organisation never counts, even if it names this request and its stage.
    const waitingDirector = made.find((m) => m.name === "levels: waiting director")!;
    await db.insert(pa.paRequestApprovals).values({ orgId: other.org.id, requestId: waitingDirector.id, revision: 0, stageId: dirId, stageName: "Director", position: 2, decision: "APPROVED", actedByName: "X" });

    const stored = await db.select().from(pa.paRequests).where(eq(pa.paRequests.orgId, org.id));
    const records = await approvalRecordsFor(db, org.id, stored.map((r) => r.id));
    const expectedTab = new Map(
      stored.map((r) => {
        const info = pipelineStageInfo(rowOf(r), r.stagePlan, records.get(r.id) ?? []);
        return [r.id, info.tab] as const;
      }),
    );
    const tabs: StageTab[] = [...STAGE_TABS.filter((t) => t !== "all"), approvalTab(1), approvalTab(2), approvalTab(3)];
    const seen = new Set<string>();
    for (const tab of tabs) {
      const got = (await db.select({ id: pa.paRequests.id }).from(pa.paRequests).where(and(eq(pa.paRequests.orgId, org.id), stageCondition(tab)))).map((r) => r.id).sort();
      const want = [...expectedTab.entries()].filter(([, t]) => t === tab).map(([id]) => id).sort();
      expect(got, `tab ${tab}`).toEqual(want);
      got.forEach((id) => {
        expect(seen.has(id), `request in two tabs: ${made.find((m) => m.id === id)?.name}`).toBe(false);
        seen.add(id);
      });
    }
    // 'all' adds no condition; every request that is not "all steps complete" sits in exactly one tab.
    expect((await db.select({ id: pa.paRequests.id }).from(pa.paRequests).where(and(eq(pa.paRequests.orgId, org.id), stageCondition("all")))).length).toBe(stored.length);
    expect(seen.size).toBe(stored.length);
    // The original tabs for the default plan, written out (the original buildTabCondition).
    const count = async (tab: StageTab, prefix: string) =>
      (await db.select({ id: pa.paRequests.id }).from(pa.paRequests).where(and(eq(pa.paRequests.orgId, org.id), stageCondition(tab), inArray(pa.paRequests.id, made.filter((m) => m.name.startsWith(prefix)).map((m) => m.id))))).length;
    for (const prefix of ["default ", "no plan "]) {
      expect(await count("waiting_authority", prefix)).toBe(1);
      expect(await count("awaiting_finance", prefix)).toBe(1);
      expect(await count("received_in_process", prefix)).toBe(1);
      expect(await count("verified_ready_payment", prefix)).toBe(2); // NEFT verified + Cash verified
      expect(await count("partial_payment_done", prefix)).toBe(1);
      expect(await count("fully_payment_settled", prefix)).toBe(1);
      expect(await count("payment_done", prefix)).toBe(1);
      expect(await count("sent_back", prefix)).toBe(1);
      expect(await count("rejected", prefix)).toBe(1);
    }
  });
});
