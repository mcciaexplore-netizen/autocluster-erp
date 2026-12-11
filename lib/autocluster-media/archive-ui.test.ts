/* eslint-disable @typescript-eslint/ban-ts-comment */
// @ts-nocheck
/** The original app's tests/archive-ui.test.mjs, run here with the same assertions (node:test became vitest). */
import {vi} from 'vitest';
// The original runs these against a neutral fixture organisation ("Test Institute"), never the real configuration.
vi.mock('@/components/autocluster-media/organisation.json', async()=>({default:(await import('./fixtures/organisation.json')).default}));
import assert from 'node:assert/strict';
import {test} from 'vitest';
import {archiveQuery,readArchiveState,FILTER_DEFAULTS,canonicalPublisher,canonicalTopic,csvCell,clippingSearchText,clippingHeadline,publicationLabel,qualityMatches} from '@/components/autocluster-media/archive-ui';
test('CSV neutralizes formula prefixes including whitespace and tabs',()=>{for(const value of ['=1+1','+SUM(A1)','-1+2','@SUM(A1)','  =cmd','\t=1','\rtext'])assert.ok(csvCell(value).startsWith('"\''));assert.equal(csvCell('Plain, "quoted"'),'"Plain, ""quoted"""');});
test('share links restore the entire view and page',()=>{const state={...FILTER_DEFAULTS,dataset:'clippings',search:'PG0027 & सकाळ',quality:'OCR needs review',year:'2026',publisher:'Sakal',view:'list',sort:'Oldest'};assert.deepEqual(readArchiveState(archiveQuery(state,3)),{...state,page:3});});
test('clipping search includes connected and merged article references',()=>{const item={id:'CLIP-A',matchedRecordId:'PG0027',ocrHeadline:'> ६.2 SRA'};const record={id:'PG0027',title:'Readable headline',mergedRecordIds:['PG0001']};assert.match(clippingSearchText(item,record),/pg0027/);assert.match(clippingSearchText(item,record),/pg0001/);assert.equal(clippingHeadline(item,record),'Readable headline');assert.match(clippingHeadline(item),/headline needs review/);});
test('publisher variations group together without inventing topics',()=>{assert.equal(canonicalPublisher('Lokstta'),'Loksatta');assert.equal(canonicalPublisher('hindustan Times'),'Hindustan Times');assert.equal(canonicalPublisher('Long event description','https://www.linkedin.com/posts/example'),'LinkedIn');assert.equal(canonicalTopic('LinkedIn'),'Topic not assigned');});
test('month precision and unavailable dates are explicit',()=>{assert.equal(publicationLabel({date:'',year:2026,datePrecision:'month',publicationMonth:'2026-07'}),'July 2026');assert.equal(qualityMatches({date:'',year:2026},'Date unavailable'),true);assert.equal(qualityMatches({date:'',year:2026,publicationMonth:'2026-07'},'Date unavailable'),false);assert.equal(qualityMatches({ocrStatus:'Not requested'},'OCR not completed'),true);assert.equal(qualityMatches({matchStatus:'Ambiguous: OCR review required'},'Ambiguous connection'),true);});
