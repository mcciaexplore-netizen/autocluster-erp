/**
 * The equipment ID pattern (Settings > Maintenance). Written like "XX/MC/{seq2}": everything is typed as it is, and {seq2}, {seq3} or
 * {seq4} stands for the running number (at least that many digits). The pattern is a setting: nothing of it is typed in the code.
 * An empty pattern means an ID is typed freely (letters, digits and . / - _ and spaces).
 */
export const ID_PATTERN_MAX = 60;
const TOKEN = /\{seq([2-4])\}/g;
const FREE_ID = /^[A-Za-z0-9][A-Za-z0-9 ._/-]*$/;

/** What is wrong with a pattern, or null. */
export function patternProblem(pattern: string): string | null {
  const p = pattern.trim();
  if (!p) return null;
  if (p.length > ID_PATTERN_MAX) return `Please keep the pattern under ${ID_PATTERN_MAX} characters.`;
  const tokens = [...p.matchAll(TOKEN)];
  if (tokens.length !== 1) return "Write the running number once, as {seq2}, {seq3} or {seq4} (for example XX/MC/{seq2}).";
  const rest = p.replace(TOKEN, "");
  if (/[{}]/.test(rest)) return "Only {seq2}, {seq3} and {seq4} may be written in braces.";
  if (!FREE_ID.test(p.replace(TOKEN, "0"))) return "Use letters, digits and . / - _ in the pattern.";
  return null;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\/-]/g, "\\$&");

function parts(pattern: string): { before: string; after: string; width: number } | null {
  const p = pattern.trim();
  if (!p || patternProblem(p)) return null;
  const m = [...p.matchAll(TOKEN)][0];
  const at = m.index ?? 0;
  return { before: p.slice(0, at), after: p.slice(at + m[0].length), width: Number(m[1]) };
}

/** The running number of an ID that follows the pattern, or null when it does not. */
export function seqOf(pattern: string, id: string): number | null {
  const t = parts(pattern);
  if (!t) return null;
  const m = new RegExp(`^${escape(t.before)}(\\d{${t.width},})${escape(t.after)}$`, "i").exec(id.trim());
  return m ? Number(m[1]) : null;
}

/** The next ID after the highest number already used by an ID that follows the pattern (or null with no pattern). */
export function nextEquipmentId(pattern: string, existing: readonly string[]): string | null {
  const t = parts(pattern);
  if (!t) return null;
  const top = existing.reduce((n, id) => Math.max(n, seqOf(pattern, id) ?? 0), 0);
  return `${t.before}${String(top + 1).padStart(t.width, "0")}${t.after}`;
}

/** Checks a typed ID: the right shape for the pattern when there is one, plain characters and a sensible length otherwise. */
export function idProblem(pattern: string, id: string, max = 40): string | null {
  const v = id.trim();
  if (!v) return "Please write the equipment ID.";
  if (v.length > max) return `Please keep the equipment ID under ${max} characters.`;
  if (!FREE_ID.test(v)) return "Use letters, digits and . / - _ in the equipment ID.";
  if (parts(pattern) && seqOf(pattern, v) == null) return `The equipment ID must look like ${pattern.trim().replace(TOKEN, (_x, n) => "0".repeat(Number(n)))} (the pattern in Settings > Maintenance).`;
  return null;
}
