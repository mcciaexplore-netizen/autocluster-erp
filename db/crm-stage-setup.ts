/**
 * Setting up ACDRI's stages (Settings > CRM > Stages) and who owns each step. Kept free of Next.js imports.
 *
 * "Add ACDRI's stages" (applyAcdriStages) is safe to press any number of times: a stage ACDRI's set made is found again by its key,
 * so nothing is added twice and nothing staff renamed or reordered is touched. The three generic starter stages (New, Contacted,
 * Negotiation) are replaced by the ACDRI ones only when the person says so ("move enquiries") or when they hold no enquiries.
 */
import { actorName, reportActivity } from "../lib/auth/actor";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { ACDRI_CRM_STAGES, ACDRI_PROJECT_STAGES, WON_STAGE_ASKS } from "@/lib/crm/acdri-stages";
import { cleanAsks, type StageAsk } from "@/lib/crm/stage-asks";
import { STAGE_COLOR_KEYS, stageNameProblem, type StageColor } from "@/lib/crm/stages";
import { isLevelNo } from "@/lib/org/authority-levels";
import type { DB, Tx } from "./client";
import { logLeadEvent } from "./lead-writer";
import { UserFacingError } from "./quote-writer";
import { appUsers, crmStageChanges, crmStages, leads, projectStages, settings, type CrmStage } from "./schema";

/** The generic starter stages and the ACDRI stage each one becomes. */
const GENERIC_TO_ACDRI: Record<string, string> = { New: "enquiry_generation", Contacted: "nda", Negotiation: "negotiation" };

async function logChange(tx: DB | Tx, action: string, details: Record<string, unknown>) {
  await tx.insert(crmStageChanges).values({ action, details, createdBy: await actorName() });
  await reportActivity(tx, { area: "CRM", action: "stages", summary: `Pipeline stages: ${action.toLowerCase().replace(/_/g, " ")}${typeof details.stage === "string" ? ` (${details.stage})` : ""}`, entityType: "crm_stage", entityId: typeof details.id === "string" ? details.id : "00000000-0000-0000-0000-000000000000" });
}

const levelOk = (n: number | null | undefined) => n == null || isLevelNo(n);

async function checkOwner(tx: DB | Tx, level: number | null | undefined, userId: string | null | undefined) {
  if (!levelOk(level)) throw new UserFacingError("Please choose one of the authority levels shown.");
  if (userId) {
    const [u] = await tx.select({ id: appUsers.id }).from(appUsers).where(and(eq(appUsers.id, userId), isNull(appUsers.deactivatedAt)));
    if (!u) throw new UserFacingError("That person could not be found, or is no longer active.");
  }
}

export interface ApplyResult {
  crmAdded: number;
  projectAdded: number;
  /** Enquiries moved out of the generic starter stages. */
  moved: number;
  /** Generic stages removed (empty, or emptied by moving their enquiries). */
  removed: string[];
  /** Generic stages left in place because they hold enquiries and the person did not ask to move them. */
  kept: string[];
}

/** Adds ACDRI's CRM stages (steps 1 to 14) and Project stages (15 to 27 + the outsourced extras + customer feedback). */
export async function applyAcdriStages(db: DB | Tx, opts: { moveEnquiries?: boolean } = {}): Promise<ApplyResult> {
  return db.transaction(async (tx) => {
    // The same lock the other stage changes take, so two people can't break the rules together.
    await tx.execute(sql`select pg_advisory_xact_lock(4242003)`);
    const stages = await tx.select().from(crmStages).orderBy(asc(crmStages.sortOrder), asc(crmStages.createdAt));
    const have = new Map(stages.filter((s) => s.key).map((s) => [s.key!, s]));
    const result: ApplyResult = { crmAdded: 0, projectAdded: 0, moved: 0, removed: [], kept: [] };

    // 1. The missing CRM stages, in ACDRI's order, just before Won and Lost.
    const missing = ACDRI_CRM_STAGES.filter((d) => !have.has(d.key));
    const ordered = [...stages];
    const firstClosed = ordered.findIndex((s) => s.type !== "OPEN");
    const insertAt = firstClosed < 0 ? ordered.length : firstClosed;
    const created: CrmStage[] = [];
    for (const d of missing) {
      const [row] = await tx
        .insert(crmStages)
        .values({ key: d.key, name: await freeName(tx, d.name), color: d.color, type: "OPEN", probability: d.probability, ownerLevel: d.ownerLevel, asks: d.asks, sortOrder: 0 })
        .returning();
      created.push(row);
      have.set(d.key, row);
    }
    ordered.splice(insertAt, 0, ...created);
    result.crmAdded = created.length;

    // 2. The Won stage asks how the customer confirmed (only when nobody set its asks yet).
    const won = ordered.find((s) => s.type === "WON");
    if (won && !won.asks.length) await tx.update(crmStages).set({ asks: WON_STAGE_ASKS }).where(eq(crmStages.id, won.id));

    // 3. The generic starter stages are replaced by the matching ACDRI stage.
    const quoteStage = have.get("quotation");
    for (const g of ordered.filter((s) => s.type === "OPEN" && !s.key && s.name in GENERIC_TO_ACDRI)) {
      const target = have.get(GENERIC_TO_ACDRI[g.name]);
      if (!target) continue;
      const inStage = await tx.select({ id: leads.id, deletedAt: leads.deletedAt }).from(leads).where(eq(leads.stageId, g.id)).for("update");
      if (inStage.length && !opts.moveEnquiries) {
        result.kept.push(g.name);
        continue;
      }
      if (inStage.length) {
        const now = new Date();
        await tx.update(leads).set({ stageId: target.id, stageChangedAt: now }).where(eq(leads.stageId, g.id));
        for (const l of inStage) if (!l.deletedAt) await logLeadEvent(tx, l.id, "STAGE", `Moved from ${g.name} to ${target.name} (ACDRI's stages were added)`, { from: g.name, to: target.name });
        result.moved += inStage.filter((l) => !l.deletedAt).length;
      }
      const [set] = await tx.select({ move: settings.quoteCreatedMoveToStageId }).from(settings).where(eq(settings.id, 1));
      if (set?.move === g.id) await tx.update(settings).set({ quoteCreatedMoveToStageId: quoteStage?.id ?? target.id }).where(eq(settings.id, 1));
      await tx.delete(crmStages).where(eq(crmStages.id, g.id));
      ordered.splice(ordered.findIndex((s) => s.id === g.id), 1);
      result.removed.push(g.name);
    }
    for (const [i, s] of ordered.entries()) if (s.sortOrder !== i + 1) await tx.update(crmStages).set({ sortOrder: i + 1 }).where(eq(crmStages.id, s.id));

    // 4. The Project stages.
    const haveProject = new Set((await tx.select({ key: projectStages.key }).from(projectStages)).map((p) => p.key));
    const [{ top }] = await tx.select({ top: sql<number>`coalesce(max(${projectStages.sortOrder}), 0)::int` }).from(projectStages);
    let order = top;
    for (const d of ACDRI_PROJECT_STAGES.filter((p) => !haveProject.has(p.key))) {
      await tx.insert(projectStages).values({ key: d.key, name: d.name, color: d.color, path: d.path, ownerLevel: d.ownerLevel, sortOrder: ++order });
      result.projectAdded++;
    }
    await logChange(tx, "ACDRI_SET", { stage: "ACDRI's stages", crmAdded: result.crmAdded, projectAdded: result.projectAdded, moved: result.moved, removed: result.removed, kept: result.kept });
    return result;
  });
}

/** A stage name nobody else uses (ACDRI's own wording; a clash with a stage staff made gets "(ACDRI)" added). */
async function freeName(tx: DB | Tx, name: string): Promise<string> {
  const all = await tx.select({ id: crmStages.id, name: crmStages.name }).from(crmStages);
  const problem = stageNameProblem(name, all.map((s) => ({ ...s, type: "OPEN" as const })));
  return problem ? `${name} (ACDRI)` : name;
}

// ---- Owner and asks of one CRM stage ------------------------------------------------------------------------------------

export async function setStageOwner(db: DB | Tx, id: string, owner: { level: number | null; userId: string | null }) {
  return db.transaction(async (tx) => {
    const [s] = await tx.select().from(crmStages).where(eq(crmStages.id, id)).for("update");
    if (!s) throw new UserFacingError("That stage no longer exists. Please refresh the page.");
    await checkOwner(tx, owner.level, owner.userId);
    if (s.ownerLevel === owner.level && s.ownerUserId === owner.userId) return;
    await tx.update(crmStages).set({ ownerLevel: owner.level, ownerUserId: owner.userId, updatedAt: new Date() }).where(eq(crmStages.id, id));
    await logChange(tx, "OWNER", { id, stage: s.name, level: owner.level, userId: owner.userId });
  });
}

export async function setStageAsks(db: DB | Tx, id: string, asks: string[]) {
  return db.transaction(async (tx) => {
    const [s] = await tx.select().from(crmStages).where(eq(crmStages.id, id)).for("update");
    if (!s) throw new UserFacingError("That stage no longer exists. Please refresh the page.");
    const clean: StageAsk[] = cleanAsks(asks);
    if (clean.length !== new Set(asks).size) throw new UserFacingError("Please choose from the questions shown.");
    if (s.type === "LOST" && clean.length) throw new UserFacingError("The Lost stage asks for a lost reason already.");
    if (clean.join() === cleanAsks(s.asks).join()) return;
    await tx.update(crmStages).set({ asks: clean, updatedAt: new Date() }).where(eq(crmStages.id, id));
    await logChange(tx, "ASKS", { id, stage: s.name, asks: clean });
  });
}

// ---- Project stages -----------------------------------------------------------------------------------------------------------

const PATHS = ["ALL", "OUTSOURCED"] as const;

async function projectStage(tx: DB | Tx, id: string) {
  const [s] = await tx.select().from(projectStages).where(eq(projectStages.id, id)).for("update");
  if (!s) throw new UserFacingError("That project step no longer exists. Please refresh the page.");
  return s;
}

function projectNameProblem(name: string, others: { id: string; name: string }[], self?: string): string | null {
  if (!name) return "Please enter a name for the step.";
  if (name.length > 80) return "Please keep the step name under 80 characters.";
  if (others.some((o) => o.id !== self && o.name.trim().toLowerCase() === name.toLowerCase())) return "There is already a step with this name.";
  return null;
}

export async function addProjectStage(db: DB | Tx, input: { name: string; color?: string; path?: string }) {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(4242012)`);
    const name = input.name.trim().replace(/\s+/g, " ");
    const all = await tx.select({ id: projectStages.id, name: projectStages.name }).from(projectStages);
    const problem = projectNameProblem(name, all);
    if (problem) throw new UserFacingError(problem);
    const color = STAGE_COLOR_KEYS.includes(input.color as StageColor) ? input.color! : "grey";
    const path = PATHS.includes(input.path as (typeof PATHS)[number]) ? input.path! : "ALL";
    const [{ top }] = await tx.select({ top: sql<number>`coalesce(max(${projectStages.sortOrder}), 0)::int` }).from(projectStages);
    const [row] = await tx.insert(projectStages).values({ name, color, path, sortOrder: top + 1 }).returning();
    await logChange(tx, "PROJECT_ADD", { id: row.id, stage: name });
    return row;
  });
}

export async function updateProjectStage(db: DB | Tx, id: string, patch: { name?: string; color?: string; path?: string; ownerLevel?: number | null; ownerUserId?: string | null }) {
  return db.transaction(async (tx) => {
    const s = await projectStage(tx, id);
    const set: Partial<typeof projectStages.$inferInsert> = {};
    if (patch.name !== undefined) {
      const name = patch.name.trim().replace(/\s+/g, " ");
      const all = await tx.select({ id: projectStages.id, name: projectStages.name }).from(projectStages);
      const problem = projectNameProblem(name, all, id);
      if (problem) throw new UserFacingError(problem);
      set.name = name;
    }
    if (patch.color !== undefined) {
      if (!STAGE_COLOR_KEYS.includes(patch.color as StageColor)) throw new UserFacingError("Please choose one of the colours shown.");
      set.color = patch.color;
    }
    if (patch.path !== undefined) {
      if (!PATHS.includes(patch.path as (typeof PATHS)[number])) throw new UserFacingError("Please choose who this step is for.");
      if (patch.path === "OUTSOURCED" && s.path === "ALL") {
        // In-house jobs sitting in this step would be stranded in a column they may not be in.
        const stuck = await tx.select({ id: leads.id }).from(leads).where(and(eq(leads.projectStageId, id), eq(leads.isOutsourced, false), isNull(leads.deletedAt), isNull(leads.projectClosedAt))).limit(1);
        if (stuck.length) throw new UserFacingError("An in-house project is in this step now. Move it on first, then make the step outsourced-only.");
      }
      set.path = patch.path;
    }
    if (patch.ownerLevel !== undefined || patch.ownerUserId !== undefined) {
      const level = patch.ownerLevel === undefined ? s.ownerLevel : patch.ownerLevel;
      const user = patch.ownerUserId === undefined ? s.ownerUserId : patch.ownerUserId;
      await checkOwner(tx, level, user);
      set.ownerLevel = level;
      set.ownerUserId = user;
    }
    if (!Object.keys(set).length) return;
    await tx.update(projectStages).set({ ...set, updatedAt: new Date() }).where(eq(projectStages.id, id));
    await logChange(tx, "PROJECT_EDIT", { id, stage: set.name ?? s.name, fields: Object.keys(set) });
  });
}

/** Moves a project step one place left (-1) or right (1). */
export async function moveProjectStage(db: DB | Tx, id: string, dir: -1 | 1) {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(4242012)`);
    const all = await tx.select().from(projectStages).orderBy(asc(projectStages.sortOrder), asc(projectStages.createdAt));
    const i = all.findIndex((s) => s.id === id);
    if (i < 0) throw new UserFacingError("That project step no longer exists. Please refresh the page.");
    const j = i + dir;
    if (j < 0 || j >= all.length) return;
    [all[i], all[j]] = [all[j], all[i]];
    for (const [n, s] of all.entries()) if (s.sortOrder !== n + 1) await tx.update(projectStages).set({ sortOrder: n + 1 }).where(eq(projectStages.id, s.id));
    await logChange(tx, "PROJECT_REORDER", { id, stage: all[j].name });
  });
}

/** Deletes a project step. Projects in it go to `moveToId` first (a step they may be in), so nothing is lost. */
export async function deleteProjectStage(db: DB | Tx, id: string, moveToId?: string | null) {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(4242012)`);
    const s = await projectStage(tx, id);
    const all = await tx.select().from(projectStages).orderBy(asc(projectStages.sortOrder));
    if (all.length <= 1) throw new UserFacingError("There must be at least one project step, so this one can't be deleted.");
    const inStage = await tx.select({ id: leads.id, out: leads.isOutsourced }).from(leads).where(eq(leads.projectStageId, id)).for("update");
    if (inStage.length) {
      if (!moveToId) throw new UserFacingError(`This step has ${inStage.length} ${inStage.length === 1 ? "project" : "projects"}. Please choose where to move ${inStage.length === 1 ? "it" : "them"} first.`);
      const target = all.find((x) => x.id === moveToId);
      if (!target || target.id === id) throw new UserFacingError("Please choose a different step to move the projects to.");
      if (target.path === "OUTSOURCED" && inStage.some((l) => !l.out)) throw new UserFacingError("Some of these projects are in-house, so they can't move to an outsourced-only step.");
      await tx.update(leads).set({ projectStageId: target.id }).where(eq(leads.projectStageId, id));
      for (const l of inStage) await logLeadEvent(tx, l.id, "PROJECT", `Project moved from ${s.name} to ${target.name} (the ${s.name} step was deleted)`);
    }
    await tx.delete(projectStages).where(eq(projectStages.id, id));
    await logChange(tx, "PROJECT_DELETE", { id, stage: s.name, moved: inStage.length });
    return { moved: inStage.length };
  });
}

export async function projectStagesInOrder(db: DB | Tx) {
  return db.select().from(projectStages).orderBy(asc(projectStages.sortOrder), asc(projectStages.createdAt));
}

/** How many open projects are in each project step. */
export async function projectStageCounts(db: DB | Tx): Promise<Record<string, number>> {
  const rows = await db
    .select({ id: leads.projectStageId, n: sql<number>`count(*)::int` })
    .from(leads)
    .where(and(isNull(leads.deletedAt), isNull(leads.projectClosedAt), sql`${leads.projectStageId} is not null`))
    .groupBy(leads.projectStageId);
  return Object.fromEntries(rows.map((r) => [r.id!, r.n]));
}

