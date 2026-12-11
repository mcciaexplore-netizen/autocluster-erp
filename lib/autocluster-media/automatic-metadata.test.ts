/* eslint-disable @typescript-eslint/ban-ts-comment */
// @ts-nocheck
/** The original app's tests/automatic-metadata.test.mjs, run here with the same assertions (node:test became vitest). */
import {vi} from 'vitest';
// The original runs these against a neutral fixture organisation ("Test Institute"), never the real configuration.
vi.mock('@/components/autocluster-media/organisation.json', async()=>({default:(await import('./fixtures/organisation.json')).default}));
import {test} from 'vitest';
import assert from 'node:assert/strict';
import {detectMediaMetadata} from '@/components/autocluster-media/automatic-metadata';
import {normalizeRecordMetadata} from '@/components/autocluster-media/media-metadata';
const examples=[
 ['Test Institute said the exports programme will help manufacturers with training.', 'English','Exports & trade',null],
 ['आशा कुलकर्णी म्हणाले उद्योगांसाठी निर्यात महत्त्वाची आहे आणि त्यांनी प्रशिक्षण केले', 'Marathi','Exports & trade','Quote given by Director'],
 ['टेस्ट संस्था ने कहा कि उद्योग में प्रशिक्षण है और यह विकास के लिए होगा', 'Hindi','Skills & education',null],
 ['Test Institute event with Asha Kulkarni and the team', 'English','Topic not assigned',null],
 ['Article by Asha Kulkarni on the manufacturing sector and its future', 'English','Manufacturing','Post/article written by Director'],
 ['Conversation with Asha Kulkarni on the skills needed for manufacturing', 'English','Skills & education','Conversation with Director'],
 ['SRA 123 @ _', 'Language not recorded','Topic not assigned',null]
];
test('automatic metadata distinguishes languages, topics and attributed classified-person participation',()=>{
 for(const [text,language,topic,classification] of examples){const actual=detectMediaMetadata(text);assert.equal(actual.language,language,text);assert.equal(actual.topic,topic,text);assert.equal(actual.dgEngagementType,classification,text)}
 assert.equal(detectMediaMetadata('The police director general said the investigation will continue').presence,'Person not recorded');
 assert.match(detectMediaMetadata('Asha Kulkarni at Test Institute').presence,/Asha Kulkarni/);
 assert.match(detectMediaMetadata('Asha Kulkarni at Test Institute').presence,/Test Institute/);
});
test('only the configured classified person receives a content classification; other people are still detected',()=>{
 const chair=detectMediaMetadata('Ravi Deshmukh said the exports programme will help manufacturers with training.');
 assert.equal(chair.dgEngagementType,null);assert.match(chair.presence,/Test Institute Chair/);assert.doesNotMatch(chair.presence,/Asha Kulkarni/);
 assert.equal(detectMediaMetadata('Article by Ravi Deshmukh on the manufacturing sector and its future').dgEngagementType,null);
});
test('website preserves supplied metadata and uses OCR language rather than an English description',()=>{
 const actual=normalizeRecordMetadata({language:'PDF',ocrText:examples[1][0],description:'The newspaper clipping is in the archive',presence:'Person not recorded',topic:'Topic not assigned'});
 assert.equal(actual.language,'Marathi');assert.equal(actual.topic,'Exports & trade');
 const manual=normalizeRecordMetadata({language:'Hindi',presence:'Named guest',topic:'Custom topic',title:examples[0][0]});
 assert.equal(manual.language,'Hindi');assert.equal(manual.presence,'Named guest');assert.equal(manual.topic,'Custom topic');
});
