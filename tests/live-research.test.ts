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
