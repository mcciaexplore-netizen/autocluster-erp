/* eslint-disable @typescript-eslint/ban-ts-comment */
// @ts-nocheck
/** The original app's tests/auto-cluster-config.test.mjs, run here with the same assertions (node:test became vitest). */
import {test} from 'vitest';
import assert from 'node:assert/strict';
import fs from 'node:fs';
// Reads the REAL config/organisation.json straight from disk. The other tests are redirected to a neutral fixture by
// tests/runtime-loader.mjs, so this file is the one place that guards the shipped Auto Cluster configuration itself.
const file=new URL('../../components/autocluster-media/organisation.json',import.meta.url);
const text=value=>typeof value==='string'&&value.trim().length>0;
const config=JSON.parse(fs.readFileSync(file,'utf8'));
test('config/organisation.json parses and names the app',()=>{
 assert.equal(typeof config,'object');assert.ok(config&&!Array.isArray(config));
 assert.ok(text(config.branding?.appName),'branding.appName must be a non-empty string');
});
test('the organisation is identified by its ACDRI terms',()=>{
 const terms=config.organisation?.terms;
 assert.ok(Array.isArray(terms)&&terms.length>0);assert.ok(terms.every(text));
 assert.ok(terms.map(term=>term.toLowerCase()).includes('acdri'),'organisation.terms must contain "acdri"');
});
test('every Autocluster phrase is tied to this institute (Chinchwad / Pimpri Chinchwad / PCMC / Pune / ACDRI), never the bare name',()=>{
 const terms=config.organisation.terms.map(term=>term.toLowerCase());
 for(const bare of ['autocluster','autoclusters','auto cluster','auto clusters','ऑटो क्लस्टर','ऑटोक्लस्टर'])assert.ok(!terms.includes(bare),`"${bare}" alone would match other places' auto clusters`);
 const named=terms.filter(term=>/auto ?cluster|ऑटो ?क्लस्टर/.test(term));
 assert.ok(named.length>0);
 const place=/chinchwad|pimpri|pcmc|pune|development|exhibition|चिंचवड|पुणे|एक्झिबिशन/;
 for(const term of named)assert.ok(place.test(term),`"${term}" must name the institute or its place`);
 for(const required of ['acdri','auto cluster chinchwad','autocluster pcmc','pimpri chinchwad auto cluster','ऑटो क्लस्टर चिंचवड'])assert.ok(terms.includes(required),`organisation.terms must contain "${required}"`);
});
test('Shrikrishna Gadgil (Managing Director) is tracked by full name, English and Marathi; the bare surname is not a term',()=>{
 const gadgil=config.leaders.find(leader=>leader.id==='gadgil');
 assert.ok(gadgil,'leaders must include gadgil');
 const terms=gadgil.terms.map(term=>term.toLowerCase());
 for(const required of ['shrikrishna gadgil','श्रीकृष्ण गाडगीळ'])assert.ok(terms.includes(required),`gadgil.terms must contain "${required}"`);
 for(const bare of ['gadgil','गाडगीळ'])assert.ok(!terms.includes(bare),`"${bare}" alone matches unrelated people`);
 const pcmc=config.watches.find(watch=>watch.id==='pcmc');
 assert.ok(pcmc&&/pcmc/i.test(pcmc.query)&&/pimpri/i.test(pcmc.query),'a watch must search Autocluster with PCMC / Pimpri Chinchwad');
});
test('exact-phrase watches contain only names that belong to this institute alone',()=>{
 const exact=config.watches.filter(watch=>watch.exactPhrase===true);
 assert.ok(exact.length>=2,'expected watches for the Exhibition Centre and the institute name');
 const anchor=/acdri|development (and|&) research|exhibition cent|chinchwad|एक्झिबिशन/i;
 for(const watch of exact){
  assert.ok(!/[()]/.test(watch.query),`watch ${watch.id}: no grouped AND/OR combinations in an exact-phrase watch`);
  for(const alternative of watch.query.split(' OR ').map(part=>part.trim()))assert.ok(anchor.test(alternative),`watch ${watch.id}: "${alternative}" is not specific to this institute`);
 }
 for(const loose of ['pcmc','gadgil','leadership','auto-cluster','marathi'])assert.ok(config.watches.find(watch=>watch.id===loose)?.exactPhrase!==true,`watch ${loose} is a loose search and must keep the headline rule`);
});
test('every news watch has an id, a label and a query',()=>{
 assert.ok(Array.isArray(config.watches));
 for(const watch of config.watches){for(const key of ['id','label','query'])assert.ok(text(watch[key]),`watch ${JSON.stringify(watch.id)} needs a non-empty ${key}`)}
 assert.equal(new Set(config.watches.map(watch=>watch.id)).size,config.watches.length,'watch ids must be unique');
});
test('leaders are well formed and at most one carries the content classification',()=>{
 assert.ok(Array.isArray(config.leaders));
 for(const leader of config.leaders){
  for(const key of ['id','shortLabel','filterLabel','presenceLabel'])assert.ok(text(leader[key]),`leader ${JSON.stringify(leader.id)} needs a non-empty ${key}`);
  assert.ok(Array.isArray(leader.terms)&&leader.terms.length>0,`leader ${JSON.stringify(leader.id)} needs a non-empty terms array`);
  assert.ok(leader.terms.every(text),`leader ${JSON.stringify(leader.id)} terms must be non-empty strings`);
  if(leader.classification)assert.ok(text(leader.classification.shortName),`leader ${JSON.stringify(leader.id)} classification needs a shortName`);
 }
 assert.equal(new Set(config.leaders.map(leader=>leader.id)).size,config.leaders.length,'leader ids must be unique');
 assert.ok(config.leaders.filter(leader=>leader.classification).length<=1,'at most one leader may have a classification');
});
