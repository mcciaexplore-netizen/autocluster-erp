/* eslint-disable @typescript-eslint/ban-ts-comment */
// @ts-nocheck
/** The original app's tests/media-metadata.test.mjs, run here with the same assertions (node:test became vitest). */
import {vi} from 'vitest';
// The original runs these against a neutral fixture organisation ("Test Institute"), never the real configuration.
vi.mock('@/components/autocluster-media/organisation.json', async()=>({default:(await import('./fixtures/organisation.json')).default}));
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {test} from 'vitest';
import { calendarDate, comparePublicationDates, indiaToday, normalizeLanguage, peopleCategory, publicationYear, recordLookup, resolveClippingMetadata, uniqueCoverage, validPublicationDate, yearCounts } from '@/components/autocluster-media/media-metadata';

test('publication dates reject impossible days, future dates, ambiguous formats and trailing data', () => {
  for (const value of ['2026-02-30', '2026-02-29', '2026-13-01', '2026-12-07', '12/07/2026', '2026-07-12 extra']) assert.equal(validPublicationDate(value, '2026-09-10'), null);
  assert.equal(validPublicationDate('2026-07-12', '2026-09-10'), '2026-07-12');
  assert.equal(calendarDate('2024-02-29'), '2024-02-29');
  assert.equal(indiaToday(new Date('2026-09-09T19:00:00Z')), '2026-09-10');
});

test('missing years share a visible bucket and publication date overrides folder year', () => {
  const rows = [{ year: null }, { year: 0 }, {}, { date: '2025-02-11', year: 2026 }, { year: 2024 }];
  assert.deepEqual(yearCounts(rows, '2026-09-10'), [['2024', 1], ['2025', 1], ['Year not recorded', 3]]);
  assert.equal(publicationYear({ date: '2026-12-07', year: 2026 }, '2026-09-10'), null);
});

test('clippings inherit metadata, preserve explicit values, and tolerate missing links', () => {
  const article = { id: 'R1', language: 'Marathi', presence: 'Director' };
  assert.deepEqual(resolveClippingMetadata({ id: 'C1', matchedRecordId: 'R1' }, article), { id: 'C1', matchedRecordId: 'R1', year: null, language: 'Marathi', presence: 'Director' });
  assert.equal(resolveClippingMetadata({ language: 'Hindi' }, article).language, 'Hindi');
  assert.equal(resolveClippingMetadata({ language: 'Unknown' }, article).language, 'Marathi');
  assert.equal(resolveClippingMetadata({}).presence, 'Person not recorded');
});

test('count an article and its connected scans only once, including historical aliases', () => {
  const records = [{ id: 'R1', mergedRecordIds: ['OLD'], language: 'Marathi' }];
  const clippings = [{ id: 'C1', matchedRecordId: 'R1' }, { id: 'C2', matchedRecordId: 'OLD' }, { id: 'C3', matchedRecordId: 'missing' }, { id: 'C4' }];
  assert.equal(recordLookup(records).get('OLD'), records[0]);
  assert.deepEqual(uniqueCoverage(records, clippings).map(row => row.id), ['R1', 'C3', 'C4']);
});

test('languages are actual language labels; uncertain people are not asserted as the classified leader', () => {
  assert.equal(normalizeLanguage('PDF'), 'Language not recorded');
  assert.equal(normalizeLanguage('Webpage'), 'Language not recorded');
  assert.equal(normalizeLanguage('mr'), 'Marathi');
  assert.equal(normalizeLanguage('English / Marathi'), 'English / Marathi');
  assert.equal(peopleCategory('Asha Kulkarni'), 'Director / Asha Kulkarni');
  assert.equal(peopleCategory('आशा कुलकर्णी mentioned'), 'Director / Asha Kulkarni');
  assert.equal(peopleCategory('Both'), 'Director and Chair');
  assert.equal(peopleCategory('Asha Kulkarni and Ravi Deshmukh'), 'Director and Chair');
  assert.equal(peopleCategory('Test Institute Chair'), 'Test Institute Chair');
  assert.equal(peopleCategory('Chair'), 'Test Institute Chair');
  assert.equal(peopleCategory('Test Institute publication; Director occurrence not yet checked'), 'Test Institute / person not specified');
  assert.equal(peopleCategory('Test Institute relevance requires review'), 'Test Institute / person not specified');
  assert.equal(peopleCategory('Named / occurrence reported'), 'Person not recorded');
});

test('undated records sort last in both date directions', () => {
  assert.ok(comparePublicationDates('', '2020-01-01', true) > 0);
  assert.ok(comparePublicationDates('', '2020-01-01', false) > 0);
  assert.ok(comparePublicationDates('2020-01-01', '2021-01-01', true) < 0);
});

test('reviewed repairs preserve evidence, aliases and the original source values', () => {
  // Inline sample: a reviewed date correction that merged a duplicate record into the retained one.
  const records = [
    { id: 'R-NEW', date: '2026-07-12', mergedRecordIds: ['R-OLD'], evidenceImages: [{ originalFilename: 'scan-a.png' }, { originalFilename: 'scan-b.png' }], language: 'Marathi' },
    { id: 'R-LINK', url: 'https://example.com/story', date: '', language: 'Language not recorded' },
  ];
  const history = [
    { kind: 'date correction and duplicate merge', retainedRecordId: 'R-NEW', correctedDate: '2026-07-12', evidence: 'scan-a.png; scan-b.png', original: { id: 'R-OLD', date: '2025-07-12' } },
    { kind: 'link repair', retainedRecordId: 'R-LINK' },
  ];
  const lookup = recordLookup(records);
  assert.equal(lookup.get('R-OLD').id, 'R-NEW');
  assert.equal(lookup.get('R-OLD').date, '2026-07-12');
  const merges = history.filter(item => item.kind === 'date correction and duplicate merge');
  assert.equal(merges.length, 1);
  for (const item of merges) {
    const retained = lookup.get(item.retainedRecordId);
    assert.equal(retained.date, item.correctedDate);
    assert.ok(retained.evidenceImages.some(image => item.evidence.includes(image.originalFilename)));
    assert.ok(retained.mergedRecordIds.includes(item.original.id));
  }
  assert.match(lookup.get('R-LINK').url, /^https:\/\//);
  assert.equal(lookup.get('R-LINK').date, '');
  assert.equal(lookup.get('R-LINK').language, 'Language not recorded');
});

test('bundled archive data keeps unique identities and the language and people fields every clipping needs', () => {
  // Holds for an empty archive and for any data later added to the bundled files.
  const read = name => JSON.parse(readFileSync(new URL(`../../components/autocluster-media/${name}`, import.meta.url), 'utf8'));
  const records = read('records.json');
  const clippings = read('clippings.json');
  assert.ok(Array.isArray(records) && Array.isArray(clippings));
  assert.equal(new Set(records.map(item => item.id)).size, records.length);
  assert.equal(new Set(clippings.map(item => item.id)).size, clippings.length);
  assert.equal(new Set(clippings.map(item => item.sha256)).size, clippings.length);
  assert.ok(clippings.every(item => item.language && item.presence));
  const lookup = recordLookup(records);
  for (const record of records) for (const alias of record.mergedRecordIds ?? []) assert.equal(lookup.get(alias), record, `${alias} must resolve to the record that absorbed it`);
});
