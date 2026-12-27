import test from 'node:test';
import assert from 'node:assert/strict';
import {generateCategory,getBuiltinCategories} from '../lib/baseball.ts';

test('live MLB research creates and validates a category outside the ready catalog',{
  skip:process.env.LIVE_MLB==='1'?false:'Set LIVE_MLB=1 to contact MLB; normal tests run without external network access.',
  timeout:65000,
},async t=>{
  const started=Date.now();
  const category=await generateCategory('Most home runs from 2000 to 2025');
  assert.equal(category.query?.startYear,2000);
  assert.equal(category.query?.endYear,2025);
  assert.equal(category.entries.length,500);
  assert.equal(category.validation.status,'verified');
  assert.equal(category.validation.checkedPlayers,3);
  assert.equal(category.entries[0].name,'Albert Pujols');
  assert.equal(category.entries[0].value,703);
  assert.equal(category.entries.find(entry=>entry.name==='David Ortiz')?.value,531);
  assert(!getBuiltinCategories().some(ready=>ready.id===category.id));
  assert.equal(category.source.urls.filter(url=>url.includes('/people/')).length,3);
  assert(category.source.urls.some(url=>url.includes('endDate=2025-12-31')));
  t.diagnostic(JSON.stringify({elapsedMs:Date.now()-started,categoryId:category.id,rows:category.entries.length,checkedPlayers:category.validation.checkedPlayers,source:category.source.label}));
});

test('live exact all-time OPS request includes verified historical MLB records',{
  skip:process.env.LIVE_MLB==='1'?false:'Set LIVE_MLB=1 to fetch all MLB career pages and historical player checks.',
  timeout:65000,
},async t=>{
  const started=Date.now();
  const category=await generateCategory('Highest OPS, minimum 1000 PAs, of all time');
  assert.equal(category.query?.career,true);assert.equal(category.query?.minPlateAppearances,1000);
  assert.equal(category.entries.length,500);assert.equal(category.validation.checkedPlayers,3);
  assert.deepEqual(category.entries.slice(0,3).map(entry=>[entry.name,entry.value]),[['Josh Gibson',1.175],['Babe Ruth',1.164],['Ted Williams',1.116]]);
  assert.equal(new URL(category.source.urls[0]).searchParams.get('stats'),'career');
  assert.equal(new URL(category.source.urls[0]).searchParams.get('playerPool'),'ALL');
  assert(category.validation.notes.some(note=>/published.*precision|source.precision/i.test(note)));
  t.diagnostic(JSON.stringify({elapsedMs:Date.now()-started,categoryId:category.id,rows:category.entries.length,checkedPlayers:category.validation.checkedPlayers,firstThree:category.entries.slice(0,3),sourcePages:category.source.urls.filter(url=>new URL(url).pathname==='/api/v1/stats').length,notes:category.validation.notes}));
});
