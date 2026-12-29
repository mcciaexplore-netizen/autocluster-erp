/**
 * Setting up ACDRI's stages (Settings > CRM > Stages) and who owns each step. Kept free of Next.js imports.
 *
 * "Add ACDRI's stages" (applyAcdriStages) is safe to press any number of times: a stage ACDRI's set made is found again by its key,
 * so nothing is added twice and nothing staff renamed or reordered is touched. It only ADDS: it never deletes a stage or moves an enquiry.
 * A stage staff added by hand with exactly an ACDRI name and no key (say "NDA, if required") is adopted instead of copied: it gets the key and
 * keeps its name, colour, owner and place. The one thing it also changes is a Contacted or NDA stage that still asks the old three things.
 * The three generic starter stages (New, Contacted, Negotiation) are replaced on the mapping screen (mapStages): the person sees each
 * old stage, how many enquiries it holds and where they will go, and confirms the whole mapping. A stage is removed only once empty.
 */
import { actorName, reportActivity } from "../lib/auth/actor";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { ACDRI_CRM_STAGES, ACDRI_PROJECT_STAGES, GENERIC_STAGE_MAPPING, OLD_CONTACTED_ASKS, WON_STAGE_ASKS } from "@/lib/crm/acdri-stages";
import { cleanAsks, type StageAsk } from "@/lib/crm/stage-asks";
import { STAGE_COLOR_KEYS, stageNameProblem, type StageColor } from "@/lib/crm/stages";
import { isLevelNo } from "@/lib/org/authority-levels";
import { ownerLevelsOf } from "@/lib/projects/board";
import type { DB, Tx } from "./client";
import { logLeadEvent } from "./lead-writer";
import { UserFacingError } from "./quote-writer";
import { appUsers, crmStageChanges, crmStages, leads, projectStages, projectSteps, settings } from "./schema";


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
  /** Stages added by hand (no key) that took ACDRI's key instead of being added a second time. */
  adopted: number;
  /** Contacted / NDA stages that still asked the old three things and now ask what ACDRI's list says. */
  asksFixed: number;
}

const sameAsks = (a: readonly string[], b: readonly string[]) => a.length === b.length && b.every((x) => a.includes(x));
/** The starter stages (New, Contacted, Negotiation) are replaced on the mapping screen, so a stage with their name is never adopted. */
const STARTER_NAMES = new Set(Object.keys(GENERIC_STAGE_MAPPING).map((n) => n.toLowerCase()));

/**
 * Adds ACDRI's CRM stages (steps 1 to 14) and Project stages (15 to 27 + the outsourced extras + customer feedback).
 * It ONLY ADDS: no stage is deleted, no enquiry is moved. The old starter stages are dealt with on the mapping screen (mapStages).
 */
export async function applyAcdriStages(db: DB | Tx): Promise<ApplyResult> {
  return db.transaction(async (tx) => {
    // The same lock the other stage changes take, so two people can't break the rules together.
    await tx.execute(sql`select pg_advisory_xact_lock(4242003)`);
    const stages = await tx.select().from(crmStages).orderBy(asc(crmStages.sortOrder), asc(crmStages.createdAt));
    const result: ApplyResult = { crmAdded: 0, projectAdded: 0, adopted: 0, asksFixed: 0 };

    // 0. A stage staff added by hand, open, with no key and exactly ACDRI's name, IS that stage: it takes the key, and nothing else about it
    //    changes (name, colour, owner and place stay as staff set them); only an empty "what is asked" gets ACDRI's, since nobody set it.
    for (const d of ACDRI_CRM_STAGES) {
      if (stages.some((s) => s.key === d.key) || STARTER_NAMES.has(d.name.toLowerCase())) continue;
      const at = stages.findIndex((s) => !s.key && s.type === "OPEN" && s.name.trim().toLowerCase() === d.name.toLowerCase());
      if (at < 0) continue;
      const asks = stages[at].asks.length ? stages[at].asks : d.asks;
      await tx.update(crmStages).set({ key: d.key, asks }).where(eq(crmStages.id, stages[at].id));
      stages[at] = { ...stages[at], key: d.key, asks };
      result.adopted++;
    }
    const have = new Map(stages.filter((s) => s.key).map((s) => [s.key!, s]));

    // 1. The missing CRM stages, in ACDRI's order: each goes right after the ACDRI stage that comes before it on the sheet (so Contacted
    //    lands right after Enquiry Generation, even when the rest was added earlier), or just before Won and Lost when none is there yet.
    const ordered = [...stages];
    let created = 0;
    for (const [i, d] of ACDRI_CRM_STAGES.entries()) {
      if (have.has(d.key)) continue;
      const [row] = await tx
        .insert(crmStages)
        .values({ key: d.key, name: await freeName(tx, d.name), color: d.color, type: "OPEN", probability: d.probability, ownerLevel: d.ownerLevel, asks: d.asks, sortOrder: 0 })
        .returning();
      const before = ACDRI_CRM_STAGES.slice(0, i).reverse().map((x) => have.get(x.key)).find((s) => s && ordered.some((o) => o.id === s.id));
      const firstClosed = ordered.findIndex((s) => s.type !== "OPEN");
      const at = before ? ordered.findIndex((o) => o.id === before.id) + 1 : firstClosed < 0 ? ordered.length : firstClosed;
      ordered.splice(at, 0, row);
      have.set(d.key, row);
      created++;
    }
    result.crmAdded = created;

    // 1b. Contacted used to ask GST, pending and the NDA, and the NDA stage the same three. Where one still asks exactly those three (nobody
    //     changed it), it now asks what ACDRI's list says, so nobody is asked twice. A stage staff set differently is left alone.
    for (const d of ACDRI_CRM_STAGES.filter((x) => x.key === "contacted" || x.key === "nda")) {
      const st = have.get(d.key);
      if (!st || st.type !== "OPEN" || !sameAsks(st.asks, OLD_CONTACTED_ASKS) || sameAsks(st.asks, d.asks)) continue;
      await tx.update(crmStages).set({ asks: d.asks }).where(eq(crmStages.id, st.id));
      result.asksFixed++;
    }

    // 2. The Won stage asks how the customer confirmed (only when nobody set its asks yet).
    const won = ordered.find((s) => s.type === "WON");
    if (won && !won.asks.length) await tx.update(crmStages).set({ asks: WON_STAGE_ASKS }).where(eq(crmStages.id, won.id));

    // 3. Make room: the new stages sit before Won and Lost. Every stage keeps its place relative to the others.
    for (const [i, s] of ordered.entries()) if (s.sortOrder !== i + 1) await tx.update(crmStages).set({ sortOrder: i + 1 }).where(eq(crmStages.id, s.id));

    // 4. The Project stages.
    const haveProject = new Set((await tx.select({ key: projectStages.key }).from(projectStages)).map((p) => p.key));
    const [{ top }] = await tx.select({ top: sql<number>`coalesce(max(${projectStages.sortOrder}), 0)::int` }).from(projectStages);
    let order = top;
    for (const d of ACDRI_PROJECT_STAGES.filter((p) => !haveProject.has(p.key))) {
      const levels = d.ownerLevels ?? [d.ownerLevel];
      await tx.insert(projectStages).values({ key: d.key, name: d.name, color: d.color, path: d.path, ownerLevel: levels[0], ownerLevels: levels, sortOrder: ++order });
      result.projectAdded++;
    }
    await logChange(tx, "ACDRI_SET", { stage: "ACDRI's stages", crmAdded: result.crmAdded, projectAdded: result.projectAdded, adopted: result.adopted, asksFixed: result.asksFixed });
    return result;
  });
}

/** One line of the mapping screen: all the enquiries now in `fromId` go to `toId`. `expected` is the count the person saw. */
export interface StageMove {
  fromId: string;
  toId: string;
  expected: number;
}

export interface MapResult {
  /** Enquiries moved (each has a History line). */
  moved: number;
  /** Old stages removed because the move left them empty. */
  removed: string[];
}

/**
 * The mapping screen's confirm: each old stage's enquiries go to the new stage chosen for it, then the old stage, now empty, is removed.
 * Safe on a live system: nothing happens unless the number of enquiries in each old stage is still the number the person saw, and a stage
 * is only deleted when nothing (not even a deleted enquiry that could be restored) is in it any more. Only plain starter stages (no ACDRI
 * key, still open) can be mapped. Every moved enquiry gets a History line.
 */
export async function mapStages(db: DB | Tx, moves: StageMove[]): Promise<MapResult> {
  if (!moves.length) throw new UserFacingError("Please choose where at least one old stage goes.");
  if (new Set(moves.map((m) => m.fromId)).size !== moves.length) throw new UserFacingError("An old stage can only be listed once.");
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(4242003)`);
    const stages = await tx.select().from(crmStages).orderBy(asc(crmStages.sortOrder), asc(crmStages.createdAt));
    const byId = new Map(stages.map((s) => [s.id, s]));
    const fromIds = new Set(moves.map((m) => m.fromId));
    const result: MapResult = { moved: 0, removed: [] };
    for (const m of moves) {
      const from = byId.get(m.fromId);
      const to = byId.get(m.toId);
      if (!from || !to) throw new UserFacingError("A stage on this screen no longer exists. Please refresh the page and check the choices again.");
      if (from.type !== "OPEN" || from.key) throw new UserFacingError(`“${from.name}” is one of ACDRI's stages, or Won or Lost, so it can't be replaced here.`);
      if (to.type !== "OPEN") throw new UserFacingError("Enquiries can only be moved to an open stage. Won and Lost have their own steps (a customer, or a lost reason).");
      if (to.id === from.id || fromIds.has(to.id)) throw new UserFacingError(`“${from.name}” can't go to a stage that is itself being replaced. Please choose another.`);
    }
    const now = new Date();
    for (const m of moves) {
      const from = byId.get(m.fromId)!;
      const to = byId.get(m.toId)!;
      // ACDRI's stage was added as "Contacted (ACDRI)" because the old "Contacted" had the name; once the old one is gone it takes the plain name.
      const plainName = to.key && to.name === `${from.name} (ACDRI)` ? from.name : null;
      const inStage = await tx.select({ id: leads.id, deletedAt: leads.deletedAt }).from(leads).where(eq(leads.stageId, from.id)).for("update");
      const live = inStage.filter((l) => !l.deletedAt);
      if (live.length !== m.expected) throw new UserFacingError(`“${from.name}” had ${m.expected} ${m.expected === 1 ? "enquiry" : "enquiries"} when you looked and has ${live.length} now. Nothing was changed. Please open this screen again and check.`);
      if (inStage.length) {
        await tx.update(leads).set({ stageId: to.id, stageChangedAt: now }).where(eq(leads.stageId, from.id));
        for (const l of live) await logLeadEvent(tx, l.id, "STAGE", `Moved from ${from.name} to ${plainName ?? to.name} (ACDRI's stages were put in place)`, { from: from.name, to: plainName ?? to.name });
        result.moved += live.length;
      }
      const [set] = await tx.select({ move: settings.quoteCreatedMoveToStageId }).from(settings).where(eq(settings.id, 1));
      if (set?.move === from.id) await tx.update(settings).set({ quoteCreatedMoveToStageId: to.id }).where(eq(settings.id, 1));
      // Only an empty stage is removed (checked again, with deleted enquiries counted).
      const [{ left }] = await tx.select({ left: sql<number>`count(*)::int` }).from(leads).where(eq(leads.stageId, from.id));
      if (left === 0) {
        await tx.delete(crmStages).where(eq(crmStages.id, from.id));
        result.removed.push(from.name);
        if (plainName) {
          await tx.update(crmStages).set({ name: plainName, updatedAt: now }).where(eq(crmStages.id, to.id));
          byId.set(to.id, { ...to, name: plainName });
        }
      }
    }
    const rest = (await tx.select().from(crmStages).orderBy(asc(crmStages.sortOrder), asc(crmStages.createdAt)));
    for (const [i, s] of rest.entries()) if (s.sortOrder !== i + 1) await tx.update(crmStages).set({ sortOrder: i + 1 }).where(eq(crmStages.id, s.id));
    await logChange(tx, "STAGE_MAPPING", { stage: "Stage mapping", moved: result.moved, removed: result.removed, moves: moves.map((m) => ({ from: byId.get(m.fromId)!.name, to: byId.get(m.toId)!.name })) });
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

/**
 * Changes a project step. The owner can be one level (`ownerLevel`, as before) or several (`ownerLevels`, Issue #107: Invoice is for
 * Level 3 and Level 11). Whoever holds any of the levels may mark the step done; `ownerLevel` is kept as the first of them.
 */
export async function updateProjectStage(db: DB | Tx, id: string, patch: { name?: string; color?: string; path?: string; ownerLevel?: number | null; ownerLevels?: number[]; ownerUserId?: string | null }) {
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
    if (patch.ownerLevel !== undefined || patch.ownerLevels !== undefined || patch.ownerUserId !== undefined) {
      const wanted = patch.ownerLevels !== undefined ? patch.ownerLevels : patch.ownerLevel !== undefined ? (patch.ownerLevel == null ? [] : [patch.ownerLevel]) : ownerLevelsOf(s);
      const levels = [...new Set(wanted)].sort((a, b) => a - b);
      const user = patch.ownerUserId === undefined ? s.ownerUserId : patch.ownerUserId;
      for (const level of levels) await checkOwner(tx, level, null);
      await checkOwner(tx, null, user);
      set.ownerLevels = levels;
      set.ownerLevel = levels[0] ?? null;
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
    // A step that is on projects of the Project board (Module 5) is taken off the board instead: choose "No column" in Settings > Projects.
    const [onBoard] = await tx.select({ n: sql<number>`count(*)::int` }).from(projectSteps).where(eq(projectSteps.stageId, id));
    if (onBoard?.n) throw new UserFacingError(`“${s.name}” is a step of ${onBoard.n} ${onBoard.n === 1 ? "project" : "projects"} on the Project board, so it can't be deleted. Take it off the board instead: in Settings > Projects choose "No column" for it.`);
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

