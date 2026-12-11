// "Content classification" of coverage of the one configured key person: written by them, quoted, or in conversation.
// (Kept under the original's module and export names so every consumer behaves as before; the person and the wording come from
// config/organisation.json. With no classified person configured the list is empty and every function answers null.)
import { CLASSIFICATION_TYPES, CLASSIFIED, alternation, leaderRoleTerms, leaderTerms } from './organisation.js';

export const DG_ENGAGEMENT_TYPES: readonly string[] = CLASSIFICATION_TYPES;

export type DgEngagementType = string;

const markers = CLASSIFIED ? [...leaderTerms(CLASSIFIED), ...leaderRoleTerms(CLASSIFIED)] : [];
const NAME = CLASSIFIED ? `(?:${alternation(leaderTerms(CLASSIFIED))})` : '(?!)';

export function normalizeDgEngagementType(value: unknown): DgEngagementType | null {
  const candidate = String(value ?? '').trim();
  return DG_ENGAGEMENT_TYPES.find((item) => item === candidate) ?? null;
}

export function mentionsDg(value: unknown) {
  if (!CLASSIFIED) return false;
  const text = String(value ?? '').toLowerCase();
  return markers.some((marker) => text.includes(marker));
}

const authored = CLASSIFIED ? [
  new RegExp(`\\b(?:article|post|column|op[- ]?ed|blog|note)\\s+by\\s+(?:mr\\.?\\s+)?${NAME}`),
  new RegExp(`${NAME}(?:'s)?\\s+(?:article|post|column|op[- ]?ed|blog|note)\\b`),
  new RegExp(`\\b(?:written|authored|penned)\\s+by\\s+(?:mr\\.?\\s+)?${NAME}`),
  new RegExp(`${NAME}.{0,45}(?:लेख|स्तंभ|ब्लॉग|लिखित)`),
] : [];
const conversation = CLASSIFIED ? [
  new RegExp(`\\b(?:interview|conversation|dialogue|podcast|webinar|fireside chat|q\\s*&\\s*a)\\b[^.!?\\n]{0,35}\\b(?:with|featuring|guest:?|of)\\s+(?:mr\\.?\\s+)?${NAME}`),
  new RegExp(`${NAME}(?:'s)?\\b[^.!?\\n]{0,18}\\b(?:interview|conversation|dialogue|podcast|webinar)\\b`),
  new RegExp(`${NAME}\\b[^.!?\\n]{0,45}\\b(?:was interviewed|interviewed by|in conversation with|speaks with|talks to)\\b`),
  new RegExp(`(?:मुलाखत|संवाद|पॉडकास्ट|वेबिनार)[^।.!?\\n]{0,35}(?:मध्ये|यांच्याशी|सोबत)\\s*${NAME}`),
  new RegExp(`${NAME}[^।.!?\\n]{0,18}(?:मुलाखत|संवाद|पॉडकास्ट|वेबिनार)`),
] : [];
const quote = CLASSIFIED ? [
  new RegExp(`\\b(?:mr\\.?\\s+)?${NAME}\\b[^.!?\\n]{0,55}\\b(?:said|says|stated|told|noted|commented|remarked|pointed out|observed|reacted|emphasised|emphasized)\\b`),
  new RegExp(`\\b(?:said|says|stated|told|according to|noted|commented|remarked|pointed out|observed|emphasised|emphasized)\\b[^.!?\\n]{0,55}\\b(?:mr\\.?\\s+)?${NAME}`),
  new RegExp(`${NAME}[^।.!?\\n]{0,55}(?:म्हणाले|सांगितले|नमूद केले|मत व्यक्त|प्रतिक्रिया दिली|स्पष्ट केले)`),
  new RegExp(`(?:म्हणाले|सांगितले|नमूद केले|मत व्यक्त|प्रतिक्रिया दिली|स्पष्ट केले)[^।.!?\\n]{0,55}${NAME}`),
] : [];

export function inferDgEngagementType(value: unknown): DgEngagementType | null {
  const text = String(value ?? '').toLowerCase().replace(/\s+/g, ' ');
  if (!mentionsDg(text)) return null;
  if (authored.some((pattern) => pattern.test(text))) return DG_ENGAGEMENT_TYPES[0];
  if (conversation.some((pattern) => pattern.test(text))) return DG_ENGAGEMENT_TYPES[2];
  if (quote.some((pattern) => pattern.test(text))) return DG_ENGAGEMENT_TYPES[1];
  return null;
}

export function resolveDgEngagementType(explicit: unknown, evidence: unknown) {
  return normalizeDgEngagementType(explicit) ?? inferDgEngagementType(evidence);
}

export type DgClassifiableRecord = {
  dgEngagementType?: unknown;
  title?: unknown;
  description?: unknown;
  presence?: unknown;
  topic?: unknown;
  notes?: unknown;
  publisher?: unknown;
  format?: unknown;
};

export function recordDgEvidence(record: DgClassifiableRecord) {
  return `${record.title ?? ''} ${record.description ?? ''} ${record.presence ?? ''} ${record.topic ?? ''} ${record.notes ?? ''} ${record.publisher ?? ''} ${record.format ?? ''}`;
}

export function resolveRecordDgEngagementType(record: DgClassifiableRecord): DgEngagementType | null {
  const explicit = normalizeDgEngagementType(record.dgEngagementType);
  if (explicit) return explicit;
  if (!CLASSIFIED) return null;

  const presence = String(record.presence ?? '').toLowerCase();
  const format = String(record.format ?? '').toLowerCase().trim();
  if (/\b(?:authored|co-authored)(?:\b|;)/.test(presence)) return DG_ENGAGEMENT_TYPES[0];
  if (/\binterview(?:;\s*named)?\b/.test(presence) || ['interview', 'news interview', 'tv interview'].includes(format)) {
    return DG_ENGAGEMENT_TYPES[2];
  }
  if (/\bquoted(?:;\s*named)?\b|\bname,\s*quote\b|\bdg quote recorded\b/.test(presence)) {
    return DG_ENGAGEMENT_TYPES[1];
  }
  if (presence.includes('named or pictured in clipping')) return null;
  return inferDgEngagementType(recordDgEvidence(record));
}
