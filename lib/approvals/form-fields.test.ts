/**
 * Approval System: the form layout the Support Admin sets (names, order, hidden fields, extra fields) and the answers to the extra fields.
 * Ported 1:1 from the original App Hub tests/unit.ts (same inputs, same expected values, same names).
 * The original compares with JSON.stringify, so does this file.
 */
import { describe, expect, it } from "vitest";
import { BUILTIN, FORM_KEYS, checkCustomAnswers, mergeFields, type FormField, type FormFieldRow } from "@/lib/approvals/form-fields";

const eq = (name: string, got: () => unknown, want: unknown) =>
  it(name, () => {
    expect(JSON.stringify(got())).toBe(JSON.stringify(want));
  });

/** Computed on first use, so a failure while building a fixture fails the tests that use it, not the whole file. */
const lazy = <T,>(make: () => T) => {
  let box: { value: T } | undefined;
  return () => (box ??= { value: make() }).value;
};

const row = (o: Partial<FormFieldRow> & { key: string }): FormFieldRow => ({ form: "hr", label: o.key, builtin: true, kind: "text", required: false, hidden: false, sortOrder: 0, options: [], ...o });

const hrSet = lazy(() => mergeFields("hr", [
  row({ key: "name", label: "Full name", sortOrder: 10 }), row({ key: "description", label: "Details", sortOrder: 15 }), row({ key: "email", label: "Email", sortOrder: 20, hidden: true }),
  row({ key: "category", sortOrder: 30, hidden: true }), row({ key: "c_aaaa1111", label: "Employee code", builtin: false, kind: "text", required: true, sortOrder: 1000 }),
  row({ key: "c_bbbb2222", label: "Grade", builtin: false, kind: "select", options: ["A", "B"], sortOrder: 1010, hidden: true }),
]));
const answers = (given: Record<string, string>, fields: FormField[] = hrSet()) => checkCustomAnswers(fields, given);
const kinds = lazy(() => mergeFields("hr", [
  row({ key: "c_n", label: "Count", builtin: false, kind: "number", sortOrder: 1 }), row({ key: "c_d", label: "Due", builtin: false, kind: "date", sortOrder: 2 }),
  row({ key: "c_s", label: "Grade", builtin: false, kind: "select", options: ["A", "B"], sortOrder: 3 }), row({ key: "c_t", label: "Note", builtin: false, kind: "textarea", sortOrder: 4 }),
]));

describe("approvals/form-fields", () => {
  eq("form fields: with nothing set, every form has its own fields in the default order, none hidden", () => FORM_KEYS.map((f) => [mergeFields(f, []).map((x) => x.key).join(), mergeFields(f, []).some((x) => x.hidden)]), FORM_KEYS.map((f) => [BUILTIN[f].map((d) => d.key).join(), false]));
  eq("form fields: a built-in field can be renamed and moved, and an optional one hidden", () => [hrSet().slice(0, 3).map((f) => f.label), hrSet().find((f) => f.key === "email")?.hidden], [["Full name", "Details", "Email"], true]);
  eq("form fields: a field the request cannot do without is never hidden, whatever is stored", () => hrSet().find((f) => f.key === "category")?.hidden, false);
  eq("form fields: the extra fields come with their kind, whether they are required, their choices and their place", () => hrSet().filter((f) => !f.builtin).map((f) => [f.key, f.label, f.kind, f.required, f.options.join("|"), f.hidden]), [["c_aaaa1111", "Employee code", "text", true, "", false], ["c_bbbb2222", "Grade", "select", false, "A|B", true]]);
  eq("form fields: a required extra field must be answered", () => [answers({}), answers({ c_aaaa1111: "   " })], [{ ok: false, error: '"Employee code" is required.' }, { ok: false, error: '"Employee code" is required.' }]);
  eq("form fields: an answer is kept with the name the field has now, and a hidden field is not asked", () => answers({ c_aaaa1111: " E-42 ", c_bbbb2222: "Z" }), { ok: true, values: [{ key: "c_aaaa1111", label: "Employee code", value: "E-42" }] });
  eq("form fields: a number, a date and a dropdown choice are checked, and a long text is not cut", () => [
    answers({ c_n: "12.5", c_d: "2026-10-31", c_s: "B", c_t: "x".repeat(4000) }, kinds()).ok, answers({ c_n: "twelve" }, kinds()).ok, answers({ c_d: "31/10/2026" }, kinds()).ok, answers({ c_s: "C" }, kinds()).ok, answers({ c_t: "x".repeat(4001) }, kinds()).ok,
  ], [true, false, false, false, false]);
});
