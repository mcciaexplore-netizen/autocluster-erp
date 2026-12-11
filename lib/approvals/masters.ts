import { LISTS_MESSAGE } from "@/lib/shared-lists/messages";
import "server-only";
import { unstable_cache } from "next/cache";
import { recordAudit, type AuditEntity } from "./audit";
import { ApprovalsError } from "./errors";
import type { ApprovalsUser } from "./host-adapter";
import * as store from "./store/masters";
import type { SimpleMasterRow } from "./store/masters";
import type { AprCategory, AprPublication } from "./types";
import type { MasterKind } from "./validation";

/**
 * The admin-managed lists behind the form dropdowns. Nothing is ever deleted (requests point at these rows): an item is made inactive
 * instead, which removes it from the dropdowns and keeps old requests readable. Every change is written to the admin audit.
 */

export type MasterRow = {
  id: string;
  name: string;
  active: boolean;
  sort: number;
  aliases?: string[];
  duplicateGroup?: string | null;
  mergedIntoId?: string | null;
  publicationTypeId?: string;
};

export type MasterInput = { name: string; sort?: number; aliases?: string[]; duplicateGroup?: string | null; publicationTypeId?: string };
export type MasterPatch = Partial<{ name: string; active: boolean; sort: number; aliases: string[]; duplicateGroup: string | null }>;

const META: Record<MasterKind, { entity: AuditEntity; label: string }> = {
  categories: { entity: "category", label: "category" },
  "hr-categories": { entity: "hr_category", label: "HR category" },
  branches: { entity: "branch", label: "branch" },
  "publication-types": { entity: "publication_type", label: "publication type" },
  publications: { entity: "publication", label: "publication" },
  departments: { entity: "department", label: "department" },
};

/** The lists other than categories and publications share one column shape (id, name, active, sort), so one set of store functions serves them all. */
const simpleRow = (r: SimpleMasterRow): MasterRow => ({ id: r.id, name: r.name, active: r.active, sort: r.sort });
const categoryRow = (r: AprCategory): MasterRow => ({
  id: r.id, name: r.name, active: r.active, sort: r.sort, aliases: r.aliases, duplicateGroup: r.duplicateGroup, mergedIntoId: r.mergedIntoId,
});
const publicationRow = (r: AprPublication): MasterRow => ({
  id: r.id, name: r.name, active: r.active, sort: 0, publicationTypeId: r.publicationTypeId,
});

export async function listMaster(kind: MasterKind, includeInactive: boolean): Promise<MasterRow[]> {
  if (kind === "categories") {
    const rows = await store.listCategoryRows(includeInactive);
    return rows.map(categoryRow);
  }
  if (kind === "publications") {
    const rows = await store.listPublicationRows(includeInactive);
    return rows.map(publicationRow);
  }
  const rows = await store.listSimpleMasterRows(kind, includeInactive);
  return rows.map(simpleRow);
}

async function getOne(kind: MasterKind, id: string): Promise<MasterRow> {
  const row = (await listMaster(kind, true)).find((r) => r.id === id);
  if (!row) throw new ApprovalsError(`That ${META[kind].label} no longer exists.`, 404);
  return row;
}

/** ERPOne shared lists: departments and branches follow the ERP's lists (Settings > Lists), so they are not changed here. */
const SHARED_KINDS: readonly MasterKind[] = ["departments", "branches"];
const refuseShared = (kind: MasterKind) => {
  if (SHARED_KINDS.includes(kind)) throw new ApprovalsError(LISTS_MESSAGE, 409);
};

export async function createMaster(kind: MasterKind, input: MasterInput, actor: ApprovalsUser): Promise<MasterRow> {
  refuseShared(kind);
  let row: MasterRow;
  if (kind === "categories") {
    const r = await store.insertCategory({ name: input.name, sort: input.sort ?? 0, aliases: input.aliases ?? [], duplicateGroup: input.duplicateGroup || null });
    row = categoryRow(r);
  } else if (kind === "publications") {
    if (!input.publicationTypeId) throw new ApprovalsError("Pick a publication type first.");
    const type = await store.findPublicationTypeId(input.publicationTypeId);
    if (!type) throw new ApprovalsError("That publication type no longer exists.", 404);
    const r = await store.insertPublication({ name: input.name, publicationTypeId: input.publicationTypeId });
    row = publicationRow(r);
  } else {
    const r = await store.insertSimpleMaster(kind, { name: input.name, sort: input.sort ?? 0 });
    row = simpleRow(r);
  }
  await recordAudit(actor, META[kind].entity, row.id, "create", `Added ${META[kind].label} "${row.name}"`, null, row);
  return row;
}

export async function updateMaster(kind: MasterKind, id: string, patch: MasterPatch, actor: ApprovalsUser): Promise<MasterRow> {
  refuseShared(kind);
  const before = await getOne(kind, id);
  // Aliases and duplicate flags only exist on categories, and order not on publications: a patch with nothing this list can use is a mistake.
  const usable = kind === "categories" ? ["name", "active", "sort", "aliases", "duplicateGroup"] : kind === "publications" ? ["name", "active"] : ["name", "active", "sort"];
  if (!Object.keys(patch).some((k) => usable.includes(k))) throw new ApprovalsError("Nothing to change.");
  let after: MasterRow;
  if (kind === "categories") {
    const r = await store.updateCategory(id, { name: patch.name, active: patch.active, sort: patch.sort, aliases: patch.aliases, duplicateGroup: patch.duplicateGroup });
    after = categoryRow(r);
  } else if (kind === "publications") {
    const r = await store.updatePublication(id, { name: patch.name, active: patch.active });
    after = publicationRow(r);
  } else {
    const r = await store.updateSimpleMaster(kind, id, { name: patch.name, active: patch.active, sort: patch.sort });
    after = simpleRow(r);
  }
  const changed = (Object.keys(patch) as (keyof MasterPatch)[]).filter((k) => JSON.stringify(before[k]) !== JSON.stringify(after[k]));
  if (changed.length) {
    await recordAudit(actor, META[kind].entity, id, "update", `Updated ${META[kind].label} "${before.name}": ${changed.join(", ")}`, before, after);
  }
  return after;
}

/** Case-insensitive union, keeping the first spelling of each. */
const union = (...lists: string[][]) => {
  const seen = new Set<string>();
  return lists.flat().filter((n) => !seen.has(n.toLowerCase()) && !!seen.add(n.toLowerCase()));
};

/**
 * Folds one category into another: requests move to the target, the source's name and aliases become aliases of the target, and the
 * source is deactivated. The statements run in an order that is safe to repeat, so a merge that stopped half way can simply be run again.
 */
export async function mergeCategories(sourceId: string, targetId: string, actor: ApprovalsUser): Promise<MasterRow> {
  if (sourceId === targetId) throw new ApprovalsError("Pick two different categories.");
  const source = await store.getCategory(sourceId);
  const target = await store.getCategory(targetId);
  if (!source || !target) throw new ApprovalsError("That category no longer exists.", 404);
  if (source.mergedIntoId) throw new ApprovalsError(`"${source.name}" has already been merged.`, 409);
  if (target.mergedIntoId || !target.active) throw new ApprovalsError(`"${target.name}" is inactive, so nothing can be merged into it.`, 409);

  await store.repointExpenditureCategory(sourceId, targetId);

  const aliases = union(target.aliases, [source.name], source.aliases).filter((a) => a.toLowerCase() !== target.name.toLowerCase());
  await store.setCategoryAliases(targetId, aliases);
  await store.markCategoryMerged(sourceId, targetId);

  // A group with a single member left is no longer a duplicate.
  if (source.duplicateGroup) {
    const left = await store.listActiveCategoryIdsInGroup(source.duplicateGroup);
    if (left.length <= 1) await store.clearDuplicateGroup(source.duplicateGroup);
  }

  const after = (await store.getCategory(targetId))!;
  await recordAudit(actor, "category", targetId, "merge", `Merged category "${source.name}" into "${target.name}"`, categoryRow(source), categoryRow(after));
  return categoryRow(after);
}

/**
 * The same lists, kept for five minutes and shared across requests, for screens where a list a few minutes old does no harm (the filters
 * above the request lists). The admin screens that change these lists, and the forms, keep reading them fresh with listMaster().
 */
export const listMasterCached = unstable_cache(
  async (kind: MasterKind, includeInactive: boolean) => listMaster(kind, includeInactive),
  ["master-list"],
  { revalidate: 300, tags: ["masters"] },
);
