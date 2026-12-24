import test from 'node:test';
import assert from 'node:assert/strict';
import { parseQuery, QueryError, queryExamples } from '../lib/query.ts';

test('parses inclusive batting intervals and defaults to 2000', () => {
  const p = parseQuery('top 500 MLB home run hitters since 2000', 2026);
  assert.equal(p.metric, 'homeRuns'); assert.equal(p.group, 'hitting');
  assert.equal(p.startYear, 2000); assert.equal(p.endYear, 2026);
  assert.equal(parseQuery('most doubles', 2026).startYear, 2000);
  const q = parseQuery('pitcher strikeouts from 2010 to 2020', 2026);
  assert.equal(q.group, 'pitching'); assert.equal(q.metric, 'strikeOuts');
  assert.equal(q.startYear, 2010); assert.equal(q.endYear, 2020);
});
test('parses team-earned stats and explicit rate minimums', () => {
  const q = parseQuery('lowest ERA since 2000 with at least 1000 innings', 2026);
  assert.equal(q.metric, 'era'); assert.equal(q.direction, 'asc'); assert.equal(q.minInningsPitched, 1000);
  const a = parseQuery('highest batting average from 2010 through 2020 with a minimum of 500 plate appearances', 2026);
  assert.equal(a.minPlateAppearances, 500); assert.equal(a.group, 'hitting');
  assert.equal(parseQuery('Yankees hits since 2000', 2026).teamId, 147);
  assert.equal(parseQuery('Cleveland Guardians home runs since 2000', 2026).teamId, 114);
});
test('rejects unsupported conditions instead of silently dropping them', () => {
  for (const prompt of ['WAR since 2000', 'home runs after leaving the Angels', 'home runs against the Yankees', 'home runs by left handed batters', 'postseason home runs since 2000', 'best players since 2000', 'all time home runs', 'home runs before 1890', 'home runs in 2030', 'lowest ERA since 2000', 'highest average since 2000', 'Yankees and Mets hits', 'hits since 2000 born in Canada', 'home runs since July 2000', 'home runs in 2020 and 2022']) {
    assert.throws(() => parseQuery(prompt, 2026), QueryError, prompt);
  }
});
test('each advertised example is supported', () => {
  assert(queryExamples.length >= 5);
  for (const prompt of queryExamples) assert(parseQuery(prompt, 2026).title.length > 5, prompt);
});
test('does not drop a numeric home-run threshold as the top-500 list size',()=>{
  assert.throws(()=>parseQuery('Top 500 MLB players with 500 home runs since 2000',2026),QueryError);
  assert.throws(()=>parseQuery('players with 500 hits since 2000',2026),QueryError);
  assert.equal(parseQuery('Top 500 MLB home run hitters since 2000',2026).metric,'homeRuns');
});
