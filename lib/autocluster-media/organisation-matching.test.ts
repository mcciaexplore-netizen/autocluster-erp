/* eslint-disable @typescript-eslint/ban-ts-comment */
// @ts-nocheck
/** The original app's tests/organisation-matching.test.mjs, run here with the same assertions (node:test became vitest). */
import {vi} from 'vitest';
// The original runs these against a neutral fixture organisation ("Test Institute"), never the real configuration.
vi.mock('@/components/autocluster-media/organisation.json', async()=>({default:(await import('./fixtures/organisation.json')).default}));
import {test} from 'vitest';
import assert from 'node:assert/strict';
import {ORG_TERMS, REVIEW_PRESENCE, detectPresenceLabel, entityFlags, termsPattern} from '@/components/autocluster-media/organisation';
// Runs against the neutral fixture (tests/fixtures/organisation.json): organisation "Test Institute" (alias TINST), person Asha Kulkarni.
test('hyphens and dashes read as spaces when finding the organisation or a person',()=>{
 for(const text of ['Test-Institute opens lab','TEST–INSTITUTE news','test_institute update','Asha-Kulkarni spoke','Notes from the Test   Institute'])
  assert.notEqual(detectPresenceLabel(text),REVIEW_PRESENCE,text);
 assert.equal(detectPresenceLabel('Asha-Kulkarni spoke'),'Director / Asha Kulkarni mention');
});
test('the same hyphen rule holds for the regex matcher and the people filter flags',()=>{
 const pattern=termsPattern(ORG_TERMS);
 assert.ok(pattern.test('the test-institute annual meet'));
 assert.ok(pattern.test('the test institute annual meet'));
 assert.equal(entityFlags('Test-Institute / Asha-Kulkarni').organisation,true);
 assert.equal(entityFlags('Test-Institute / Asha-Kulkarni').director,true);
});
test('unrelated text still goes to review, and the regex matcher keeps whole-word boundaries',()=>{
 // detectPresenceLabel is a lenient substring check by design (an editor reviews it); the regex matcher is strict.
 for(const text of ['road repairs in the city','Notes from a different place'])
  assert.equal(detectPresenceLabel(text),REVIEW_PRESENCE,text);
 const pattern=termsPattern(ORG_TERMS);
 for(const text of ['NotTINST item','a pretinst thing','testinstitution news'])assert.equal(pattern.test(text),false,text);
});
