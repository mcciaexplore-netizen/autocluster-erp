/**
 * Item master import (Module 8, part B), the database side. Adds new items in bulk and fills EMPTY fields of items that already have
 * the item number; it never changes a value that is already there. All in one transaction: if anything fails, nothing is saved.
 * Kept free of Next.js imports so scripts and tests can use it. It is only ever called by a person's import (never from code on start).
 */
import { and, asc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { reportActivity } from "../lib/auth/actor";
import { importSummary, type CheckedMasterRow, type ExistingItem, type MasterContext } from "@/lib/purchase/item-master";
import type { DB, Tx } from "./client";
import { PUR_AREA, nameOf } from "./purchase-common";
import { UserFacingError } from "./quote-writer";
import { departments, invCategories, invItemDepartments, invItems, invUnits } from "./schema";

/** What the ERP has now: items by number and name, the categories, units and the departments an item may belong to. */
export async function loadMasterContext(db: DB | Tx): Promise<MasterContext> {
  const [items, itemDepts, cats, units, depts] = await Promise.all([
    db.select({ id: invItems.id, code: invItems.code, name: invItems.name, hsnCode: invItems.hsnCode, storagePlace: invItems.storagePlace }).from(invItems),
    db.select({ id: invItemDepartments.itemId }).from(invItemDepartments),
    db.select({ id: invCategories.id }).from(invCategories).where(eq(invCategories.isActive, true)),
    db.select({ id: invUnits.id }).from(invUnits).where(eq(invUnits.isActive, true)),
    db.select({ code: departments.code }).from(departments).where(eq(departments.isLab, true)),
  ]);
  const withDept = new Set(itemDepts.map((d) => d.id));
  const byCode = new Map<string, ExistingItem>();
  const nameToCode = new Map<string, string>();
  for (const i of items) {
    byCode.set(i.code.toUpperCase(), { id: i.id, code: i.code, name: i.name, hsnCode: i.hsnCode, storagePlace: i.storagePlace, hasDepartment: withDept.has(i.id) });
    nameToCode.set(i.name.trim().toLowerCase(), i.code);
  }
  return { byCode, nameToCode, categoryIds: new Set(cats.map((c) => c.id)), unitIds: new Set(units.map((u) => u.id)), deptCodes: new Set(depts.map((d) => d.code)) };
}

/** The lists the screen offers for the mapping. */
export async function masterChoices(db: DB | Tx) {
  const [cats, units, depts] = await Promise.all([
    db.select({ id: invCategories.id, name: invCategories.name }).from(invCategories).where(eq(invCategories.isActive, true)).orderBy(asc(invCategories.sortOrder), asc(invCategories.name)),
    db.select({ id: invUnits.id, name: invUnits.name }).from(invUnits).where(eq(invUnits.isActive, true)).orderBy(asc(invUnits.sortOrder), asc(invUnits.name)),
    db.select({ code: departments.code, name: departments.name }).from(departments).where(eq(departments.isLab, true)).orderBy(asc(departments.sortOrder)),
  ]);
  return { categories: cats, units, departments: depts };
}

const CHUNK = 400;

/**
 * Imports the rows (already checked, and ticked by the person). Each row is looked at once more inside the transaction: an item number
 * or a name that appeared meanwhile is skipped and counted, and a field that was filled in meanwhile is left alone.
 */
export async function importItemMaster(db: DB, rows: CheckedMasterRow[], unitId: string, userId: string, fileName: string) {
  if (!rows.length) throw new UserFacingError("Nothing is ticked that can be imported.");
  return db.transaction(async (tx) => {
    const adds = rows.filter((r) => r.status === "ADD");
    const fills = rows.filter((r) => r.status === "FILL" && r.existingId);
    for (const r of adds) if (!r.categoryId) throw new UserFacingError(`Row ${r.rowNo}: no item category was chosen.`);

    // ---- New items -------------------------------------------------------------------------------------------------------------------
    let skipped = 0;
    let added = 0;
    const takenCodes = new Set<string>();
    const takenNames = new Set<string>();
    for (let i = 0; i < adds.length; i += CHUNK) {
      const part = adds.slice(i, i + CHUNK);
      const codes = part.map((r) => r.itemNo.toUpperCase());
      const names = part.map((r) => r.desc.toLowerCase());
      for (const c of await tx.select({ code: invItems.code }).from(invItems).where(inArray(sql`upper(${invItems.code})`, codes))) takenCodes.add(c.code.toUpperCase());
      for (const n of await tx.select({ name: invItems.name }).from(invItems).where(inArray(sql`lower(${invItems.name})`, names))) takenNames.add(n.name.toLowerCase());
    }
    const fresh = adds.filter((r) => {
      const clash = takenCodes.has(r.itemNo.toUpperCase()) || takenNames.has(r.desc.toLowerCase());
      if (clash) skipped++;
      return !clash;
    });
    for (let i = 0; i < fresh.length; i += CHUNK) {
      const part = fresh.slice(i, i + CHUNK);
      const made = await tx
        .insert(invItems)
        .values(part.map((r) => ({ code: r.itemNo.toUpperCase(), name: r.desc, categoryId: r.categoryId!, unitId, storagePlace: r.place, hsnCode: r.hsn, isActive: true })))
        .onConflictDoNothing({ target: invItems.code })
        .returning({ id: invItems.id, code: invItems.code });
      added += made.length;
      skipped += part.length - made.length;
      const idByCode = new Map(made.map((m) => [m.code.toUpperCase(), m.id]));
      const links = part.flatMap((r) => (r.deptCode && idByCode.has(r.itemNo.toUpperCase()) ? [{ itemId: idByCode.get(r.itemNo.toUpperCase())!, deptCode: r.deptCode }] : []));
      if (links.length) await tx.insert(invItemDepartments).values(links).onConflictDoNothing();
    }

    // ---- Existing items: only the empty fields -----------------------------------------------------------------------------------------
    let filled = 0;
    for (const r of fills) {
      let touched = false;
      if (r.fills.includes("HSN or SAC code") && r.hsn) {
        const u = await tx.update(invItems).set({ hsnCode: r.hsn, updatedAt: new Date() }).where(and(eq(invItems.id, r.existingId!), or(isNull(invItems.hsnCode), eq(sql`btrim(${invItems.hsnCode})`, "")))).returning({ id: invItems.id });
        touched ||= u.length > 0;
      }
      if (r.fills.includes("where it is kept") && r.place) {
        const u = await tx.update(invItems).set({ storagePlace: r.place, updatedAt: new Date() }).where(and(eq(invItems.id, r.existingId!), or(isNull(invItems.storagePlace), eq(sql`btrim(${invItems.storagePlace})`, "")))).returning({ id: invItems.id });
        touched ||= u.length > 0;
      }
      if (r.fills.includes("department") && r.deptCode) {
        const has = await tx.select({ id: invItemDepartments.itemId }).from(invItemDepartments).where(eq(invItemDepartments.itemId, r.existingId!)).limit(1);
        if (!has.length) {
          await tx.insert(invItemDepartments).values({ itemId: r.existingId!, deptCode: r.deptCode }).onConflictDoNothing();
          touched = true;
        }
      }
      if (touched) filled++;
    }

    const by = await nameOf(tx, userId);
    const safeName = fileName.replace(/[^\w .()-]/g, "").slice(0, 120);
    await reportActivity(tx, { area: PUR_AREA, action: "item import", summary: `${by} imported the item master from ${safeName}: ${importSummary({ added, filled, skipped })}`, entityType: "pur_item_import", entityId: "item-master" });
    return { added, filled, skipped };
  });
}
