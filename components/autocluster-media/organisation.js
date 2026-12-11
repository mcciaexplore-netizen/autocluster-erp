// The single place where the monitored organisation's names, people and wording are read from.
// Everything here is derived from config/organisation.json; nothing in the app names an organisation directly.
import config from './organisation.json' with { type: 'json' };

/**
 * @typedef {{id:string;shortLabel:string;filterLabel:string;presenceLabel:string;terms:string[];roleTerms?:string[];classification?:{shortName:string}}} Leader
 * @typedef {{id:string;label:string;terms:string[]}} Entity
 */

export const BRAND = config.branding;
export const ORG = config.organisation;
export const WATCHES = config.watches;
export const SEARCH_SUGGESTIONS = [...new Set([...(config.searchSuggestions || []), ...config.leaders.flatMap((leader) => leader.terms)])];
export const ERROR_REPORT_URL = String(config.errorReportUrl || '');
/** @type {Leader[]} */
export const LEADERS = /** @type {Leader[]} */ (config.leaders);

/** Lower-case, trimmed text in which hyphens, dashes and underscores read as spaces: "Auto-Cluster" is "auto cluster". */
export const lower = (value) => String(value ?? '').normalize('NFKC').toLowerCase().replace(/[-‐-―_]+/g, ' ').replace(/\s+/g, ' ').trim();
export const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A phrase as regex source: words may be separated by whitespace or a hyphen; Latin phrases are matched on word boundaries. */
export function phraseSource(phrase) {
  const body = escapeRegex(lower(phrase)).replace(/ /g, '[\\s\\-\\u2010-\\u2015_]+');
  return /^[a-z0-9 .&']+$/.test(lower(phrase)) ? `\\b${body}\\b` : body;
}
export const alternation = (phrases) => phrases.map(phraseSource).join('|');
export const termsPattern = (phrases) => (phrases.length ? new RegExp(alternation(phrases)) : /(?!)/);
export const textHasAny = (text, terms) => { const value = lower(text); return terms.some((term) => value.includes(lower(term))); };

export const ORG_TERMS = ORG.terms.map(lower);
export const leaderTerms = (leader) => leader.terms.map(lower);
export const leaderRoleTerms = (leader) => (leader.roleTerms || []).map(lower);

/** The organisation first, then each configured person: the options of the "People / organisation" filter. */
/** @type {Entity[]} */
export const ENTITIES = [
  { id: 'organisation', label: ORG.filterLabel, terms: ORG_TERMS },
  ...LEADERS.map((leader) => ({ id: leader.id, label: leader.filterLabel, terms: leaderTerms(leader) })),
];
export const ENTITY_LABELS = ENTITIES.map((entity) => entity.label);

/** Which of the entities a piece of text mentions, keyed by entity id. */
export function entityFlags(value) {
  const text = lower(value);
  return Object.fromEntries(ENTITIES.map((entity) => [entity.id, entity.terms.some((term) => text.includes(term))]));
}
export function entityMatchesLabel(flags, label) {
  const entity = ENTITIES.find((item) => item.label === label);
  return entity ? Boolean(flags[entity.id]) : true;
}

/** The (single) person whose articles, quotes and interviews are classified; null when none is configured. */
export const CLASSIFIED = LEADERS.find((leader) => leader.classification) || null;
export const CLASSIFICATION_NAME = CLASSIFIED?.classification?.shortName || '';
export const CLASSIFICATION_TITLE = CLASSIFIED ? `${CLASSIFICATION_NAME} content classification` : '';
export const CLASSIFICATION_TYPES = CLASSIFIED
  ? [`Post/article written by ${CLASSIFICATION_NAME}`, `Quote given by ${CLASSIFICATION_NAME}`, `Conversation with ${CLASSIFICATION_NAME}`]
  : [];

/** Every phrase that identifies a headline as being about the organisation or a configured person. */
export const RELEVANCE_TERMS = [...ORG_TERMS, ...LEADERS.flatMap(leaderTerms)];
export const SEARCH_ALIAS_GROUPS = [
  ORG.searchAliases.map(lower),
  ...LEADERS.map((leader) => leaderTerms(leader)),
];
export const STOPWORD_TERMS = [...ORG_TERMS.flatMap((term) => term.split(' ')), ...LEADERS.flatMap((leader) => leaderTerms(leader).flatMap((term) => term.split(' ')))];

/** "Person not specified" label for coverage that names the organisation only. */
export const ORG_ONLY_PRESENCE = `${ORG.short} / person not specified`;

/** The choices of the "People / organisation" field when a clipping is added, and the label a detected mention gets. */
export const REVIEW_PRESENCE = `${ORG.short} relevance requires review`;
export const PRESENCE_OPTIONS = [`${ORG.short} mention`, ...LEADERS.map((leader) => `${leader.filterLabel} mention`), REVIEW_PRESENCE];
export function detectPresenceLabel(text) {
  const value = lower(text);
  for (const leader of LEADERS) if ([...leaderTerms(leader), ...leaderRoleTerms(leader)].some((term) => value.includes(term))) return `${leader.filterLabel} mention`;
  if (ORG_TERMS.some((term) => value.includes(term))) return `${ORG.short} mention`;
  return REVIEW_PRESENCE;
}
