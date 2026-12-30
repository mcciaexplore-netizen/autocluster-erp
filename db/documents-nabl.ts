/**
 * The NABL scope (Module 11): each lab's certificates and the tests on them, and the check of a test report against it. Nothing is deleted: a
 * certificate or a test taken off the list is kept with its date. Kept free of Next.js imports.
 */
import { and, asc, eq, isNull } from "drizzle-orm";
import { checkScope, testsOfReport, type NablResult, type ScopeTest } from "../lib/documents/nabl";
import { DOC_LIMIT } from "../lib/documents/rules";
import type { ReportContent } from "../lib/lab/types";
import { todayInIndia } from "../lib/tickets";
import type { DB, Tx } from "./client";
import { docLog, getDocSettings, needManage, words, type DocUser } from "./documents-common";
import { moduleIsOn } from "./module-switch";
import { UserFacingError } from "./quote-writer";
import { departments } from "./schema";
import { docNablCertificates, docNablTests } from "./schema-documents";

export interface CertificateInput {
  deptCode: string;
  certificateNo: string;
  validFrom: string | null;
  validUntil: string;
}

export async function saveCertificate(db: DB, me: DocUser, id: string | null, input: CertificateInput): Promise<string> {
  return db.transaction(async (tx) => {
    await needManage(tx, me);
    const certificateNo = words(input.certificateNo, DOC_LIMIT.number, "the certificate number");
    if (input.validFrom && input.validFrom > input.validUntil) throw new UserFacingError("The last day has to be on or after the first day.");
    const [dept] = await tx.select({ name: departments.name }).from(departments).where(eq(departments.code, input.deptCode));
    if (!dept) throw new UserFacingError("Please choose the lab.");
    const values = { deptCode: input.deptCode, certificateNo, validFrom: input.validFrom, validUntil: input.validUntil, updatedAt: new Date() };
    const said = `${certificateNo} (${dept.name}), valid ${input.validFrom ? `from ${input.validFrom} ` : ""}until ${input.validUntil}`;
    if (!id) {
      const [c] = await tx.insert(docNablCertificates).values(values).returning({ id: docNablCertificates.id });
      await docLog(tx, { kind: "nabl", id: c.id }, "certificate added", `Added NABL certificate ${said}.`, me.id);
      return c.id;
    }
    const [old] = await tx.select().from(docNablCertificates).where(and(eq(docNablCertificates.id, id), isNull(docNablCertificates.removedAt))).for("update");
    if (!old) throw new UserFacingError("This certificate could not be found.");
    if (old.deptCode === values.deptCode && old.certificateNo === certificateNo && old.validFrom === values.validFrom && old.validUntil === values.validUntil) return id;
    await tx.update(docNablCertificates).set(values).where(eq(docNablCertificates.id, id));
    await docLog(tx, { kind: "nabl", id }, "certificate changed", `Changed NABL certificate ${old.certificateNo} (valid until ${old.validUntil}) to ${said}.`, me.id);
    return id;
  });
}

export async function removeCertificate(db: DB, me: DocUser, id: string) {
  await db.transaction(async (tx) => {
    await needManage(tx, me);
    const [c] = await tx.update(docNablCertificates).set({ removedAt: new Date() }).where(and(eq(docNablCertificates.id, id), isNull(docNablCertificates.removedAt))).returning();
    if (c) await docLog(tx, { kind: "nabl", id }, "certificate removed", `Took NABL certificate ${c.certificateNo} off the list. It no longer covers any test.`, me.id);
  });
}

/** Adds tests to a certificate, one per line: "Test name | Standard" (the standard may be left out). A test already there is skipped. */
export async function addScopeTests(db: DB, me: DocUser, certificateId: string, lines: { testName: string; standard: string }[]): Promise<number> {
  return db.transaction(async (tx) => {
    await needManage(tx, me);
    const [c] = await tx.select().from(docNablCertificates).where(and(eq(docNablCertificates.id, certificateId), isNull(docNablCertificates.removedAt))).for("update");
    if (!c) throw new UserFacingError("This certificate could not be found.");
    if (!lines.length) throw new UserFacingError("Please write at least one test.");
    if (lines.length > 500) throw new UserFacingError("Please add up to 500 tests at a time.");
    const have = new Set((await tx.select().from(docNablTests).where(and(eq(docNablTests.certificateId, certificateId), isNull(docNablTests.removedAt)))).map((t) => `${t.testName}|${t.standard}`.toLowerCase()));
    const add: { certificateId: string; testName: string; standard: string }[] = [];
    for (const l of lines) {
      const testName = words(l.testName, DOC_LIMIT.name, "the test's name");
      const standard = words(l.standard, DOC_LIMIT.name, "the standard", false);
      const k = `${testName}|${standard}`.toLowerCase();
      if (have.has(k)) continue;
      have.add(k);
      add.push({ certificateId, testName, standard });
    }
    if (!add.length) return 0;
    await tx.insert(docNablTests).values(add);
    await docLog(tx, { kind: "nabl", id: certificateId }, "tests added", `Added to the scope of ${c.certificateNo}: ${add.map((t) => (t.standard ? `${t.testName} (${t.standard})` : t.testName)).join(", ")}.`, me.id);
    return add.length;
  });
}

export async function removeScopeTest(db: DB, me: DocUser, testId: string) {
  await db.transaction(async (tx) => {
    await needManage(tx, me);
    const [t] = await tx.update(docNablTests).set({ removedAt: new Date() }).where(and(eq(docNablTests.id, testId), isNull(docNablTests.removedAt))).returning();
    if (t) await docLog(tx, { kind: "nabl", id: t.certificateId }, "test removed", `Took ${t.testName}${t.standard ? ` (${t.standard})` : ""} off the scope.`, me.id);
  });
}

/** Every test of a lab's scope with its certificate, valid or not. */
export async function scopeOf(db: DB | Tx, deptCode: string): Promise<ScopeTest[]> {
  return db
    .select({ testName: docNablTests.testName, standard: docNablTests.standard, certificateNo: docNablCertificates.certificateNo, validFrom: docNablCertificates.validFrom, validUntil: docNablCertificates.validUntil })
    .from(docNablTests)
    .innerJoin(docNablCertificates, eq(docNablCertificates.id, docNablTests.certificateId))
    .where(and(eq(docNablCertificates.deptCode, deptCode), isNull(docNablTests.removedAt), isNull(docNablCertificates.removedAt)))
    .orderBy(asc(docNablTests.testName));
}

/** The report against its lab's scope on the report's date. Null while the module is off, or the lab has no scope entered: the report then prints as before. */
export async function nablOfReport(db: DB | Tx, deptCode: string | null, content: ReportContent, format: "SAMPLE_WISE" | "CONSOLIDATED"): Promise<NablResult | null> {
  if (!deptCode || !(await moduleIsOn(db, "documents"))) return null;
  const scope = await scopeOf(db, deptCode);
  if (!scope.length) return null;
  return checkScope(testsOfReport(content, format), scope, content.reportDate ?? todayInIndia(), (await getDocSettings(db)).notCoveredText);
}
