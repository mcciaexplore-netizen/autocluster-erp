/**
 * The organisation settings as a form (pure): labels, units and limits for each value of
 * lib/payadv/org-settings.ts, and a parser that turns what was typed into validated settings
 * (using `orgSettingsSchema`) with errors in plain words.
 */
import { orgSettingsSchema, type OrgSettings } from "../org-settings";

export interface NumberField {
  kind: "number";
  key: Exclude<keyof OrgSettings, "emailFromName" | "msmeCc">;
  label: string;
  help: string;
  unit: string;
  min: number;
  max: number;
}
export interface TextField {
  kind: "text";
  key: "emailFromName" | "msmeCc";
  label: string;
  help: string;
  maxLength: number;
}
export type SettingField = NumberField | TextField;

export const SETTING_GROUPS: { title: string; description: string; keys: (keyof OrgSettings)[] }[] = [
  { title: "Emailed links", description: "How long the links in emails keep working.", keys: ["authorityLinkDays", "editLinkDays"] },
  { title: "Following up", description: "When a request that has not moved is flagged, and how much Finance can do at once.", keys: ["staleAfterDays", "bulkLimit"] },
  { title: "Expense rows", description: "The most rows a Cash Voucher or a Staff Reimbursement may have.", keys: ["maxCashVoucherRows", "maxReimbursementRows"] },
  { title: "File sizes", description: "The largest files people may attach.", keys: ["maxFileMb", "refundTotalMb"] },
  { title: "Emails", description: "How emails from the Payment Desk look to the people who get them.", keys: ["emailFromName", "msmeCc"] },
];

export const SETTING_FIELDS: SettingField[] = [
  { kind: "number", key: "authorityLinkDays", label: "Recommending link lasts", unit: "days", min: 1, max: 365, help: "How long the emailed \"recommend this request\" link works." },
  { kind: "number", key: "editLinkDays", label: "Correction link lasts", unit: "days", min: 1, max: 90, help: "How long the \"correct and resubmit\" link works after a request is sent back." },
  { kind: "number", key: "staleAfterDays", label: "Flag a request after", unit: "days", min: 1, max: 90, help: "A request is flagged as waiting too long after this many days in one stage." },
  { kind: "number", key: "bulkLimit", label: "Most requests in one bulk action", unit: "requests", min: 1, max: 200, help: "The largest number of requests Finance can change with one bulk action." },
  { kind: "number", key: "maxCashVoucherRows", label: "Cash Voucher: most expense rows", unit: "rows", min: 1, max: 50, help: "The most expense rows one Cash Voucher can have." },
  { kind: "number", key: "maxReimbursementRows", label: "Staff Reimbursement: most expense rows", unit: "rows", min: 1, max: 50, help: "The most expense rows one Staff Reimbursement can have." },
  { kind: "number", key: "maxFileMb", label: "Largest single file", unit: "MB", min: 1, max: 50, help: "No single attached file may be bigger than this." },
  { kind: "number", key: "refundTotalMb", label: "Refund: all files together", unit: "MB", min: 1, max: 100, help: "The most all files on one Refund request may add up to." },
  { kind: "text", key: "emailFromName", label: "Sender name on emails", maxLength: 80, help: "Shown as the sender. Leave empty to use the organisation's name." },
  { kind: "text", key: "msmeCc", label: "Copy of MSME request emails to", maxLength: 200, help: "One email address that gets a copy of the email asking a new vendor for MSME proof. Leave empty for nobody." },
];

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** What the form shows for each field: the saved value as text. */
export function settingsToForm(s: OrgSettings): Record<string, string> {
  return Object.fromEntries(SETTING_FIELDS.map((f) => [f.key, String(s[f.key])]));
}

export type SettingsParse = { ok: true; settings: OrgSettings } | { ok: false; errors: Record<string, string> };

/** Typed values -> validated settings, or one plain message per field that is wrong. */
export function parseSettingsInput(input: Record<string, unknown>): SettingsParse {
  const errors: Record<string, string> = {};
  const raw: Record<string, unknown> = {};
  for (const f of SETTING_FIELDS) {
    const v = input[f.key];
    if (f.kind === "number") {
      const text = typeof v === "number" ? String(v) : typeof v === "string" ? v.trim() : "";
      if (!text) errors[f.key] = `${f.label}: please enter a number.`;
      else if (!/^\d+$/.test(text)) errors[f.key] = `${f.label}: use a whole number, e.g. ${f.min}.`;
      else if (Number(text) < f.min || Number(text) > f.max) errors[f.key] = `${f.label}: use a number from ${f.min} to ${f.max}.`;
      else raw[f.key] = Number(text);
    } else {
      const text = typeof v === "string" ? v.trim() : "";
      if (text.length > f.maxLength) errors[f.key] = `${f.label}: keep it under ${f.maxLength} characters.`;
      else if (f.key === "msmeCc" && text && !EMAIL.test(text)) errors[f.key] = `${f.label}: this doesn't look like an email address. Enter one address, e.g. accounts@company.com.`;
      else raw[f.key] = text;
    }
  }
  if (Object.keys(errors).length) return { ok: false, errors };
  const parsed = orgSettingsSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, errors: { _form: parsed.error.issues[0]?.message ?? "Please check the settings." } };
  return { ok: true, settings: parsed.data };
}
