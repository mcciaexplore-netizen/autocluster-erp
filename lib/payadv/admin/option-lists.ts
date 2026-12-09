/** Editable dropdown lists (pure): what one choice in pa_options may look like. */

export const TDS_LIST_KEY = "TDS_RATE";
export const MAX_OPTION_LENGTH = 80;

export interface CleanOption {
  label: string;
  value: string;
}

/** "5.0" -> "5", "31.20" -> "31.2", "05" -> "5". null when it is not a percentage from 0 to 100 with at most 2 decimals. */
export function normalizePercent(raw: string): string | null {
  const t = raw.trim().replace(/%$/, "").trim();
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(t)) return null;
  const n = Number(t);
  if (n < 0 || n > 100) return null;
  return String(n);
}

/** Cleans one choice. For the TDS list the label and the value are the same percentage. */
export function cleanOption(listKey: string, raw: { label?: string | null; value?: string | null }): { ok: true; option: CleanOption } | { ok: false; message: string } {
  if (listKey === TDS_LIST_KEY) {
    const p = normalizePercent(String(raw.value ?? raw.label ?? ""));
    if (p === null) return { ok: false, message: "Enter a percentage from 0 to 100, with up to two decimals, e.g. 10 or 31.2." };
    return { ok: true, option: { label: p, value: p } };
  }
  const label = String(raw.label ?? raw.value ?? "").trim().replace(/\s+/g, " ");
  if (!label) return { ok: false, message: "Please enter the choice." };
  if (label.length > MAX_OPTION_LENGTH) return { ok: false, message: `Keep the choice under ${MAX_OPTION_LENGTH} characters.` };
  const value = String(raw.value ?? "").trim().replace(/\s+/g, " ") || label;
  if (value.length > MAX_OPTION_LENGTH) return { ok: false, message: `Keep the choice under ${MAX_OPTION_LENGTH} characters.` };
  return { ok: true, option: { label, value } };
}

/** "TDS_RATE" -> "Tds rate": a readable name for a list that has no title of its own. */
export function humanizeListKey(key: string): string {
  const s = key.toLowerCase().replace(/_/g, " ");
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Moves one id up or down in an ordered list (the screen's arrows). Returns the new order. */
export function moveId(ids: string[], id: string, direction: "up" | "down"): string[] {
  const i = ids.indexOf(id);
  const j = direction === "up" ? i - 1 : i + 1;
  if (i < 0 || j < 0 || j >= ids.length) return ids;
  const next = [...ids];
  [next[i], next[j]] = [next[j], next[i]];
  return next;
}
