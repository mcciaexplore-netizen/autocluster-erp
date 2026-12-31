/**
 * The programme list (what Skill Development offers, to start a programme from) and the two Excel imports of Module 10. An import runs every row through
 * the same rules as typing it: the check does it and saves nothing, the import saves the good rows. Free of Next.js imports.
 */
import { and, eq, ne, sql } from "drizzle-orm";
import { todayInIndia } from "../lib/tickets";
import { type ImportResult, type ImportRow, MAX_ROWS } from "../lib/training/columns";
import { KIND_LABEL, PAY_LABEL, type PayMethod, type ProgrammeKind, TRN_LIMIT } from "../lib/training/rules";
import type { DB, Tx } from "./client";
import { UserFacingError } from "./quote-writer";
import { trnCatalogue } from "./schema-training";
import { mustTraining, trnLog, words, type TrnUser } from "./training-common";
import { mustBeOpenForEntry } from "./training-late";
import { lockProgramme, registerIn, rupees } from "./training-writer";

export interface CatalogueInput { title: string; kind: ProgrammeKind; fee: string; payMethod: PayMethod; description: string; isActive: boolean }

async function saveIn(tx: Tx, me: TrnUser, id: number | null, input: CatalogueInput, quiet = false): Promise<void> {
  const title = words(input.title, TRN_LIMIT.title, "the title");
  if (!(input.kind in KIND_LABEL)) throw new UserFacingError("Please choose the kind of programme.");
  if (!(input.payMethod in PAY_LABEL)) throw new UserFacingError("Please choose how the fee is paid.");
  const v = { title, kind: input.kind, fee: rupees(input.fee, "the fee"), payMethod: input.payMethod, description: words(input.description, TRN_LIMIT.text, "the description", false), isActive: input.isActive };
  const [same] = await tx.select({ id: trnCatalogue.id }).from(trnCatalogue).where(and(sql`lower(${trnCatalogue.title}) = lower(${title})`, id ? ne(trnCatalogue.id, id) : undefined));
  if (same) throw new UserFacingError(`${title} is already in the list.`);
  if (id) {
    const [r] = await tx.update(trnCatalogue).set({ ...v, updatedAt: new Date() }).where(eq(trnCatalogue.id, id)).returning({ id: trnCatalogue.id });
    if (!r) throw new UserFacingError("This programme is not in the list any more.");
  } else await tx.insert(trnCatalogue).values(v);
  if (!quiet) await trnLog(tx, { kind: "list", id: "1" }, id ? "list changed" : "list added", `Programme list: ${title} ${id ? "changed" : "added"}${v.isActive ? "" : ", not offered now"}.`, me.id);
}

export async function saveCatalogueItem(db: DB, me: TrnUser, id: number | null, input: CatalogueInput): Promise<void> {
  mustTraining(me, "training.manage");
  await db.transaction((tx) => saveIn(tx, me, id, input));
}

class Undo extends Error {}

/** Each row in its own savepoint: a bad one is listed, the good ones stay (or, for the check, nothing stays). */
async function eachRow(db: DB, rows: ImportRow[], checkOnly: boolean, begin: (tx: Tx) => Promise<void>, one: (tx: Tx, raw: Record<string, string>) => Promise<unknown>, end: (tx: Tx, good: number) => Promise<void>): Promise<ImportResult> {
  if (!rows.length || rows.length > MAX_ROWS) throw new UserFacingError(`Please import between 1 and ${MAX_ROWS} rows at a time.`);
  const result: ImportResult = { good: 0, bad: [] };
  try {
    await db.transaction(async (tx) => {
      await begin(tx);
      for (const { rowNo, raw } of rows) {
        try {
          await tx.transaction((row) => one(row, raw));
          result.good++;
        } catch (e) {
          if (!(e instanceof UserFacingError)) throw e;
          result.bad.push({ rowNo, name: raw.title ?? raw.name ?? "", problem: e.message });
        }
      }
      if (checkOnly) throw new Undo();
      if (!result.good) throw new UserFacingError("None of these rows can be imported. Please fix the problems and upload the file again.");
      await end(tx, result.good);
    });
  } catch (e) {
    if (!(e instanceof Undo)) throw e;
  }
  return result;
}

const pick = <K extends string>(labels: Record<K, string>, typed: string, empty: K, what: string): K => {
  if (!typed) return empty;
  const hit = (Object.keys(labels) as K[]).find((k) => labels[k].toLowerCase() === typed.toLowerCase());
  if (!hit) throw new UserFacingError(`${what} is one of: ${Object.values(labels).join(", ")}.`);
  return hit;
};

export async function importCatalogue(db: DB, me: TrnUser, rows: ImportRow[], checkOnly: boolean): Promise<ImportResult> {
  mustTraining(me, "training.manage");
  return eachRow(db, rows, checkOnly, async () => {}, (tx, r) => saveIn(tx, me, null, { title: r.title ?? "", kind: pick(KIND_LABEL, r.kind ?? "", "TRAINING", "The kind"), fee: r.fee ?? "", payMethod: pick(PAY_LABEL, r.payMethod ?? "", "PERSON", "How the fee is paid"), description: r.description ?? "", isActive: true }, true),
    (tx, n) => trnLog(tx, { kind: "list", id: "1" }, "list imported", `Programme list: ${n} added from an Excel file.`, me.id));
}

export async function importPeople(db: DB, me: TrnUser, programmeId: string, rows: ImportRow[], checkOnly: boolean, today = todayInIndia()): Promise<ImportResult> {
  mustTraining(me, "training.manage");
  let p: Awaited<ReturnType<typeof lockProgramme>>;
  return eachRow(db, rows, checkOnly,
    async (tx) => {
      p = await lockProgramme(tx, programmeId);
      if (p.status !== "OPEN") throw new UserFacingError("Registration opens once the programme is approved.");
      await mustBeOpenForEntry(tx, p, today);
    },
    (tx, r) => registerIn(tx, me, p, { name: r.name ?? "", phone: r.phone ?? "", email: r.email ?? "", organisation: r.organisation ?? "", designation: r.designation ?? "", fee: r.fee ? r.fee : null, feeReason: r.feeReason ?? "" }),
    (tx, n) => trnLog(tx, { kind: "programme", id: programmeId }, "imported", `${n} registered from an Excel file.`, me.id));
}
