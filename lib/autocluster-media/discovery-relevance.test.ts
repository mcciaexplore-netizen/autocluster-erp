/* eslint-disable @typescript-eslint/ban-ts-comment */
// @ts-nocheck
/** The original app's tests/discovery-relevance.test.mjs, run here with the same assertions (node:test became vitest). */
import {vi} from 'vitest';
// The original runs these against a neutral fixture organisation ("Test Institute"), never the real configuration.
vi.mock('@/components/autocluster-media/organisation.json', async()=>({default:(await import('./fixtures/organisation.json')).default}));
import {test} from 'vitest';
import assert from 'node:assert/strict';
import {relevantHeadline} from '@/components/autocluster-media/discovery-relevance';
import {topicLabel} from '@/components/autocluster-media/topic-labels';
test('only explicit entity mentions qualify an automatic headline',()=>{
 for(const title of ['Test Institute opens helpline','Asha Kulkarni on exports','आशा कुलकर्णी यांचे मार्गदर्शन','Ravi Deshmukh addresses members','TINST annual meet'])assert.equal(relevantHeadline(title),true,title);
 for(const title of ['Homeless man steals seven seized pistols','Pune MSMEs expand','NotTINST item','Asha Kulkarnikar opens a school'])assert.equal(relevantHeadline(title),false,title);
});
test('topics use headline evidence and preserve specific assigned labels',()=>{
 assert.equal(topicLabel('Test Institute coverage','New export opportunities'),'Exports & trade');
 assert.equal(topicLabel('Test Institute coverage','कौशल्य प्रशिक्षण सुरू'),'Skills & education');
 assert.equal(topicLabel('Test Institute coverage','A local meeting'),'Topic not assigned');
 assert.equal(topicLabel('Cybersecurity','Test Institute event'),'Cybersecurity');
});
