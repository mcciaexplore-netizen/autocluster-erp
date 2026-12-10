import "server-only";
import type { AprFormField } from "../types";
import { notConnectedRead, notConnectedWrite } from "./not-connected";

/**
 * Store: how the request forms are laid out (apr_form_fields), set by the Support Admin. NOT CONNECTED: reads answer "nothing stored" (the
 * service then falls back to the built-in field list, see mergeFields in form-fields.ts), writes are refused.
 * Used by lib/approvals/form-config.ts.
 */

/** One row to write: a built-in field's override or an extra field. The id and the creation time are the database's. */
export type FormFieldInsert = Pick<AprFormField, "form" | "key" | "label" | "builtin" | "kind" | "required" | "hidden" | "sortOrder" | "options">;

/**
 * The stored rows of one form (the overrides of its built-in fields and its extra fields).
 *
 * @original form-config.ts getFormFields, saveFormFields
 * ```ts
 * await db.select().from(aprFormFields).where(eq(aprFormFields.form, form))
 * ```
 */
export async function listFormFieldRows(form: string): Promise<AprFormField[]> {
  void form;
  return notConnectedRead("form-fields.listFormFieldRows", []);
}

/**
 * The stored rows of every form, for the editor.
 *
 * @original form-config.ts getAllFormFields
 * ```ts
 * const rows = await db.select().from(aprFormFields);
 * ```
 */
export async function listAllFormFieldRows(): Promise<AprFormField[]> {
  return notConnectedRead("form-fields.listAllFormFieldRows", []);
}

/**
 * Saves one field of a form: inserted, or, when the (form, key) pair already exists (unique apr_form_fields_form_key_uq), its label, builtin,
 * kind, required, hidden, sortOrder and options are replaced.
 *
 * @original form-config.ts saveFormFields
 * ```ts
 * await db.insert(aprFormFields).values(r).onConflictDoUpdate({
 *   target: [aprFormFields.form, aprFormFields.key],
 *   set: { label: r.label, builtin: r.builtin, kind: r.kind, required: r.required, hidden: r.hidden, sortOrder: r.sortOrder, options: r.options },
 * });
 * ```
 */
export async function upsertFormField(row: FormFieldInsert): Promise<void> {
  void row;
  return notConnectedWrite("form-fields.upsertFormField");
}

/**
 * Deletes the extra fields taken out of a form's list (answers already given on requests are kept with those requests, so nothing submitted changes).
 *
 * @original form-config.ts saveFormFields
 * ```ts
 * await db.delete(aprFormFields).where(and(eq(aprFormFields.form, form), inArray(aprFormFields.key, gone)));
 * ```
 */
export async function deleteFormFields(form: string, keys: string[]): Promise<void> {
  void form;
  void keys;
  return notConnectedWrite("form-fields.deleteFormFields");
}
