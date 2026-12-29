/**
 * Plain-words messages for a form's input checks (Issue #104). Zod's own text ("Too big: expected number to be <=100000",
 * "Invalid input: expected number, received NaN") is a developer's message, so a person who types 1,000,000 hours or "abc" as a
 * quantity should see a sentence instead. `parsePlain` checks the input and, when it is wrong, throws an error that carries the first
 * problem as a sentence, which `runAction` shows as it is. Plain data and zod only: safe in the browser, the server and the tests.
 *
 * A message a schema gives on purpose ("Please add at least one line.", "Please choose a date.") is kept as written. Only zod's default
 * texts are rewritten, using the names the caller gives for each field.
 */
import { z } from "zod";

export interface PlainField {
  /** How the field reads inside a sentence: "hours", "the quantity". The first letter is capitalised at the start of a sentence. */
  name: string;
  /** A full sentence for "too big" / "too small", when the plain default does not say enough (a percentage, an amount in rupees). */
  tooBig?: string;
  tooSmall?: string;
}

export interface PlainNames {
  /** An array key and the word for one row of it: { lines: "Line", items: "Item" } gives "Line 1: ...". */
  rows?: Record<string, string>;
  /** A field key and how to call it. A field that is not listed gets a short, general sentence. */
  fields: Record<string, PlainField | string>;
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/** 100000 -> "100,000" (the grouping Pratik's issue asks for). */
const grouped = (n: number | bigint) => Number(n).toLocaleString("en-US", { maximumFractionDigits: 6 });
/** zod's own wording always starts like this; anything else was written on purpose by the schema. */
const isDefaultText = (m: string) => /^(Too (big|small)|Invalid (input|string|option|number|key|element)|Unrecognized key|Input not|Number must|String must|Required)/.test(m);

/** The sentence for one problem, or null when the schema's own message should stay. */
export function plainIssue(issue: z.core.$ZodIssue, names: PlainNames): string {
  const path = issue.path.map((p) => (typeof p === "symbol" ? String(p) : p));
  let prefix = "";
  for (let i = 0; i < path.length - 1; i++) {
    const word = typeof path[i] === "string" ? names.rows?.[path[i] as string] : undefined;
    const idx = path[i + 1];
    if (word && typeof idx === "number") prefix = `${word} ${idx + 1}: `;
  }
  if (!isDefaultText(issue.message)) return prefix + issue.message;
  const key = [...path].reverse().find((p): p is string => typeof p === "string");
  const raw = key ? names.fields[key] : undefined;
  const f: PlainField | undefined = typeof raw === "string" ? { name: raw } : raw;
  const name = f?.name ?? "this";
  const x = issue as unknown as { origin?: string; maximum?: number | bigint; minimum?: number | bigint; expected?: string };
  switch (issue.code) {
    case "too_big": {
      if (f?.tooBig) return prefix + f.tooBig;
      const n = grouped(x.maximum ?? 0);
      if (x.origin === "string") return `${prefix}${cap(name)} can be at most ${n} characters.`;
      if (x.origin === "array") return `${prefix}${cap(name)} can have at most ${n} entries.`;
      return `${prefix}${cap(name)} can be at most ${n}.`;
    }
    case "too_small": {
      if (f?.tooSmall) return prefix + f.tooSmall;
      const n = Number(x.minimum ?? 0);
      if (x.origin === "string") return n <= 1 ? `${prefix}Please fill in ${name}.` : `${prefix}${cap(name)} must be at least ${grouped(n)} characters.`;
      if (x.origin === "array") return `${prefix}Please add at least ${grouped(n)}.`;
      return n === 0 ? `${prefix}${cap(name)} cannot be negative.` : `${prefix}${cap(name)} must be at least ${grouped(n)}.`;
    }
    case "invalid_type":
      if (x.expected === "int") return `${prefix}Please enter ${name} as a whole number.`;
      if (x.expected === "number" || x.expected === "nan") return `${prefix}Please enter ${name} as a number.`;
      return `${prefix}Please fill in ${name}.`;
    default:
      return `${prefix}Please check ${name === "this" ? "the details" : name}.`;
  }
}

/** The first problem of a failed check, as a sentence. */
export const plainMessage = (error: z.ZodError, names: PlainNames) => (error.issues[0] ? plainIssue(error.issues[0], names) : "Please check the details.");

/**
 * schema.parse with plain-words errors. A wrong input throws a ZodError whose one issue is the sentence, so runAction (which shows the
 * first issue's message) needs no change.
 */
export function parsePlain<S extends z.ZodType>(schema: S, input: unknown, names: PlainNames): z.output<S> {
  const r = schema.safeParse(input);
  if (r.success) return r.data;
  throw new z.ZodError([{ code: "custom", message: plainMessage(r.error, names), path: [] }]);
}
