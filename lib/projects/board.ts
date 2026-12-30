/**
 * The Project board's rules, as plain functions: which column a step sits in, which steps a project has, which step is current, which
 * column the project is in, and who may mark a step done. The columns and the step-to-column choices are settings (Settings > Projects);
 * nothing here is a fixed list of stages except the app's DEFAULT for a step nobody has chosen a column for yet.
 */
import { AUTHORITY_LEVELS } from "@/lib/org/authority-levels";

/** The default column of the stages ACDRI's set-up makes (project_stages.key -> project_columns.key). A step not listed here has no column by default. */
export const DEFAULT_COLUMN_OF_KEY: Record<string, string> = {
  material_in: "material_in",
  inward_register: "material_in",
  planning: "planning",
  execution: "execution",
  raw_data_sheet: "execution",
  quality_check: "execution",
  material_packing: "execution",
  // The steps an outsourced job adds on the board: Vendor PO, challan out, work at the vendor, GRN and challan in.
  os_vendor_po: "execution",
  os_material_dispatch: "execution",
  os_work_at_vendor: "execution",
  os_grn: "execution",
  sales_order: "invoice",
  invoice: "invoice",
  report_to_customer: "material_out",
  material_out: "material_out",
  payment_followup: "payment",
  customer_feedback: "feedback",
};

/** The standard columns (also added to the database by db/manual/2026-12-projects-module.sql). */
export const DEFAULT_COLUMNS: { key: string; name: string; sortOrder: number }[] = [
  { key: "material_in", name: "Material in", sortOrder: 10 },
  { key: "planning", name: "Planning", sortOrder: 20 },
  { key: "execution", name: "Execution", sortOrder: 30 },
  { key: "invoice", name: "Invoice", sortOrder: 40 },
  { key: "material_out", name: "Material out", sortOrder: 50 },
  { key: "payment", name: "Payment", sortOrder: 60 },
  { key: "feedback", name: "Customer feedback", sortOrder: 70 },
];

export interface StageLike {
  id: string;
  key: string | null;
  name: string;
  sortOrder: number;
  /** "ALL" or "OUTSOURCED". */
  path: string;
  /** null = not chosen yet (the default for its key); "" = on purpose none. */
  boardColumn: string | null;
  ownerLevel: number | null;
  /** Every owner level of the step (Issue #107); empty or missing = `ownerLevel` alone. */
  ownerLevels?: readonly number[] | null;
  ownerUserId: string | null;
}

/** The authority levels that own a step: the list when it has any, otherwise the one older `ownerLevel`. */
export function ownerLevelsOf(step: Pick<StageLike, "ownerLevel" | "ownerLevels">): number[] {
  if (step.ownerLevels?.length) return [...new Set(step.ownerLevels)].sort((a, b) => a - b);
  return step.ownerLevel != null ? [step.ownerLevel] : [];
}

/** The column key a step sits in, or null when it sits in none (the early purchase steps of an outsourced job are Purchase's own work). */
export function columnOfStage(s: Pick<StageLike, "key" | "boardColumn">): string | null {
  if (s.boardColumn === "") return null;
  if (s.boardColumn) return s.boardColumn;
  return (s.key && DEFAULT_COLUMN_OF_KEY[s.key]) || null;
}

/** The steps a project has: every step with a column, and the outsourced-only steps only for an outsourced job. */
export function stepsFor<S extends StageLike>(stages: readonly S[], isOutsourced: boolean, columns: readonly { key: string }[]): S[] {
  const known = new Set(columns.map((c) => c.key));
  return stages.filter((s) => (s.path === "ALL" || isOutsourced) && !!columnOfStage(s) && known.has(columnOfStage(s)!)).sort(byColumnThenOrder(columns));
}

/** The lab's own work. Left out of a project whose whole job is with a vendor; packing stays, because the material still goes back to the customer. */
export const LAB_STEP_KEYS: readonly string[] = ["planning", "execution", "raw_data_sheet", "quality_check"];

/** The steps to show when the whole job is with a vendor: without the lab's own steps, except one somebody already did (it is part of the record). */
export function withoutLabSteps<S extends { key: string | null; status: string }>(steps: readonly S[], wholeJobWithVendor: boolean): S[] {
  return wholeJobWithVendor ? steps.filter((s) => s.status === "DONE" || !s.key || !LAB_STEP_KEYS.includes(s.key)) : [...steps];
}

/** Steps are ordered by their column (left to right on the board), then by their order in the stage list. */
export function byColumnThenOrder(columns: readonly { key: string; sortOrder?: number }[]) {
  const rank = new Map(columns.map((c, i) => [c.key, i]));
  return (a: StageLike, b: StageLike) => (rank.get(columnOfStage(a) ?? "") ?? 99) - (rank.get(columnOfStage(b) ?? "") ?? 99) || a.sortOrder - b.sortOrder;
}

export interface StepLike {
  stageId: string;
  status: string;
}

/** The first step that is still pending (in board order); null when every step is done. */
export function currentStepOf<T extends StepLike>(orderedSteps: readonly T[]): T | null {
  return orderedSteps.find((s) => s.status !== "DONE") ?? null;
}

/** The board column a project sits in: its current step's column; the last column when every step is done; the first when it has none. */
export function columnOfProject(orderedSteps: readonly (StepLike & { column: string | null })[], columns: readonly { key: string }[]): string | null {
  const cur = currentStepOf(orderedSteps);
  if (cur) return cur.column ?? columns[0]?.key ?? null;
  const last = [...orderedSteps].reverse().find((s) => s.column);
  return last?.column ?? columns[columns.length - 1]?.key ?? null;
}

/**
 * The names of the earlier steps still waiting when this step is done. Steps may be done in any order; a step done while an earlier one
 * is still pending is "skipped ahead" and the timeline says so. `alsoDone` holds steps being marked in the same go.
 */
export function skippedAheadOf<T extends StepLike & { name: string }>(orderedSteps: readonly T[], stageId: string, alsoDone: ReadonlySet<string> = new Set()): string[] {
  const i = orderedSteps.findIndex((s) => s.stageId === stageId);
  if (i < 0) return [];
  return orderedSteps.slice(0, i).filter((s) => s.status !== "DONE" && !alsoDone.has(s.stageId)).map((s) => s.name);
}

/** The step to reset when a project is moved back to a done step: it and every step after it. */
export function stepsToReopen<T extends StepLike>(orderedSteps: readonly T[], toStageId: string): T[] {
  const i = orderedSteps.findIndex((s) => s.stageId === toStageId);
  return i < 0 ? [] : orderedSteps.slice(i);
}

export interface Actor {
  userId: string;
  /** Authority levels the person holds (from the organisation directory). */
  levels: readonly number[];
  /** Departments the person belongs to. */
  deptCodes: readonly string[];
}

/** The levels whose work is limited to the person's own departments (HOD, Assistant Manager, Execution team). */
export const DEPT_LEVELS: readonly number[] = [4, 5, 6];

/**
 * The words for who owns a step, for the screen: "Level 3: ERP / Sales Order, Level 11: Finance" (every owner level), the named person
 * (with the level names after them), or "Anyone who works on steps" when nobody is set.
 */
export function ownerLabel(s: Pick<StageLike, "ownerLevel" | "ownerLevels" | "ownerUserId">, names: ReadonlyMap<string, string>): string {
  const lvls = ownerLevelsOf(s).map((n) => AUTHORITY_LEVELS.find((l) => l.no === n)).filter((l): l is (typeof AUTHORITY_LEVELS)[number] => !!l);
  const who = s.ownerUserId ? names.get(s.ownerUserId) ?? null : null;
  if (who && lvls.length) return `${who} (${lvls.map((l) => l.name).join(", ")})`;
  if (who) return who;
  return lvls.length ? lvls.map((l) => `Level ${l.no}: ${l.name}`).join(", ") : "Anyone who works on steps";
}

/**
 * May this person mark this step done, or move it back? The step's owner: the named person, or anyone holding any of its owner levels
 * (levels 4 to 6 only for projects of their own departments). A step with no owner set at all is for anyone who may work on steps.
 */
export function mayActOnStep(step: Pick<StageLike, "ownerLevel" | "ownerLevels" | "ownerUserId">, who: Actor, projectDepts: readonly string[]): boolean {
  if (step.ownerUserId && step.ownerUserId === who.userId) return true;
  const levels = ownerLevelsOf(step);
  if (!levels.length) return !step.ownerUserId;
  const mine = levels.filter((l) => who.levels.includes(l));
  if (!mine.length) return false;
  if (mine.some((l) => !DEPT_LEVELS.includes(l))) return true;
  return projectDepts.some((d) => who.deptCodes.includes(d));
}

/**
 * The people who may work on a step now (for the board's person filter): the named person and everyone holding the owner level
 * (levels 4 to 6 only those of the project's own departments, `deptPeople`). Mirrors mayActOnStep.
 */
export function peopleOfStep(step: Pick<StageLike, "ownerLevel" | "ownerLevels" | "ownerUserId">, levelHolders: ReadonlyMap<number, readonly string[]>, deptPeople: ReadonlySet<string>): string[] {
  const ids = new Set<string>();
  if (step.ownerUserId) ids.add(step.ownerUserId);
  for (const level of ownerLevelsOf(step)) {
    const limited = DEPT_LEVELS.includes(level);
    for (const id of levelHolders.get(level) ?? []) if (!limited || deptPeople.has(id)) ids.add(id);
  }
  return [...ids];
}

/** The words for who owns a step, for the screen: "HOD", "Level 7: Material Planning" is shown by the caller; this gives the number. */
export const PROJECT_STATUS_LABEL: Record<string, string> = { ACTIVE: "Active", ON_HOLD: "On hold", CANCELLED: "Cancelled", CLOSED: "Closed" };
export const PROJECT_STATUSES = ["ACTIVE", "ON_HOLD", "CANCELLED", "CLOSED"] as const;
