import "server-only";
import type { AprAttachmentSlot, AprRequestStatus, AprRequestStep, AprRequestType, BudgetDetails } from "./types";
import { ApprovalsError } from "./errors";
import { appForType } from "./approvals.manifest";
import { budgetIdOf, budgetRequestNo, linesTotal, nextBudgetSerial, nextRevisionNo, revisionBase, revisionBlocker, revisionRequestNo, waitingRevision, type BudgetLine } from "./budget";
import { commentRequired, escalationApprover, formatRequestNo, planProblemMessage, planSteps, TYPE_LABEL, wrongFormMessage, type ExpenditureForm } from "./calc";
import { checkFilesReady, claimFiles, releaseFiles } from "./files";
import { resolveCustomAnswers } from "./form-config";
import type { CustomAnswers } from "./form-fields";
import { financialYearOf, formatINR, todayIST } from "./format";
import { branchById, getDirectoryUsers, listUsers, roleApprovers, type ApprovalsUser } from "./host-adapter";
import { branchAnswer, needsBranch, type BranchAnswer } from "./expense-branch";
import { resolveDepartment } from "./departments";
import { retiredBudgetIds } from "./budget-delete";
import { watcherIdsFor } from "./watchers";
import { watcherNoticeTitle, watcherRecipients } from "./watching";
import { notify } from "./notify";
import { canSeeRequest } from "./request-queries";
import type { BudgetRequestInput, BudgetRevisionInput, HrRequestInput, LargeExpenditureInput, ResubmitInput, SmallExpenditureInput } from "./request-schemas";
import { getSettings } from "./settings";
import { logError } from "./host/log-error";
import * as store from "./store/request-writes";

/**
 * Submitting, deciding and withdrawing requests. The database driver has no multi-statement transactions, so each flow is ordered to
 * stay safe on its own:
 *  - A new request is written as a "draft" that nobody can see, and only becomes "pending" in its last write. If anything before that
 *    fails the draft is deleted, so a half-saved request never shows up.
 *  - A decision is claimed by one conditional update on the approver's step. Only the first of two people clicking at the same moment
 *    gets it; the other is told the request was already decided.
 * Every action writes a row to apr_approval_events (the request's history) and tells the people concerned.
 *
 * Every database statement of the original goes through lib/approvals/store/request-writes.ts (not connected in ERP1: reads answer "nothing
 * stored", writes are refused with a 503); the order of operations, the guards and the messages are the original's.
 */

/** The letters each kind of request starts its number with. */
const REQUEST_PREFIX = { hr: "HR", expenditure_large: "EXP", expenditure_small: "EXB", budget: "BUD" } as const;

type Slot = AprAttachmentSlot;
type Prepared = {
  type: AprRequestType;
  requesterName: string;
  requesterEmail: string;
  requestedAt: Date;
  amountPaise: number | null;
  overBudget: boolean;
  files: { slot: Slot; fileId: string }[];
  /** The answers to the extra fields of the form, already checked (see resolveCustomAnswers). */
  customValues: CustomAnswers;
  insertDetails: (requestId: string) => Promise<void>;
  /**
   * Budget requests: the approver the requester picked, instead of the steps the hub's roles give (HR and expenditure). One step, already
   * checked to be an active person other than the requester.
   */
  approver?: { userId: string; stepLabel: string };
  /** The financial year the request counts in, when the form asks for it (the Budget form); otherwise the year of its date. */
  financialYear?: string;
  /** A request number given by the caller (a budget revision: the original's number with -R1, -R2, ...), instead of the next serial. */
  requestNo?: string;
  /** No number yet: a budget is given its permanent ID when it is approved (see assignBudgetId), so it waits with none. */
  numberLater?: boolean;
  budgetDetails?: BudgetDetails;
  /** A budget revision: the original budget request, and which revision this is. */
  revisionOf?: { parentRequestId: string; revisionNo: number };
  /** What the approver is told (the bell and the email): by default "<type> <number> is waiting for your approval". */
  assignedNotice?: (requestNo: string | null) => { title: string; body: string };
  /** Always email the approver, whatever the notification settings say (the Budget form promises an email). */
  emailApprover?: boolean;
};

/** A database error code, wherever the driver puts it. */
const pgCode = (e: unknown): string | undefined => {
  const x = e as { code?: string; cause?: { code?: string } };
  return x?.code ?? x?.cause?.code;
};

const link = (id: string, type: AprRequestType) => `/approvals/requests/${id}?app=${appForType(type)}`;
const moneyOf = (paise: number | null) => (paise == null ? "" : ` (${formatINR(paise, { symbol: true })})`);

async function addEvent(e: store.NewApprovalEvent) {
  await store.insertApprovalEvent(e);
}

/** The next serial number for a prefix in a financial year. One atomic statement, so two submissions never get the same number. */
/** The next number of a prefix and financial year ("EXP", "2026-27"): one atomic statement, so two requests never get the same one. */
export async function nextSerial(prefix: string, financialYear: string): Promise<number> {
  return store.nextCounterValue(`${prefix}-${financialYear}`);
}

/** The steps of each kind of request, built from who holds each role. An expense below the threshold has only the Expense Admin's step. */
function roleRules(r: Awaited<ReturnType<typeof roleApprovers>>) {
  const step = (requestType: string, stepNo: number, stepLabel: string, who: { id: string } | null, maxAmountPaise: number | null = null) =>
    ({ requestType, stepNo, stepLabel, minAmountPaise: 0, maxAmountPaise, approverUserIds: who ? [who.id] : [], active: true });
  return [
    step("hr", 1, "HR Admin", r.hr),
    step("hr", 2, "Super Admin", r.superAdmin),
    step("expenditure_large", 1, "Expense Admin", r.expense),
    step("expenditure_large", 2, "Super Admin", r.superAdmin),
    step("expenditure_small", 1, "Expense Admin", r.expense),
  ];
}

async function createRequest(actor: ApprovalsUser, p: Prepared): Promise<{ id: string; requestNo: string | null }> {
  const settings = await getSettings();

  const fileIds = p.files.map((f) => f.fileId);
  if (new Set(fileIds).size !== fileIds.length) throw new ApprovalsError("The same file cannot be attached twice. Please attach each file separately.");
  const stored = await checkFilesReady(actor, fileIds);

  // Who approves comes from the roles in the hub, in code: HR requests go to the HR Admin, then the Super Admin; expenses go to the Expense
  // Admin, and from the threshold up on to the Super Admin. A role nobody holds is skipped, and nobody approves their own request.
  // A budget names its own approver instead (one step).
  let plan: ReturnType<typeof planSteps>;
  if (p.approver) {
    plan = { steps: [{ stepNo: 1, stepLabel: p.approver.stepLabel, approverUserId: p.approver.userId }], problem: null };
  } else {
    const allRules = roleRules(await roleApprovers());
    const rules = allRules.filter((r) => r.requestType === p.type);
    plan = planSteps(rules, actor.id, p.amountPaise ?? 0, escalationApprover(allRules));
    if (plan.problem) throw new ApprovalsError(planProblemMessage(plan.problem), 409);
  }
  const approvers = new Map((await getDirectoryUsers(plan.steps.map((s) => s.approverUserId))).map((u) => [u.id, u]));
  for (const s of plan.steps) {
    const a = approvers.get(s.approverUserId);
    if (!a?.active) {
      throw new ApprovalsError(p.approver ? "The approver you chose is not an active user any more. Please pick someone else." : `The ${s.stepLabel} is not an active user any more. Ask the Support Admin to give the role to someone else.`, 409);
    }
  }

  // From here the files are this request's. If it cannot be saved they are given back, so the person can simply try again.
  if (!(await claimFiles(fileIds))) throw new ApprovalsError("One of the attached files was already used on another request. Please attach it again.", 409);

  const fy = p.financialYear ?? financialYearOf(p.requestedAt);
  let draft: { id: string };
  try {
    draft = await store.insertDraftRequest({
      type: p.type, status: "draft", requesterUserId: actor.id, requesterName: p.requesterName, requesterEmail: p.requesterEmail,
      requestedAt: p.requestedAt, financialYear: fy, currentStep: 0, totalSteps: plan.steps.length, amountPaise: p.amountPaise, overBudget: p.overBudget,
      customValues: p.customValues, budgetDetails: p.budgetDetails ?? null,
      parentRequestId: p.revisionOf?.parentRequestId ?? null, revisionNo: p.revisionOf?.revisionNo ?? null,
    });
  } catch (e) {
    await releaseFiles(fileIds).catch(() => {});
    // The database allows one open revision per budget (and one row per revision number): a second one sent at the same moment lands here.
    if (p.revisionOf && pgCode(e) === "23505") throw new ApprovalsError("A revision of this budget is already waiting for approval. Wait for it to be decided before asking for another.", 409);
    throw e;
  }

  const first = plan.steps[0];
  let requestNo: string | null;
  try {
    await p.insertDetails(draft.id);
    await store.insertRequestSteps(plan.steps.map((s, i) => ({
      requestId: draft.id, stepNo: s.stepNo, stepLabel: s.stepLabel, approverUserId: s.approverUserId,
      approverName: approvers.get(s.approverUserId)!.name, status: i === 0 ? ("pending" as const) : ("waiting" as const), assignedAt: i === 0 ? new Date() : null,
    })));
    if (p.files.length) {
      await store.insertAttachments(p.files.map((f) => {
        const meta = stored.get(f.fileId)!;
        return { requestId: draft.id, slot: f.slot, fileName: meta.fileName, mime: meta.mime, size: meta.size, storageKey: meta.id, uploadedBy: actor.id };
      }));
    }
    requestNo = p.requestNo ?? (p.numberLater ? null : formatRequestNo(REQUEST_PREFIX[p.type], fy, await nextSerial(REQUEST_PREFIX[p.type], fy)));
    // The last write: from here on the request is visible and waiting for the first approver.
    const flipped = await store.flipDraftToPending(draft.id, { requestNo, currentApproverUserId: first.approverUserId, updatedAt: new Date() });
    if (flipped.length === 0) throw new ApprovalsError("Something went wrong while saving the request. Please try again.", 500);
  } catch (e) {
    await store.deleteDraftRequest(draft.id).catch(() => {});
    await releaseFiles(fileIds).catch(() => {});
    throw e;
  }

  // The request now exists and is waiting for its approver. The history rows are bookkeeping: if one cannot be written the person must
  // still be told it worked (a failure here would make them submit it a second time), so it is logged instead.
  const firstName = approvers.get(first.approverUserId)!.name;
  try {
    await addEvent({ requestId: draft.id, action: "submitted", actorUserId: actor.id, actorName: actor.name, fromStatus: null, toStatus: "pending" });
    await addEvent({ requestId: draft.id, action: "assigned", stepNo: 1, actorUserId: actor.id, actorName: actor.name, fromStatus: "pending", toStatus: "pending", comment: `Sent to ${firstName} (${first.stepLabel})` });
  } catch (e) {
    logError(`[approvals] could not write the history of new request ${draft.id}`, e);
  }
  const notice = p.assignedNotice?.(requestNo) ?? { title: `${TYPE_LABEL[p.type]} ${requestNo} is waiting for your approval`, body: `${p.requesterName}${moneyOf(p.amountPaise)}` };
  await notify({
    userId: first.approverUserId, requestId: draft.id, link: link(draft.id, p.type), email: p.emailApprover || settings.notifyApproverOnAssignment,
    title: notice.title, body: notice.body,
  });
  // The people whose watching rules match it are told too (each once; not the person who raised it, nor the approver just told). An
  // expenditure is matched by its expense category. A failure here never undoes the request.
  try {
    const categoryId = p.type === "hr" || p.type === "budget" ? null
      : (await store.getExpenditureCategoryId(draft.id)) ?? null;
    // Matched by type (and category), or by who submitted it ("watch all approvals from this person").
    const watchers = watcherRecipients(await watcherIdsFor(p.type, categoryId, actor.id), actor.id, [first.approverUserId]);
    for (const userId of watchers) {
      await notify({
        userId, requestId: draft.id, link: link(draft.id, p.type), email: settings.notifyWatchersByEmail,
        title: watcherNoticeTitle(p.requesterName, p.type), body: requestNo ? `${p.type === "budget" ? budgetIdOf(requestNo) : requestNo}${moneyOf(p.amountPaise)}` : moneyOf(p.amountPaise).trim() || undefined,
      });
    }
  } catch (e) {
    logError(`[approvals] could not tell the watchers about new request ${draft.id}`, e);
  }
  return { id: draft.id, requestNo };
}

/* ---------------------------------------------------------------- submit */

// There are no budgets: a request is the amount the person asks for, and its approvers decide. The old budget columns are left empty.
const hrDetailsValues = (input: HrRequestInput): store.HrDetailsValues => ({
  firstName: input.firstName, lastName: input.lastName, hrCategoryId: input.hrCategoryId, description: input.description,
  branchId: null, budgetCategoryId: null, budgetAllocatedPaise: null, budgetAvailablePaise: null, budgetRemainingPaise: null,
});

export async function submitHrRequest(input: HrRequestInput, actor: ApprovalsUser) {
  const category = await store.getHrCategory(input.hrCategoryId);
  if (!category?.active) throw new ApprovalsError("Pick an active category.");
  const customValues = await resolveCustomAnswers("hr", input.custom);
  const name = `${input.firstName} ${input.lastName}`;
  return createRequest(actor, {
    customValues,
    type: "hr", requesterName: name, requesterEmail: input.email ?? actor.email, requestedAt: input.requestedAt, amountPaise: input.amountPaise, overBudget: false,
    files: [
      ...(input.fileUpload ? [{ slot: "file_upload" as const, fileId: input.fileUpload.fileId }] : []),
      ...(input.fileUpload2 ? [{ slot: "file_upload_2" as const, fileId: input.fileUpload2.fileId }] : []),
    ],
    insertDetails: async (requestId) => {
      await store.insertHrDetails(requestId, hrDetailsValues(input));
    },
  });
}

/** Everything both expenditure forms check before a request is saved or corrected: the right form, live masters and the person. */
async function prepareExpenditure(form: ExpenditureForm, input: LargeExpenditureInput | SmallExpenditureInput) {
  const settings = await getSettings();
  const wrong = wrongFormMessage(form, input.amountPaise, settings.thresholdPaise);
  if (wrong) throw new ApprovalsError(wrong, 422);

  const [category, branch, people] = await Promise.all([
    store.getCategory(input.categoryId),
    input.branchId ? store.getBranch(input.branchId) : Promise.resolve(null),
    listUsers(),
  ]);
  if (!category?.active) throw new ApprovalsError("Pick an active category.");
  if (input.branchId && !branch?.active) throw new ApprovalsError("Pick an active branch.");
  const employee = people.find((u) => u.id === input.employeeUserId);
  if (!employee) throw new ApprovalsError("Pick a person from the Name list.");

  // The same form for every amount: its fields are checked the same way whichever approvers the amount sends it to.
  const small = input as SmallExpenditureInput;
  if (small.taxInvoiceDate && small.taxInvoiceDate > todayIST()) throw new ApprovalsError("The date of the tax invoice cannot be in the future.");
  if (small.publicationId && !small.publicationTypeId) throw new ApprovalsError("Pick the type of publication first.");
  if (small.publicationId) {
    const pub = await store.getPublication(small.publicationId);
    if (!pub || pub.publicationTypeId !== small.publicationTypeId) throw new ApprovalsError("That publication does not belong to the chosen type.");
  }

  // An Administrative expense names one of the hub's branches; any other category has none (a branch sent anyway is dropped).
  let branchEntry: BranchAnswer | null = null;
  if (needsBranch(category.name)) {
    if (!input.hubBranchId) throw new ApprovalsError("Choose the branch: it is needed for Administrative Expenses.", 422);
    const hubBranch = await branchById(input.hubBranchId);
    if (!hubBranch?.active) throw new ApprovalsError("Pick a branch from the list.", 422);
    branchEntry = branchAnswer(hubBranch);
  }

  return { employee, small, large: form === "large" ? (input as LargeExpenditureInput) : null, branchEntry };
}

const expenditureDetailsValues = (input: LargeExpenditureInput | SmallExpenditureInput, small: SmallExpenditureInput): store.ExpenditureDetailsValues => ({
  categoryId: input.categoryId, branchId: input.branchId, natureOfExpenditure: input.natureOfExpenditure, vendorName: input.vendorName,
  budgetAllocatedPaise: null, budgetAvailablePaise: null, budgetRemainingPaise: null, differencePaise: null,
  taxInvoiceDate: small.taxInvoiceDate, expenseDate: small.expenseDate,
  publicationTypeId: small.publicationTypeId, publicationId: small.publicationId,
});

const expenditureFiles = (large: LargeExpenditureInput | null, small: SmallExpenditureInput): { slot: Slot; fileId: string }[] => [
  ...(small.fileUpload ? [{ slot: "file_upload" as const, fileId: small.fileUpload.fileId }] : []),
  ...(small.taxInvoice ? [{ slot: "tax_invoice" as const, fileId: small.taxInvoice.fileId }] : []),
  ...(small.quotation ? [{ slot: "quotation" as const, fileId: small.quotation.fileId }] : []),
  ...(large?.supportingDocs ? [{ slot: "supporting" as const, fileId: large.supportingDocs.fileId }] : []),
];

/** Both expenditure forms. The amount must match the form: 10,000 and above is "large" (DG), anything lower is "small". */
export async function submitExpenditure(form: ExpenditureForm, input: LargeExpenditureInput | SmallExpenditureInput, actor: ApprovalsUser) {
  const { employee, small, large, branchEntry } = await prepareExpenditure(form, input);
  // One expense form: its extra fields are the ones set on it ("small"), whatever the amount. The branch, if any, is kept with them.
  const customValues: CustomAnswers = [...(await resolveCustomAnswers("small", input.custom)), ...(branchEntry ? [branchEntry] : [])];
  return createRequest(actor, {
    customValues,
    type: form === "large" ? "expenditure_large" : "expenditure_small",
    requesterName: employee.name, requesterEmail: input.email ?? employee.email, requestedAt: input.requestedAt,
    amountPaise: input.amountPaise, overBudget: false,
    files: expenditureFiles(large, small),
    insertDetails: async (requestId) => {
      await store.insertExpenditureDetails(requestId, expenditureDetailsValues(input, small));
    },
  });
}

/* ---------------------------------------------------------------- budget */

/** The step label a budget's approver is shown with. */
const BUDGET_STEP = "Budget Approver";

/** The approver a budget is sent to: an active person in the hub, and not the person raising it. */
async function budgetApprover(approverUserId: string, actor: ApprovalsUser) {
  if (approverUserId === actor.id) throw new ApprovalsError("You cannot approve your own budget. Please pick someone else as the approver.");
  const [approver] = await getDirectoryUsers([approverUserId]);
  if (!approver?.active) throw new ApprovalsError("Pick the approver from the list of people in the hub.");
  return approver;
}

/** The vendors as stored: each with its amount, and their names alone. A client that sends names only gets ₹0 against each. */
function vendorsOf(input: { vendors: string[]; vendorLines: BudgetLine[] }): Pick<BudgetDetails, "vendors" | "vendorLines"> {
  const vendorLines = input.vendorLines.length ? input.vendorLines : input.vendors.map((name) => ({ name, amountPaise: 0 }));
  return { vendorLines, vendors: vendorLines.map((v) => v.name) };
}

/**
 * The Total Budget Requested: the total of the expense rows. Only a form whose Expenses section the Support Admin has hidden (so it sends no
 * expense rows) has the amount typed in instead.
 */
function requestedTotal(input: { expenseLines: BudgetLine[]; budgetPaise: number }): number {
  if (!input.expenseLines.length) return input.budgetPaise;
  const total = linesTotal(input.expenseLines);
  if (total <= 0) throw new ApprovalsError("The Total Budget Requested is the total of the expenses: add the expenses, above 0.");
  return total;
}

/**
 * A new budget for an event: sent to the one approver the requester picked, who approves or rejects it. It has no number while it waits: its
 * permanent Budget ID (BUD-2627-0001 style, in the financial year the requester chose) is given when it is approved (see assignBudgetId).
 */
export async function submitBudget(input: BudgetRequestInput, actor: ApprovalsUser) {
  const department = await resolveDepartment(input.departmentId);
  const approver = await budgetApprover(input.approverUserId, actor);
  const customValues = await resolveCustomAnswers("budget", input.custom);
  const amountPaise = requestedTotal(input);
  const details: BudgetDetails = {
    eventName: input.eventName, description: input.description, departmentId: department.id, departmentName: department.name,
    financialYear: input.financialYear, incomeLines: input.incomeLines, expenseLines: input.expenseLines, ...vendorsOf(input),
  };
  return createRequest(actor, {
    type: "budget", requesterName: actor.name, requesterEmail: actor.email, requestedAt: new Date(), amountPaise, overBudget: false,
    files: [], customValues, insertDetails: async () => {},
    approver: { userId: approver.id, stepLabel: BUDGET_STEP }, financialYear: input.financialYear, budgetDetails: details, emailApprover: true, numberLater: true,
    assignedNotice: () => ({ title: `Budget approval for ${input.eventName} is waiting for your approval`, body: `${actor.name}${moneyOf(amountPaise)}` }),
  });
}

/**
 * A revision of a budget, asked for by the person who raised it at any stage (while the original waits, once it is decided, or while an
 * earlier revision waits): a new request linked to the original, Rev 1, Rev 2, ..., that needs a fresh approval. Every version stays as it
 * was sent and is shown in the budget's history. It starts from the latest version still standing; any field may be changed. A revision
 * still waiting is replaced by the new one (withdrawn, its approver told). Its number is the Budget ID with -R<n> once the budget has an
 * ID; before that it has none, like the original (see assignBudgetIds). `requestId` may be the original or any revision of it.
 */
export async function reviseBudget(requestId: string, input: BudgetRevisionInput, actor: ApprovalsUser): Promise<{ id: string; requestNo: string | null }> {
  const asked = await store.getRequest(requestId);
  if (!asked || asked.type !== "budget" || asked.status === "draft" || !(await canSeeRequest(actor, requestId))) throw new ApprovalsError("That request does not exist.", 404);
  const original = asked.parentRequestId ? await store.getRequest(asked.parentRequestId) : asked;
  if (!original) throw new ApprovalsError("That request does not exist.", 404);
  const versions = await store.listBudgetVersions(original.id);
  const blocked = revisionBlocker(original, versions, actor.id);
  if (blocked) throw new ApprovalsError(blocked, original.requesterUserId === actor.id ? 409 : 403);
  const approver = await budgetApprover(input.approverUserId, actor);
  const customValues = await resolveCustomAnswers("budget", input.custom);

  const base = revisionBase(versions)?.details ?? original.budgetDetails;
  if (!base) throw new ApprovalsError("This budget has no details to revise.", 409);
  const department = input.departmentId && input.departmentId !== base.departmentId ? await resolveDepartment(input.departmentId) : { id: base.departmentId, name: base.departmentName };
  const revisionNo = nextRevisionNo(versions);
  const amountPaise = requestedTotal(input);
  // The revision's own rows replace the base's (an older budget's fixed income lines are not carried over: they are now rows).
  const { income: _oldIncome, ...rest } = base;
  void _oldIncome;
  const details: BudgetDetails = {
    ...rest, eventName: input.eventName ?? base.eventName, description: input.description ?? base.description, departmentId: department.id, departmentName: department.name,
    financialYear: input.financialYear ?? base.financialYear, incomeLines: input.incomeLines, expenseLines: input.expenseLines, ...vendorsOf(input), revisionReason: input.reason,
  };

  // Only one revision waits at a time: one still waiting is replaced by this one. If this one cannot be saved, it is put back as it was.
  const replaced = waitingRevision(versions);
  const putBack = replaced ? await replaceWaitingRevision(replaced, revisionNo) : null;
  let made: { id: string; requestNo: string | null };
  try {
    made = await createRequest(actor, {
      type: "budget", requesterName: original.requesterName, requesterEmail: original.requesterEmail, requestedAt: new Date(), amountPaise, overBudget: false,
      files: [], customValues, insertDetails: async () => {},
      approver: { userId: approver.id, stepLabel: BUDGET_STEP }, financialYear: original.financialYear ?? base.financialYear,
      requestNo: original.requestNo ? revisionRequestNo(original.requestNo, revisionNo) : undefined, numberLater: true,
      budgetDetails: details, revisionOf: { parentRequestId: original.id, revisionNo }, emailApprover: true,
      assignedNotice: (no) => ({ title: `Budget revision requested for ${details.eventName}`, body: `${no ? `${budgetIdOf(no)} ` : ""}(Rev ${revisionNo}) · ${original.requesterName}${moneyOf(amountPaise)} · ${input.reason.slice(0, 200)}` }),
    });
  } catch (e) {
    if (putBack) await putBack().catch((err) => logError(`[approvals] could not put back budget revision ${replaced!.id} after a failed revision`, err));
    throw e;
  }
  if (replaced) {
    try {
      await addEvent({ requestId: replaced.id, action: "withdrawn", actorUserId: actor.id, actorName: actor.name, fromStatus: replaced.status, toStatus: "withdrawn", comment: `Replaced by Rev ${revisionNo}` });
      if (replaced.approverUserId) {
        await notify({ userId: replaced.approverUserId, requestId: replaced.id, link: link(replaced.id, "budget"), title: `Budget revision Rev ${replaced.revisionNo} (${details.eventName}) was replaced`, body: `${original.requesterName} sent Rev ${revisionNo} instead.` });
      }
    } catch (e) {
      logError(`[approvals] could not record that budget revision ${replaced.id} was replaced`, e);
    }
  }
  // The Budget ID as shown: the same for every version.
  return { id: made.id, requestNo: made.requestNo ? budgetIdOf(made.requestNo) : null };
}

/** Withdraws a waiting revision that a new one replaces, and returns how to put it back if the new one cannot be saved. */
async function replaceWaitingRevision(r: { id: string; status: AprRequestStatus; approverUserId: string | null }, by: number): Promise<() => Promise<unknown>> {
  const now = new Date();
  const done = await store.withdrawReplacedRevision(r.id, by, now);
  if (done.length === 0) throw new ApprovalsError("The revision waiting for approval was just decided. Open the budget again and revise from there.", 409);
  const skipped = await store.skipOpenStepsOfReplacedRevision(r.id);
  return async () => {
    await store.putBackReplacedRevision(r.id, r.status, r.approverUserId, new Date());
    if (skipped.length) await store.setStepsPending(skipped.map((x) => x.id));
  };
}

/**
 * The Budget ID, given when the first version of a budget (the original or any revision) is approved: BUD-<short year>-NNNN in the
 * original's financial year, one more than the highest given in that year (retired IDs of deleted budgets included, so none is reused). The original takes
 * it, and every revision takes it with -R<n>; it never changes after that. If two budgets of a year reach for the same number at the same
 * moment, the database refuses the second (request numbers are unique) and it takes the next one. Returns the number of `versionId`.
 */
async function assignBudgetIds(originalId: string, versionId: string): Promise<string | null> {
  const original = await store.getRequest(originalId);
  if (!original) return null;
  let base = original.requestNo;
  if (!base) {
    const fy = original.financialYear ?? original.budgetDetails?.financialYear ?? financialYearOf(original.requestedAt);
    // One more than the highest ID ever given in the year, deleted budgets' retired IDs included, so no ID is ever given twice.
    const [given, retired] = await Promise.all([
      store.listGivenBudgetNos(budgetRequestNo(fy, 0).slice(0, -4) + "%"),
      retiredBudgetIds(),
    ]);
    const n = nextBudgetSerial(fy, given.map((g) => g.no), retired) - 1;
    for (let attempt = 0; attempt < 20 && !base; attempt++) {
      const no = budgetRequestNo(fy, n + 1 + attempt);
      try {
        const set = await store.setBudgetRequestNoIfUnset(originalId, no);
        // Nothing set: another approval in this budget gave it its ID at the same moment; use that one.
        base = set.length ? no : (await store.getRequestNo(originalId));
      } catch (e) {
        if (pgCode(e) !== "23505") throw e; // that number was just taken: try the next
      }
    }
    if (!base) throw new ApprovalsError("Could not give this budget its Budget ID. Please try approving it again.", 500);
  }
  await store.giveRevisionsTheirNumbers(originalId, base);
  if (versionId === originalId) return base;
  return (await store.getRequestNo(versionId));
}

/* ---------------------------------------------------------------- decide */

const outcomeLabel = { approved: "approved", rejected: "rejected", withdrawn: "withdrawn", returned: "returned for corrections, so it is waiting for the person who raised it" } as const;

export async function decideRequest(requestId: string, input: { action: "approve" | "reject" | "return"; comment: string | null }, actor: ApprovalsUser): Promise<{ status: AprRequestStatus }> {
  const req = await store.getRequest(requestId);
  // Someone who may not see the request is told it does not exist, whatever state it is in: no status leaks to people not involved.
  if (!req || req.status === "draft" || !(await canSeeRequest(actor, requestId))) throw new ApprovalsError("That request does not exist.", 404);
  if (req.status !== "pending") throw new ApprovalsError(`This request has already been ${outcomeLabel[req.status as keyof typeof outcomeLabel] ?? req.status}, so it cannot be decided again.`, 409);
  if (req.requesterUserId === actor.id) throw new ApprovalsError("You cannot approve, reject or return your own request.", 403);
  // A budget is approved or rejected (with a reason); there is no sending it back for corrections. A revision is asked for instead.
  if (req.type === "budget" && input.action === "return") throw new ApprovalsError("A budget can only be approved or rejected.", 422);

  const step = await store.getStep(requestId, req.currentStep);
  if (!step || step.approverUserId !== actor.id) throw new ApprovalsError("This request is not waiting for you.", 403);
  // It was this person's step but someone got there first (two clicks at the same moment): say so, rather than "not yours".
  if (step.status !== "pending") throw new ApprovalsError("Someone has already decided this request.", 409);

  // A comment is asked for when rejecting or returning a request, never to approve it.
  if (commentRequired(input.action) && !input.comment) {
    throw new ApprovalsError(
      input.action === "reject" ? "Please write a comment explaining why you are rejecting this request."
        : "Please write a comment saying what needs to be corrected.", 422,
    );
  }

  const settings = await getSettings();
  const decision = input.action === "approve" ? ("approved" as const) : input.action === "reject" ? ("rejected" as const) : ("returned" as const);

  // The claim: only one caller can move the step out of "pending".
  const claimed = await store.claimStepDecision(step.id, decision, input.comment, new Date());
  if (claimed.length === 0) throw new ApprovalsError("Someone has already decided this request.", 409);

  // From here the step is decided. The request is moved on with writes that only apply while it is still pending, so a request withdrawn
  // at the same moment is not turned into "approved". If any write fails, the ones already made are undone in reverse order and the step
  // goes back to waiting, so the request is never left pending with its step already decided and the approver can simply try again.
  const now = new Date();
  let gone = false; // the request was withdrawn in the meantime: its step is then "not needed", not "waiting"
  const undo: (() => Promise<unknown>)[] = [
    () => store.revertStepClaim(step.id, gone ? "skipped" : "pending"),
  ];
  const withdrawn = () => { gone = true; return new ApprovalsError("This request was withdrawn while you were deciding, so nothing was changed.", 409); };
  let status: AprRequestStatus;
  let next: AprRequestStep | null | undefined;
  /** The Budget ID an original budget was given by this approval. */
  let assignedNo: string | null = null;
  try {
    if (decision === "rejected") {
      const moved = await store.markRequestRejected(requestId, step.stepNo, input.comment, now);
      if (moved.length === 0) throw withdrawn();
      undo.unshift(() => store.reopenDecidedRequest(requestId, actor.id));
      const skipped = await store.skipWaitingSteps(requestId);
      undo.unshift(() => (skipped.length ? store.setStepsWaiting(skipped.map((r) => r.id)) : Promise.resolve()));
      status = "rejected";
    } else if (decision === "returned") {
      // Sent back to the person who raised it. The request keeps its step and its approver, so a corrected request returns to the same person,
      // and the steps after it stay as they are.
      const moved = await store.markRequestReturned(requestId, step.stepNo, now);
      if (moved.length === 0) throw withdrawn();
      undo.unshift(() => store.markRequestPending(requestId));
      status = "returned";
    } else {
      next = await store.getStep(requestId, step.stepNo + 1);
      if (next) {
        const moved = await store.moveRequestToStep(requestId, step.stepNo, { stepNo: next.stepNo, approverUserId: next.approverUserId }, now);
        if (moved.length === 0) throw withdrawn();
        undo.unshift(() => store.moveRequestBackToStep(requestId, step.stepNo, actor.id));
        await store.activateStep(next.id, now);
        status = "pending";
      } else {
        const moved = await store.markRequestApproved(requestId, step.stepNo, input.comment, now);
        if (moved.length === 0) throw withdrawn();
        undo.unshift(() => store.reopenDecidedRequest(requestId, actor.id));
        // The first approval in a budget gives it its Budget ID (the original's, and each revision's with -R<n>).
        if (req.type === "budget" && !req.requestNo) assignedNo = await assignBudgetIds(req.parentRequestId ?? req.id, req.id);
        status = "approved";
      }
    }
  } catch (e) {
    for (const back of undo) await back().catch((err) => logError(`[approvals] could not undo part of a failed decision on ${requestId}`, err));
    throw e;
  }

  // The decision is made. What follows is history and messages: if one of them cannot be written the decision still stands and the
  // approver is told it worked (a failure here must not invite a second click), so it is logged.
  const rawNo = assignedNo ?? req.requestNo ?? "";
  const no = req.type === "budget" && rawNo ? budgetIdOf(rawNo) : rawNo;
  // A budget's messages name its event: "Budget approval BUD-2627-0001 (Annual Summit)", or "Budget approval (Annual Summit)" when it was
  // rejected before it ever had an ID.
  const what = `${req.type === "budget" && req.revisionNo ? "Budget revision" : TYPE_LABEL[req.type]}${no ? ` ${no}` : ""}${req.budgetDetails?.eventName ? ` (${req.budgetDetails.eventName})` : ""}`;
  try {
    await addEvent({ requestId, action: decision === "approved" ? "approved" : decision === "rejected" ? "rejected" : "returned", stepNo: step.stepNo, actorUserId: actor.id, actorName: actor.name, fromStatus: "pending", toStatus: status, comment: input.comment });
    if (next) {
      await addEvent({ requestId, action: "assigned", stepNo: next.stepNo, actorUserId: actor.id, actorName: actor.name, fromStatus: "pending", toStatus: "pending", comment: `Sent to ${next.approverName} (${next.stepLabel})` });
    }
  } catch (e) {
    logError(`[approvals] could not write the history of a decision on ${requestId}`, e);
  }
  if (next) {
    await notify({
      userId: next.approverUserId, requestId, link: link(requestId, req.type), email: settings.notifyApproverOnAssignment,
      title: `${TYPE_LABEL[req.type]} ${no} was recommended to you for the final decision`, body: `${req.requesterName}${moneyOf(req.amountPaise)}`,
    });
  } else if (decision === "returned") {
    await notify({
      userId: req.requesterUserId, requestId, link: link(requestId, req.type), email: settings.notifyRequesterOnOutcome,
      title: `Your ${TYPE_LABEL[req.type]} ${no} was returned for corrections`, body: input.comment ?? undefined,
    });
  } else {
    await notify({
      userId: req.requesterUserId, requestId, link: link(requestId, req.type), email: settings.notifyRequesterOnOutcome,
      title: `Your ${what} was ${decision}`, body: input.comment ?? undefined,
    });
  }
  return { status };
}

/* ---------------------------------------------------------------- correct and resubmit */

/**
 * The person who raised a request that was returned for corrections edits it and sends it back. It goes to the approver who returned it,
 * at the same step, with the same request number: nothing already approved is repeated and the steps after it are untouched. Only that
 * person may do it, and only while the request is returned. The edits are written while the request is still "returned" (nobody but its
 * approvers and the person themselves can see it then, and it is not waiting for anyone), and it only becomes pending again in the last
 * two writes, so a failure part-way leaves it returned and the person can simply send it again.
 */
export async function resubmitRequest(requestId: string, input: ResubmitInput, actor: ApprovalsUser): Promise<{ id: string; requestNo: string }> {
  const req = await store.getRequest(requestId);
  if (!req || req.status === "draft" || req.requesterUserId !== actor.id) throw new ApprovalsError("That request does not exist.", 404);
  if (req.status !== "returned") throw new ApprovalsError(`This request is ${req.status}, so it cannot be edited. Only a request that was returned for corrections can be.`, 409);
  if (req.type === "budget") throw new ApprovalsError("A budget cannot be edited and resubmitted. Ask for a revision once it is approved.", 409);
  const expectedKind = req.type === "hr" ? "hr" : req.type === "expenditure_large" ? "large" : "small";
  if (input.kind !== expectedKind) throw new ApprovalsError("That form does not match this request.", 400);
  const step = await store.getStep(requestId, req.currentStep);
  if (!step || step.status !== "returned") throw new ApprovalsError("This request is not waiting for corrections any more.", 409);

  // What the form says, checked exactly as when a request is first raised. The date of request and the financial year stay as they were.
  let requesterName: string;
  let requesterEmail: string;
  let newFiles: { slot: Slot; fileId: string }[];
  let writeDetails: () => Promise<unknown>;
  let customValues = await resolveCustomAnswers(input.kind === "hr" ? "hr" : "small", input.custom);
  if (input.kind === "hr") {
    const category = await store.getHrCategory(input.hrCategoryId);
    if (!category?.active) throw new ApprovalsError("Pick an active category.");
    requesterName = `${input.firstName} ${input.lastName}`;
    requesterEmail = input.email ?? actor.email;
    newFiles = [
      ...(input.fileUpload ? [{ slot: "file_upload" as const, fileId: input.fileUpload.fileId }] : []),
      ...(input.fileUpload2 ? [{ slot: "file_upload_2" as const, fileId: input.fileUpload2.fileId }] : []),
    ];
    writeDetails = () => store.updateHrDetails(requestId, hrDetailsValues(input));
  } else {
    const { employee, small, large, branchEntry } = await prepareExpenditure(input.kind, input);
    if (branchEntry) customValues = [...customValues, branchEntry];
    requesterName = employee.name;
    requesterEmail = input.email ?? employee.email;
    newFiles = expenditureFiles(large, small);
    writeDetails = () => store.updateExpenditureDetails(requestId, expenditureDetailsValues(input, small));
  }
  const amountPaise = input.amountPaise;

  // Files: the ones the person kept stay, a new file in a place replaces what was there, anything else they removed is dropped.
  const newIds = newFiles.map((f) => f.fileId);
  if (new Set(newIds).size !== newIds.length) throw new ApprovalsError("The same file cannot be attached twice. Please attach each file separately.");
  const stored = await checkFilesReady(actor, newIds);
  const existing = await store.listAttachments(requestId);
  const keepIds = new Set(input.keepAttachmentIds);
  for (const id of keepIds) if (!existing.some((a) => a.id === id)) throw new ApprovalsError("One of the files to keep is not on this request.", 400);
  const replaced = new Set(newFiles.map((f) => f.slot));
  const dropped = existing.filter((a) => !keepIds.has(a.id) || replaced.has(a.slot));
  if (!(await claimFiles(newIds))) throw new ApprovalsError("One of the attached files was already used on another request. Please attach it again.", 409);

  const settings = await getSettings();
  const now = new Date();
  let attachmentsWritten = false;
  try {
    await writeDetails();
    if (dropped.length) await store.deleteAttachments(dropped.map((a) => a.id));
    if (newFiles.length) {
      await store.insertAttachments(newFiles.map((f) => {
        const meta = stored.get(f.fileId)!;
        return { requestId, slot: f.slot, fileName: meta.fileName, mime: meta.mime, size: meta.size, storageKey: meta.id, uploadedBy: actor.id };
      }));
    }
    attachmentsWritten = true;
    await store.updateReturnedRequest(requestId, { requesterName, requesterEmail, amountPaise, customValues, updatedAt: now });
    // The last two writes: the request, then its step, go back to waiting for the approver who returned it.
    const flipped = await store.flipReturnedToPending(requestId, step.stepNo, now);
    if (flipped.length === 0) throw new ApprovalsError("This request was withdrawn while you were editing it, so nothing was sent.", 409);
    const back = await store.resumeReturnedStep(step.id, now);
    if (back.length === 0) {
      await store.markRequestReturnedAgain(requestId);
      throw new ApprovalsError("Something went wrong while sending the request back. Please try again.", 500);
    }
  } catch (e) {
    if (!attachmentsWritten) await releaseFiles(newIds).catch(() => {});
    throw e;
  }
  await releaseFiles(dropped.map((a) => a.storageKey)).catch(() => {});

  const no = req.requestNo ?? "";
  try {
    await addEvent({ requestId, action: "resubmitted", stepNo: step.stepNo, actorUserId: actor.id, actorName: actor.name, fromStatus: "returned", toStatus: "pending" });
    await addEvent({ requestId, action: "assigned", stepNo: step.stepNo, actorUserId: actor.id, actorName: actor.name, fromStatus: "pending", toStatus: "pending", comment: `Sent back to ${step.approverName} (${step.stepLabel})` });
  } catch (e) {
    logError(`[approvals] could not write the history of a resubmission of ${requestId}`, e);
  }
  await notify({
    userId: step.approverUserId, requestId, link: link(requestId, req.type), email: settings.notifyApproverOnAssignment,
    title: `${TYPE_LABEL[req.type]} ${no} was corrected and is waiting for your approval`, body: `${requesterName}${moneyOf(amountPaise)}`,
  });
  return { id: requestId, requestNo: no };
}

/* ---------------------------------------------------------------- withdraw, view */

/** The person who raised a request may take it back while it is pending, or while it is waiting for their corrections. */
export async function withdrawRequest(requestId: string, comment: string | null, actor: ApprovalsUser): Promise<void> {
  const req = await store.getRequest(requestId);
  if (!req || req.status === "draft" || req.requesterUserId !== actor.id) throw new ApprovalsError("That request does not exist.", 404);
  const now = new Date();
  const done = await store.withdrawOpenRequest(requestId, now);
  if (done.length === 0) throw new ApprovalsError(`This request is already ${req.status}, so it cannot be withdrawn.`, 409);
  await store.skipOpenStepsOfWithdrawnRequest(requestId);
  await addEvent({ requestId, action: "withdrawn", actorUserId: actor.id, actorName: actor.name, fromStatus: req.status, toStatus: "withdrawn", comment });
  if (req.currentApproverUserId) {
    const what = `${TYPE_LABEL[req.type]}${req.requestNo ? ` ${req.type === "budget" ? budgetIdOf(req.requestNo) : req.requestNo}` : ""}${req.budgetDetails?.eventName ? ` (${req.budgetDetails.eventName})` : ""}`;
    await notify({ userId: req.currentApproverUserId, requestId, link: link(requestId, req.type), title: `${what} was withdrawn`, body: `${req.requesterName} took it back.` });
  }
}

/** Notes, once, that the approver the request is waiting for has opened it. */
export async function recordViewed(requestId: string, actor: ApprovalsUser): Promise<void> {
  const req = await store.getRequestViewState(requestId);
  if (!req || req.status !== "pending" || req.approver !== actor.id) return;
  const seen = await store.findViewedEvent(requestId, actor.id, req.step);
  if (seen) return;
  await addEvent({ requestId, action: "viewed", stepNo: req.step, actorUserId: actor.id, actorName: actor.name, fromStatus: "pending", toStatus: "pending" });
}
