/**
 * Raw data sheets: one sheet per test per job card, made from a template (Settings > Lab work). The header starts with what the job
 * already knows (customer, inward number, dates, test and standard) and the person can change every value. Observation rows are added by
 * hand. A reading outside its acceptable range is marked on screen and in print, never blocked. Equipment comes from the facility list
 * (name, machine ID, calibration due date); a missing or past calibration date is a warning on the sheet.
 */
import { and, asc, eq } from "drizzle-orm";
import { LIMIT, tooLong } from "@/lib/lab/limits";
import { equipmentIds, packEquipment, startingHeader, type HeaderSourceValues } from "@/lib/lab/sheet";
import type { FieldValues, SheetRowValues, TemplateDefinition, TemplateField } from "@/lib/lab/types";
import { todayInIndia } from "@/lib/tickets";
import type { DB, Tx } from "./client";
import { approveDoc, beginEdit, checkDoc, lockDoc, sendBackDoc, stampPreparer } from "./lab-doc";
import { labLog, nameOf, SHEET_ENTITY } from "./lab-common";
import { inwardOf, leadParty, linkedDatesOf } from "./lab-links";
import { refuseBlockedPicks, registerPickIds } from "./maintenance-lab-link";
import { UserFacingError } from "./quote-writer";
import { labJobCards, labReports, labSheetRows, labSheets, labTemplates, labTests, projects, quoteFacilities } from "./schema";

/** What a new sheet's header can take from the job. */
export async function headerSourcesFor(db: DB | Tx, cardId: string, testName: string): Promise<HeaderSourceValues> {
  const [card] = await db.select().from(labJobCards).where(eq(labJobCards.id, cardId));
  if (!card) throw new UserFacingError("This job card could not be found.");
  const [p] = await db.select().from(projects).where(eq(projects.id, card.projectId));
  const party = p ? await leadParty(db, p.leadId) : null;
  const links = p ? await linkedDatesOf(db, p) : null;
  const inward = p ? await inwardOf(db, p.id) : { numbers: "", firstOn: null };
  const [test] = p?.deptCode ? await db.select().from(labTests).where(and(eq(labTests.deptCode, p.deptCode), eq(labTests.name, testName))) : [];
  const reports = await db.select({ n: labReports.number }).from(labReports).where(eq(labReports.cardId, cardId)).orderBy(asc(labReports.sampleNo));
  return {
    today: todayInIndia(),
    testName,
    standard: test?.standard ?? "",
    customerName: party?.customerName ?? "",
    inwardNo: inward.numbers,
    startDate: links?.testStart ?? null,
    endDate: links?.testEnd ?? null,
    reportNo: reports.map((r) => r.n).join(", ") || card.reportBase || "",
    sampleCount: reports.length ? String(reports.length) : "",
    requestDate: null,
  };
}

export async function createSheet(db: DB, cardId: string, templateId: string, testName: string, userId: string): Promise<{ id: string }> {
  const name = testName.trim();
  if (!name) throw new UserFacingError("Please write the test name.");
  if (name.length > LIMIT.short) throw new UserFacingError(tooLong("the test name", LIMIT.short));
  return db.transaction(async (tx) => {
    const [card] = await tx.select().from(labJobCards).where(eq(labJobCards.id, cardId));
    if (!card) throw new UserFacingError("This job card could not be found.");
    const [tpl] = await tx.select().from(labTemplates).where(eq(labTemplates.id, templateId));
    if (!tpl || !tpl.isActive) throw new UserFacingError("Please choose a data sheet template from the list.");
    const [dup] = await tx.select({ id: labSheets.id }).from(labSheets).where(and(eq(labSheets.cardId, cardId), eq(labSheets.testName, name)));
    if (dup) throw new UserFacingError("This job already has a data sheet for this test. Open that one, or give this test another name.");
    const header = startingHeader(tpl.definition, await headerSourcesFor(tx, cardId, name));
    const by = await nameOf(tx, userId);
    const [s] = await tx.insert(labSheets).values({ cardId, templateId, testName: name, headerValues: header, testedBy: userId, testedByName: by }).returning();
    await labLog(tx, { type: SHEET_ENTITY, id: s.id }, "created", `${by} started the ${tpl.name} data sheet for "${name}".`);
    return { id: s.id };
  });
}

export interface SheetInput {
  headerValues: FieldValues;
  testValues: FieldValues;
  rows: Record<string, SheetRowValues[]>;
}

function cleanValues(fields: TemplateField[], given: FieldValues, validFacility: Set<string>): FieldValues {
  const out: FieldValues = {};
  for (const f of fields) {
    if (f.type === "signer") continue;
    const raw = String(given[f.key] ?? "").replace(/\r\n/g, "\n").trim();
    if (!raw) continue;
    if (f.type === "equipment") {
      const ids = equipmentIds(raw);
      if (ids.some((i) => !validFacility.has(i))) throw new UserFacingError("A machine on the equipment list could not be found. Please choose it again.");
      if (ids.length) out[f.key] = packEquipment(ids);
      continue;
    }
    const max = f.type === "longtext" ? LIMIT.text : LIMIT.cell;
    if (raw.length > max) throw new UserFacingError(tooLong(`"${f.label}"`, max));
    if (f.type === "date" && !/^\d{4}-\d{2}-\d{2}$/.test(raw)) throw new UserFacingError(`Please choose a date for "${f.label}".`);
    out[f.key] = raw;
  }
  return out;
}

function cleanRows(def: TemplateDefinition, given: Record<string, SheetRowValues[]>): Record<string, SheetRowValues[]> {
  const out: Record<string, SheetRowValues[]> = {};
  for (const t of def.tables) {
    const rows = (given[t.key] ?? []).slice(0, LIMIT.rows + 1);
    if (rows.length > LIMIT.rows) throw new UserFacingError(`Please keep "${t.title}" to ${LIMIT.rows} rows or fewer.`);
    out[t.key] = rows
      .map((r) => {
        const row: SheetRowValues = {};
        for (const c of t.columns) {
          if (c.calc) continue;
          const v = String(r[c.key] ?? "").trim();
          if (!v) continue;
          if (v.length > LIMIT.cell) throw new UserFacingError(tooLong(`"${c.label}"`, LIMIT.cell));
          if (c.type === "date" && !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new UserFacingError(`Please choose a date for "${c.label}".`);
          if (c.type === "time" && !/^([01]?\d|2[0-3]):[0-5]\d$/.test(v)) throw new UserFacingError(`Please write "${c.label}" as a time, like 14:30.`);
          row[c.key] = v;
        }
        return row;
      })
      .filter((r) => Object.keys(r).length > 0);
  }
  return out;
}

export async function saveSheet(db: DB, id: string, input: SheetInput, userId: string, reason?: string | null) {
  return db.transaction(async (tx) => {
    const doc = await lockDoc(tx, SHEET_ENTITY, id);
    const [tpl] = await tx.select().from(labTemplates).where(eq(labTemplates.id, doc.templateId));
    if (!tpl) throw new UserFacingError("The template of this sheet could not be found.");
    // A pick is a facility, or (while Maintenance is on) a machine of the register.
    const facilities = new Set([...(await tx.select({ id: quoteFacilities.id }).from(quoteFacilities)).map((f) => f.id), ...(await registerPickIds(tx))]);
    const header = cleanValues(tpl.definition.headerFields, input.headerValues, facilities);
    const test = cleanValues(tpl.definition.testFields, input.testValues, facilities);
    // Under Maintenance's Block policy a machine newly picked on the sheet must be in calibration on the test date (nothing is checked while Maintenance is off).
    const picked = (values: FieldValues, fields: TemplateField[]) => fields.filter((f) => f.type === "equipment").flatMap((f) => equipmentIds(values[f.key]));
    const had = new Set([...picked(doc.headerValues, tpl.definition.headerFields), ...picked(doc.testValues, tpl.definition.testFields)]);
    const added = [...picked(header, tpl.definition.headerFields), ...picked(test, tpl.definition.testFields)].filter((i) => !had.has(i));
    await refuseBlockedPicks(tx, added, header.start_date ?? todayInIndia());
    const rows = cleanRows(tpl.definition, input.rows);
    const edit = await beginEdit(tx, SHEET_ENTITY, doc, userId, reason);
    await tx.update(labSheets).set({ headerValues: header, testValues: test, updatedAt: new Date() }).where(eq(labSheets.id, id));
    await tx.delete(labSheetRows).where(eq(labSheetRows.sheetId, id));
    const flat = tpl.definition.tables.flatMap((t) => rows[t.key].map((values, i) => ({ sheetId: id, tableKey: t.key, sortOrder: i, values })));
    if (flat.length) await tx.insert(labSheetRows).values(flat);
    await stampPreparer(tx, SHEET_ENTITY, id, userId);
    if (!edit.note) await labLog(tx, { type: SHEET_ENTITY, id }, "saved", `${await nameOf(tx, userId)} saved the data sheet.`);
    return { id, amendment: edit.amendment };
  });
}

export const checkSheet = (db: DB, id: string, userId: string) => db.transaction((tx) => checkDoc(tx, SHEET_ENTITY, id, userId));
export const approveSheet = (db: DB, id: string, userId: string) => db.transaction((tx) => approveDoc(tx, SHEET_ENTITY, id, userId));
export const sendBackSheet = (db: DB, id: string, userId: string, reason: string) => db.transaction((tx) => sendBackDoc(tx, SHEET_ENTITY, id, userId, reason));

export async function sheetDept(db: DB, id: string): Promise<string | null | undefined> {
  const [r] = await db.select({ d: projects.deptCode }).from(labSheets).innerJoin(labJobCards, eq(labJobCards.id, labSheets.cardId)).innerJoin(projects, eq(projects.id, labJobCards.projectId)).where(eq(labSheets.id, id));
  return r ? r.d : undefined;
}
