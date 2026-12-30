/**
 * Is what a test report tests on its lab's NABL scope? A test is covered when a certificate that is valid on the report's date lists it by name
 * and, when the scope names a standard, for the standard the report names. Small differences in spaces, dots, dashes and capitals do not matter.
 */
import type { ReportContent } from "@/lib/lab/types";

export interface ScopeTest {
  testName: string;
  standard: string;
  certificateNo: string;
  validFrom: string | null;
  validUntil: string;
}
export interface ReportedTest {
  name: string;
  standard: string;
}
export interface NablResult {
  covered: boolean;
  /** The tests that are not covered, as the report names them. */
  missing: string[];
  certificateNos: string[];
  /** The sentence of Settings > Documents, as it stood. */
  text: string;
}

const key = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
const parts = (s: string) => s.split(/[,;\n]|\s&\s|\sand\s/i).map((x) => x.trim()).filter(Boolean);

/** The tests a report names, in the layout it prints in. */
export function testsOfReport(c: ReportContent, format: "SAMPLE_WISE" | "CONSOLIDATED"): ReportedTest[] {
  const list = format === "SAMPLE_WISE" ? c.tests.map((t) => ({ name: t.name.trim(), standard: t.method.trim() })) : [{ name: (c.testName || c.annex1.testName).trim(), standard: c.testStandard.trim() }];
  return list.filter((t) => t.name);
}

function match(name: string, standard: string, scope: readonly ScopeTest[]): ScopeTest | null {
  const n = key(name);
  const named = scope.filter((s) => key(s.testName) === n);
  const said = [standard, ...parts(standard)].map(key);
  return named.find((s) => !s.standard.trim() || said.includes(key(s.standard))) ?? null;
}

/** Null when the scope says nothing (the lab has no scope entered, or the report names no test): then nothing about NABL is printed. */
export function checkScope(tests: readonly ReportedTest[], scope: readonly ScopeTest[], onDate: string, text: string): NablResult | null {
  if (!scope.length || !tests.length) return null;
  const valid = scope.filter((s) => s.validUntil >= onDate && (!s.validFrom || s.validFrom <= onDate));
  const missing: string[] = [];
  const certs = new Set<string>();
  for (const t of tests) {
    const whole = match(t.name, t.standard, valid);
    // One box may name several tests ("Tensile, Hardness"): then each of them has to be covered.
    const each = whole ? [{ name: t.name, hit: whole }] : parts(t.name).map((name) => ({ name, hit: match(name, t.standard, valid) }));
    for (const e of each) {
      if (e.hit) certs.add(e.hit.certificateNo);
      else if (!missing.includes(e.name)) missing.push(e.name);
    }
  }
  return { covered: missing.length === 0, missing, certificateNos: missing.length ? [] : [...certs], text };
}

/** What the report prints: the sentence, and the tests it is about. Empty when every test is covered. */
export const notCoveredLine = (r: NablResult) => (r.covered ? "" : `${r.text.trim().replace(/[.:]+$/, "")}: ${r.missing.join(", ")}.`);
