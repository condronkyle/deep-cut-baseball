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
  for (const prompt of ['WAR since 2000', 'home runs after leaving the Angels', 'home runs against the Yankees', 'home runs by left handed batters', 'postseason home runs since 2000', 'best players since 2000', 'home runs before 1890', 'home runs in 2030', 'lowest ERA since 2000', 'highest average since 2000', 'Yankees and Mets hits', 'hits since 2000 born in Canada', 'home runs since July 2000', 'home runs in 2020 and 2022']) {
    assert.throws(() => parseQuery(prompt, 2026), QueryError, prompt);
  }
});
test('parses modern OPS requests and PA aliases',()=>{
  for(const prompt of ['Highest OPS, minimum 1000 PAs, from 2000 to 2026','Highest OPS, minimum 1,000 PAs, since 2000','Highest OPS from 2000 through 2026 with at least 1000 plate appearances','Highest OPS since 2000 with a minimum of 1000 PA']){
    const plan=parseQuery(prompt,2026);
    assert.equal(plan.startYear,2000,prompt);assert.equal(plan.endYear,2026);assert.equal(plan.metric,'ops');assert.equal(plan.minPlateAppearances,1000);assert.equal(plan.direction,'desc');
    assert.match(plan.description,/Retrosheet/);
    assert.match(plan.title,/1,000 PA min/);
  }
});
test('rejects contradictory career scope, unproved historical ranges and unsupported filters',()=>{
  for(const prompt of ['highest OPS all time since 2000 minimum 1000 PA','highest career OPS from 2000 to 2025 minimum 1000 PA','highest OPS+ all time minimum 1000 PA','highest OPS all time against the Yankees minimum 1000 PA','Yankees highest OPS all time minimum 1000 PA','most hits from 1920 to 1948']){
    assert.throws(()=>parseQuery(prompt,2026),QueryError,prompt);
  }
});
test('all-time or unreleased season requests fail with a clear coverage error',()=>{
  for(const prompt of ['Highest OPS, minimum 1000 PAs, of all time','Highest career OBP, minimum 1000 PA','Highest slugging of all time, minimum 1000 PA','Lowest ERA of all time with at least 1000 innings','Most home runs in 2027']){
    assert.throws(()=>parseQuery(prompt,2026),(error:any)=>error instanceof QueryError&&error.status===422&&error.code==='RETROSHEET_SCOPE_UNAVAILABLE',prompt);
  }
});
test('unverified all-time pitching coverage is rejected without narrowing the scope',()=>{
  assert.throws(()=>parseQuery('Most career pitching wins',2026),(error:any)=>error instanceof QueryError&&error.code==='RETROSHEET_SCOPE_UNAVAILABLE');
  assert.equal(parseQuery('Most pitcher wins from 2000 to 2025',2026).group,'pitching');
});
test('each advertised example is supported', () => {
  assert(queryExamples.length >= 5);
  for (const prompt of queryExamples) assert(parseQuery(prompt, 2026).title.length > 5, prompt);
});
test('compiles counting-stat formulas and keeps their scope and qualifiers', () => {
  const q = parseQuery('Yankees most home runs + 0.1 × walks − 0.2 times HBP from 2019 to 2024 with at least 250 PA', 2026);
  assert.deepEqual(q.formula, [
    { metric: 'homeRuns', weightMilli: 1000 },
    { metric: 'baseOnBalls', weightMilli: 100 },
    { metric: 'hitByPitch', weightMilli: -200 },
  ]);
  assert.equal(q.teamId, 147);
  assert.equal(q.startYear, 2019);
  assert.equal(q.endYear, 2024);
  assert.equal(q.minPlateAppearances, 250);
  assert.match(q.title, /home runs \+ 0\.1 × walks − 0\.2 × hit-by-pitches/);
  const p = parseQuery('Fewest pitcher strikeouts minus walks between 2017 and 2023', 2026);
  assert.equal(p.group, 'pitching');
  assert.equal(p.direction, 'asc');
  assert.deepEqual(p.formula?.map(term => term.weightMilli), [1000, -1000]);
  assert.equal(parseQuery('Most strikeouts plus saves in 2024', 2026).group, 'pitching');
  assert.equal(parseQuery('Most saves plus strikeouts in 2024', 2026).group, 'pitching');
});
test('rejects ambiguous, unverified or mixed-stat formulas', () => {
  for (const prompt of [
    'most home runs and walks since 2017', 'most home runs plus saves since 2017',
    'most hits plus OPS since 2017 minimum 200 PA', 'most walks plus stolen bases all time',
    'most walks plus stolen bases from 1980 to 1999', 'most walks plus 0 times steals since 2017',
    'most walks plus .1257 times steals since 2017', 'most walks plus walks since 2017',
    'most home runs minus (walks plus strikeouts) from 2023 to 2024', 'most 2 × (walks plus steals) in 2024',
    'most walks divided by steals since 2017', 'most walks + steals since 2017 before leaving the Cubs',
  ]) assert.throws(() => parseQuery(prompt, 2026), QueryError, prompt);
});
test('does not drop a numeric home-run threshold as the top-500 list size',()=>{
  assert.throws(()=>parseQuery('Top 500 MLB players with 500 home runs since 2000',2026),QueryError);
  assert.throws(()=>parseQuery('players with 500 hits since 2000',2026),QueryError);
  assert.equal(parseQuery('Top 500 MLB home run hitters since 2000',2026).metric,'homeRuns');
});
