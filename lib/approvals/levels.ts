import "server-only";
import { z } from "zod";
import { recordAudit } from "./audit";
import type { RuleLike } from "./calc";
import { ApprovalsError } from "./errors";
import { holdersOf, type ApprovalsUser } from "./host-adapter";
import { getSettings } from "./settings";
import { listApproverRules, replaceApproverRules } from "./store/levels";

/**
 * ERPOne: approval levels, set in Settings > Approvals > Approval levels, one list per form:
 *  - HR requests, and spending (both expense forms), go through their levels in order. A level applies when the amount is in its band
 *    (from inclusive, below exclusive), so a level that starts at an amount is skipped below it: the request stops at the levels before.
 *  - A budget first goes to the approver its requester picks (as before); its levels here are added after that person.
 * At each level the first person named who is not the requester decides. With nothing saved for a form, its defaults come from the ERP
 * permissions (Settings > Roles): HR approver then Final approver; Spending approver, then Final approver from the expense threshold up;
 * a budget only its picked approver.
 */
export type LevelForm = "hr" | "spending" | "budget";
export const LEVEL_FORMS: readonly LevelForm[] = ["hr", "spending", "budget"];
export const FORM_LABEL: Record<LevelForm, string> = { hr: "HR requests", spending: "Spending (expenses)", budget: "Budget approvals" };
const RULE_TYPE = { hr: "hr", spending: "expenditure_large", budget: "budget" } as const;

/** Whose names the pickers offer for each form, and who may be named: holders of the matching ERP permissions. */
const PERMISSIONS: Record<LevelForm, readonly string[]> = {
  hr: ["approvals.hr_approve", "approvals.final"],
  spending: ["approvals.spend_approve", "approvals.final"],
  budget: ["approvals.spend_approve", "approvals.final"],
};

export type Level = { label: string; minAmountPaise: number; maxAmountPaise: number | null; approverUserIds: string[] };
export type FormLevels = { form: LevelForm; saved: boolean; levels: Level[] };
export type Person = { id: string; name: string; email: string };

async function holders(permissions: readonly string[]): Promise<Person[]> {
  const lists = await Promise.all(permissions.map((p) => holdersOf(p)));
  const seen = new Map<string, Person>();
  for (const u of lists.flat()) if (!seen.has(u.id)) seen.set(u.id, { id: u.id, name: u.name, email: u.email });
  return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
}

async function defaults(form: LevelForm): Promise<Level[]> {
  if (form === "budget") return [];
  const [first, final, settings] = await Promise.all([
    holders([form === "hr" ? "approvals.hr_approve" : "approvals.spend_approve"]),
    holders(["approvals.final"]),
    getSettings(),
  ]);
  // People who are not also final approvers are asked first at level 1, so the two levels go to different people where possible.
  const finalIds = new Set(final.map((u) => u.id));
  const firstIds = [...first.filter((u) => !finalIds.has(u.id)), ...first.filter((u) => finalIds.has(u.id))].map((u) => u.id);
  return [
    { label: form === "hr" ? "HR approver" : "Spending approver", minAmountPaise: 0, maxAmountPaise: null, approverUserIds: firstIds },
    { label: "Final approver", minAmountPaise: form === "hr" ? 0 : settings.thresholdPaise, maxAmountPaise: null, approverUserIds: final.map((u) => u.id) },
  ];
}

/** Every form's levels: saved ones, or the defaults from ERP permissions. */
export async function allLevels(): Promise<FormLevels[]> {
  const rows = await listApproverRules();
  return Promise.all(
    LEVEL_FORMS.map(async (form) => {
      const mine = rows.filter((r) => r.requestType === RULE_TYPE[form] && r.active).sort((a, b) => a.stepNo - b.stepNo);
      if (mine.length === 0) return { form, saved: false, levels: await defaults(form) };
      return { form, saved: true, levels: mine.map((r) => ({ label: r.stepLabel, minAmountPaise: r.minAmountPaise, maxAmountPaise: r.maxAmountPaise, approverUserIds: r.approverUserIds })) };
    }),
  );
}

/** The people each form's pickers offer. */
export async function levelPickers(): Promise<Record<LevelForm, Person[]>> {
  const [hr, spending, budget] = await Promise.all(LEVEL_FORMS.map((f) => holders(PERMISSIONS[f])));
  return { hr, spending, budget };
}

const toRules = (requestType: string, levels: Level[], firstStep = 1): (RuleLike & { requestType: string })[] =>
  levels.map((l, i) => ({ requestType, stepNo: firstStep + i, stepLabel: l.label, minAmountPaise: l.minAmountPaise, maxAmountPaise: l.maxAmountPaise, approverUserIds: l.approverUserIds, active: true }));

/**
 * The routing rules for HR and both expense forms (for planSteps and escalationApprover), tagged with the request type they serve. The
 * spending levels serve both expense forms.
 */
export async function routingRules(): Promise<(RuleLike & { requestType: string })[]> {
  const all = await allLevels();
  const of = (f: LevelForm) => all.find((x) => x.form === f)!.levels;
  return [...toRules("hr", of("hr")), ...toRules("expenditure_large", of("spending")), ...toRules("expenditure_small", of("spending"))];
}

/** A budget's levels after the approver its requester picked (numbered from 2), for planSteps. */
export async function budgetLevelRules(): Promise<RuleLike[]> {
  const budget = (await allLevels()).find((x) => x.form === "budget")!;
  return toRules("budget", budget.levels, 2);
}

const paise = z.number().int().min(0).max(1_000_000_000_000);
export const levelsInput = z.object({
  form: z.enum(["hr", "spending", "budget"]),
  /** Null goes back to the defaults. */
  levels: z
    .array(
      z.object({
        label: z.string().trim().min(1, "Give each level a name").max(60, "Keep each level's name under 60 characters"),
        minAmountPaise: paise,
        maxAmountPaise: paise.nullable(),
        approverUserIds: z.array(z.string().uuid()).min(1, "Choose who approves at each level").max(10),
      }),
    )
    .min(1, "Add at least one level")
    .max(6, "A form can have up to 6 levels")
    .nullable(),
});

/** Saves one form's levels (or puts back its defaults), checks everyone named holds a matching permission, and records it in the audit log. */
export async function saveLevels(input: z.infer<typeof levelsInput>, actor: ApprovalsUser): Promise<FormLevels> {
  const before = (await allLevels()).find((x) => x.form === input.form)!;
  if (input.levels) {
    const allowed = new Set((await holders(PERMISSIONS[input.form])).map((u) => u.id));
    for (const [i, l] of input.levels.entries()) {
      if (l.maxAmountPaise != null && l.maxAmountPaise <= l.minAmountPaise) throw new ApprovalsError(`Level ${i + 1}: the "below" amount must be more than the "from" amount.`, 422);
      if (new Set(l.approverUserIds).size !== l.approverUserIds.length) throw new ApprovalsError(`Level ${i + 1}: the same person is named twice.`, 422);
      if (l.approverUserIds.some((id) => !allowed.has(id))) {
        throw new ApprovalsError(`Level ${i + 1}: everyone named needs the ${input.form === "hr" ? "HR approver" : "Spending approver"} or Final approver permission (Settings > Roles).`, 422);
      }
    }
  }
  await replaceApproverRules(
    RULE_TYPE[input.form],
    (input.levels ?? []).map((l, i) => ({ stepNo: i + 1, stepLabel: l.label, minAmountPaise: l.minAmountPaise, maxAmountPaise: l.maxAmountPaise, approverUserIds: l.approverUserIds, active: true })),
  );
  const after = (await allLevels()).find((x) => x.form === input.form)!;
  const summary = input.levels ? `Set the approval levels of ${FORM_LABEL[input.form]} (${input.levels.length})` : `Put back the default approval levels of ${FORM_LABEL[input.form]}`;
  await recordAudit(actor, "approver_rule", null, "update", summary, before, after);
  return after;
}
