/**
 * Settings > Projects: the board columns and which column each project step sits in, the number patterns and choices (empty until ACDRI
 * chooses), the customer feedback link, the machine fields of the facility list, and the vendor list. Kept free of Next.js imports.
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import { reportActivity } from "../lib/auth/actor";
import { columnOfStage } from "@/lib/projects/board";
import { counterPatternProblem, isCounterReset, isCounterScope, patternProblem } from "@/lib/quotes/number";
import type { DB } from "./client";
import { doerOf, ensureProjectDefaults, getProjectSettings, projectColumnsInOrder, refreshProject } from "./project-writer";
import { UserFacingError } from "./quote-writer";
import { projectColumns, projectSettings, projectStages, projects, quoteFacilities, vendors } from "./schema";
import { purVendorProfiles } from "./schema-purchase";

const AREA = "Projects";
const note = (db: unknown, summary: string, entityType = "project_settings", entityId = "settings") => reportActivity(db, { area: AREA, action: "settings", summary, entityType, entityId });
const tidy = (v: string | null | undefined, max: number) => (v ?? "").replace(/\s+/g, " ").trim().slice(0, max);

// ---- Numbers, prefix and feedback link --------------------------------------------------------------------------------------------

export interface NumbersInput {
  numberPrefix: string;
  inwardPattern: string;
  inwardScope: string;
  inwardReset: string;
  challanOutPattern: string;
  challanInPattern: string;
  deliveryPattern: string;
  challanScope: string;
  challanReset: string;
  feedbackLink: string;
}

function checkSeries(label: string, pattern: string, scope: string, reset: string) {
  if (scope && !isCounterScope(scope)) throw new UserFacingError(`Please choose how the ${label} counts: for the whole institute or for each department.`);
  if (reset && !isCounterReset(reset)) throw new UserFacingError(`Please choose when the ${label} starts again: every month or every financial year.`);
  if (!pattern) return;
  const p = patternProblem(pattern);
  if (p) throw new UserFacingError(`The ${label} pattern: ${p}`);
  const m = counterPatternProblem(pattern, scope || null, reset || null);
  if (m) throw new UserFacingError(`The ${label} pattern: ${m}`);
}

export async function saveProjectNumbers(db: DB, input: NumbersInput) {
  const v = {
    numberPrefix: tidy(input.numberPrefix, 20),
    inwardPattern: tidy(input.inwardPattern, 80),
    inwardScope: input.inwardScope,
    inwardReset: input.inwardReset,
    challanOutPattern: tidy(input.challanOutPattern, 80),
    challanInPattern: tidy(input.challanInPattern, 80),
    deliveryPattern: tidy(input.deliveryPattern, 80),
    challanScope: input.challanScope,
    challanReset: input.challanReset,
    feedbackLink: tidy(input.feedbackLink, 300),
  };
  if (v.numberPrefix && !/^[A-Za-z0-9\-/._ ]+$/.test(v.numberPrefix)) throw new UserFacingError("The number prefix may only hold letters, numbers and - / . _");
  checkSeries("inward number", v.inwardPattern, v.inwardScope, v.inwardReset);
  checkSeries("challan (out) number", v.challanOutPattern, v.challanScope, v.challanReset);
  checkSeries("challan (in) number", v.challanInPattern, v.challanScope, v.challanReset);
  checkSeries("delivery challan number", v.deliveryPattern, v.challanScope, v.challanReset);
  if (v.feedbackLink && !/^https?:\/\/[^\s]+$/i.test(v.feedbackLink)) throw new UserFacingError("The customer feedback link must start with http:// or https://");
  await getProjectSettings(db);
  await db
    .update(projectSettings)
    .set({
      numberPrefix: v.numberPrefix || null,
      inwardPattern: v.inwardPattern || "{prefix}/{dept}/{mm}{yy}/{seq}",
      inwardScope: v.inwardScope || null,
      inwardReset: v.inwardReset || null,
      challanOutPattern: v.challanOutPattern || null,
      challanInPattern: v.challanInPattern || null,
      deliveryPattern: v.deliveryPattern || null,
      challanScope: v.challanScope || null,
      challanReset: v.challanReset || null,
      feedbackLink: v.feedbackLink || null,
      updatedAt: new Date(),
    })
    .where(eq(projectSettings.id, 1));
  await note(db, "The number patterns, how the running numbers count and the customer feedback link were saved.");
}

// ---- Board columns ---------------------------------------------------------------------------------------------------------------

async function ensureColumnRows(db: DB) {
  const have = await db.select({ k: projectColumns.key }).from(projectColumns).limit(1);
  if (have.length) return;
  const cols = await projectColumnsInOrder(db);
  await db.insert(projectColumns).values(cols).onConflictDoNothing();
}

export async function addColumn(db: DB, name: string) {
  const n = tidy(name, 40);
  if (n.length < 2) throw new UserFacingError("Please give the column a name.");
  await ensureColumnRows(db);
  const cols = await projectColumnsInOrder(db);
  if (cols.some((c) => c.name.toLowerCase() === n.toLowerCase())) throw new UserFacingError("There is already a column with this name.");
  const key = `c_${Math.random().toString(36).slice(2, 8)}`;
  await db.insert(projectColumns).values({ key, name: n, sortOrder: (cols.at(-1)?.sortOrder ?? 0) + 10 });
  await note(db, `Board column “${n}” was added.`);
}

export async function renameColumn(db: DB, key: string, name: string) {
  const n = tidy(name, 40);
  if (n.length < 2) throw new UserFacingError("Please give the column a name.");
  await ensureColumnRows(db);
  const cols = await projectColumnsInOrder(db);
  const c = cols.find((x) => x.key === key);
  if (!c) throw new UserFacingError("This column could not be found.");
  if (cols.some((x) => x.key !== key && x.name.toLowerCase() === n.toLowerCase())) throw new UserFacingError("There is already a column with this name.");
  await db.update(projectColumns).set({ name: n }).where(eq(projectColumns.key, key));
  await note(db, `Board column “${c.name}” was renamed “${n}”.`);
}

export async function moveColumn(db: DB, key: string, dir: "left" | "right") {
  await ensureColumnRows(db);
  const cols = await projectColumnsInOrder(db);
  const i = cols.findIndex((c) => c.key === key);
  if (i < 0) throw new UserFacingError("This column could not be found.");
  const j = dir === "left" ? i - 1 : i + 1;
  if (j < 0 || j >= cols.length) return;
  const order = [...cols];
  [order[i], order[j]] = [order[j], order[i]];
  await db.transaction(async (tx) => {
    for (const [idx, c] of order.entries()) await tx.update(projectColumns).set({ sortOrder: (idx + 1) * 10 }).where(eq(projectColumns.key, c.key));
  });
  await note(db, `Board column “${cols[i].name}” was moved ${dir}.`);
}

export async function deleteColumn(db: DB, key: string) {
  await ensureColumnRows(db);
  const cols = await projectColumnsInOrder(db);
  const c = cols.find((x) => x.key === key);
  if (!c) throw new UserFacingError("This column could not be found.");
  if (cols.length <= 1) throw new UserFacingError("The board needs at least one column.");
  const stages = await db.select().from(projectStages);
  const used = stages.filter((s) => columnOfStage(s) === key);
  if (used.length) {
    // A project's card sits in the column of its current step, so a column with steps in it may well have cards in it.
    const [{ n: cards }] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(projects)
      .where(and(inArray(projects.currentStageId, used.map((s) => s.id)), inArray(projects.status, ["ACTIVE", "ON_HOLD"])));
    throw new UserFacingError(
      `“${c.name}” can't be deleted yet: ${cards ? `${cards} ${cards === 1 ? "project has its card" : "projects have their cards"} there, and ` : ""}${used.length} ${used.length === 1 ? "step sits" : "steps sit"} in it (${used.slice(0, 3).map((s) => s.name).join(", ")}${used.length > 3 ? "…" : ""}). Move ${used.length === 1 ? "it" : "them"} to another column, or to “No column”, first; the cards move with ${used.length === 1 ? "it" : "them"}.`,
    );
  }
  await db.delete(projectColumns).where(eq(projectColumns.key, key));
  await note(db, `Board column “${c.name}” was deleted.`);
}

/** Puts a project step in a column ("" = no column: it is not a step on the board). Projects already open get or lose the step. */
export async function setStageColumn(db: DB, stageId: string, column: string, userId: string) {
  await ensureColumnRows(db);
  const cols = await projectColumnsInOrder(db);
  if (column && !cols.some((c) => c.key === column)) throw new UserFacingError("That column no longer exists. Please refresh the page.");
  return db.transaction(async (tx) => {
    const [s] = await tx.select().from(projectStages).where(eq(projectStages.id, stageId));
    if (!s) throw new UserFacingError("This step could not be found.");
    await tx.update(projectStages).set({ boardColumn: column }).where(eq(projectStages.id, stageId));
    const open = await tx.select({ id: projects.id }).from(projects).where(inArray(projects.status, ["ACTIVE", "ON_HOLD", "CLOSED"]));
    const by = await doerOf(tx, userId);
    for (const p of open) await refreshProject(tx, p.id, by);
    await note(tx, `“${s.name}” now sits in ${column ? `the “${cols.find((c) => c.key === column)?.name}” column` : "no column (it is not a step on the board)"}.`);
    return { projects: open.length };
  });
}

/** Adds the "Work at the vendor" step for outsourced jobs when it is missing. */
export async function addStandardSteps(db: DB) {
  const r = await ensureProjectDefaults(db);
  if (r.added) await note(db, "The step “Work at the vendor” was added for outsourced jobs.");
  return r;
}

// ---- Machine fields on the facility list -------------------------------------------------------------------------------------------

export async function saveFacilityMachine(db: DB, facilityId: string, input: { machineCode: string; calibrationDueOn: string }) {
  const code = tidy(input.machineCode, 60);
  const due = input.calibrationDueOn.trim();
  if (due && (!/^\d{4}-\d{2}-\d{2}$/.test(due) || Number.isNaN(Date.parse(`${due}T00:00:00Z`)))) throw new UserFacingError("Please choose the calibration due date.");
  const [f] = await db.select().from(quoteFacilities).where(eq(quoteFacilities.id, facilityId));
  if (!f) throw new UserFacingError("This facility could not be found.");
  await db.update(quoteFacilities).set({ machineCode: code || null, calibrationDueOn: due || null }).where(eq(quoteFacilities.id, facilityId));
  await note(db, `Facility “${f.name}” (${f.deptCode}): machine ID ${code || "cleared"}, calibration due ${due || "cleared"}.`, "project_settings", "facilities");
}

// ---- Vendors ---------------------------------------------------------------------------------------------------------------------

export interface VendorInput {
  name: string;
  phone: string;
  email: string;
  address: string;
  isActive: boolean;
}

export async function saveVendor(db: DB, id: string | null, input: VendorInput) {
  const name = tidy(input.name, 120);
  if (name.length < 2) throw new UserFacingError("Please write the vendor's name.");
  const email = tidy(input.email, 120);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new UserFacingError("Please check the vendor's email address.");
  const row = { name, phone: tidy(input.phone, 30) || null, email: email || null, address: tidy(input.address, 300) || null, isActive: input.isActive };
  const dup = await db.select({ id: vendors.id }).from(vendors).where(id ? sql`lower(${vendors.name}) = ${name.toLowerCase()} and ${vendors.id} <> ${id}` : sql`lower(${vendors.name}) = ${name.toLowerCase()}`).limit(1);
  if (dup.length) throw new UserFacingError("There is already a vendor with this name.");
  if (id) {
    // A vendor with a Purchase registration is made inactive or active in Purchase > Vendors, where the reason is kept (Module 8).
    const [now] = await db.select({ active: vendors.isActive, registered: purVendorProfiles.vendorId }).from(vendors).leftJoin(purVendorProfiles, eq(purVendorProfiles.vendorId, vendors.id)).where(eq(vendors.id, id));
    if (now?.registered && now.active !== input.isActive) throw new UserFacingError("This vendor is registered in Purchase. Make it inactive or active again there (Purchase > Vendors), where the reason is kept.");
    const r = await db.update(vendors).set({ ...row, updatedAt: new Date() }).where(eq(vendors.id, id)).returning({ id: vendors.id });
    if (!r.length) throw new UserFacingError("This vendor could not be found.");
    await note(db, `Vendor “${name}” was changed.`, "project_settings", "vendors");
    return { id };
  }
  const [v] = await db.insert(vendors).values(row).returning({ id: vendors.id });
  await note(db, `Vendor “${name}” was added.`, "project_settings", "vendors");
  return { id: v.id };
}

