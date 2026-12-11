/* eslint-disable @typescript-eslint/ban-ts-comment */
// @ts-nocheck
/** The original app's tests/audit-regressions.test.mjs, run here with the same assertions (node:test became vitest). */
import {vi} from 'vitest';
// The original runs these against a neutral fixture organisation ("Test Institute"), never the real configuration.
vi.mock('@/components/autocluster-media/organisation.json', async()=>({default:(await import('./fixtures/organisation.json')).default}));
import {test} from 'vitest';
import assert from 'node:assert/strict';
import {bilingualMatch,safeLink,reportLink,reportRevision,isCoverageArticle,monthRows} from '@/components/autocluster-media/coverage-intelligence';
import {coverageWorkbook} from '@/components/autocluster-media/monthly-report';
// Relative evidence links are made absolute against the site's own address (NEXT_PUBLIC_SITE_URL, else the local default).
const siteOrigin=process.env.NEXT_PUBLIC_SITE_URL||'http://localhost:3000';
test('partial names and advertised Marathi aliases match without dropping literal tokens',()=>{for(const q of ['Asha','आशा कुलकर्णी','Asha Kulkarni'])assert.equal(bilingualMatch('Asha Kulkarni at Test Institute',q),true,q);assert.equal(bilingualMatch('MSME support','एमएसएमई'),true);assert.equal(bilingualMatch('PG0012','PG0013'),false)});
test('safe relative evidence links work in readers and exported workbooks',async()=>{assert.equal(safeLink('/api/uploads/AUTO-123/image'),'/api/uploads/AUTO-123/image');assert.equal(reportLink('/api/uploads/AUTO-123/image'),new URL('/api/uploads/AUTO-123/image',siteOrigin).href);for(const url of ['//evil.test/a','/\\evil.test/a','javascript:alert(1)','data:text/html,x'])assert.equal(safeLink(url),null,url);const {default:ExcelJS}=await import('exceljs');const book=new ExcelJS.Workbook();await book.xlsx.load(await coverageWorkbook([{id:'A',title:'Headline',date:'2025-01-01',publisher:'Sakal',evidenceImageUrl:'/api/uploads/A/image'}],'test'));assert.equal(book.getWorksheet('Coverage').getCell('I2').value,new URL('/api/uploads/A/image',siteOrigin).href)});
test('all e-paper dates retain precision and report freshness includes data changes',()=>{
 // Small inline sample (the bundled e-paper archive starts empty): month-precision issues, a dated issue and one with no date at all.
 const epapers=[
  ...['2026-01','2026-02','2026-03'].map((month,i)=>({id:`EP-M${i}`,title:`Monthly issue ${i}`,publisher:'Sakal',date:'',year:2026,datePrecision:'month',publicationMonth:month})),
  {id:'EP-D1',title:'Dated issue',publisher:'Sakal',date:'2026-02-14',year:2026,datePrecision:'day',publicationMonth:''},
  {id:'EP-U1',title:'Undated issue',publisher:'Sakal',date:'',year:2026,datePrecision:'unavailable',publicationMonth:''},
 ];
 const monthly=epapers.filter(r=>r.datePrecision==='month');assert.equal(monthly.length,3);
 for(const r of monthly)assert.ok(monthRows(epapers,r.publicationMonth).some(x=>x.id===r.id));
 assert.deepEqual(monthRows(epapers,'2026-02').map(r=>r.id).sort(),['EP-D1','EP-M1']);
 assert.deepEqual(monthRows(epapers,'2026-04'),[]);
 for(const month of ['2026-01','2026-02','2026-03'])assert.equal(monthRows(epapers,month).some(x=>x.id==='EP-U1'),false,month);
 assert.notEqual(reportRevision([{id:'A',title:'Old'}]),reportRevision([{id:'A',title:'Corrected'}]));
 // No record ids are special-cased any more: every article counts as coverage.
 for(const id of ['AUTO-1','PG0001','EP-U1'])assert.equal(isCoverageArticle({id}),true,id);
});
