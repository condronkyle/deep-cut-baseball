import test from 'node:test';
import assert from 'node:assert/strict';
import { generateCategory, getBuiltinCategories } from '../lib/baseball.ts';
import { QueryError } from '../lib/query.ts';

test('the published MLB all-time OPS request gives an explicit supported range', () => {
  assert.throws(() => generateCategory('Highest OPS, minimum 1000 PAs, of all time'),
    (error: unknown) => error instanceof QueryError && error.status === 422 && error.code === 'RETROSHEET_SCOPE_UNAVAILABLE');
});

test('both ready bWAR lists retain verified historical and playoff scope', () => {
  const lists = getBuiltinCategories();
  const career = lists.find(list => list.id === 'career-position-player-war-minus-tenth-hr-1871-2026');
  const nonPlayoff = lists.find(list => list.id === 'non-playoff-bwar-2026');
  assert(career && nonPlayoff);
  assert.equal(career.entries.length, 500);
  assert.equal(nonPlayoff.entries.length, 500);
  assert(career.source.urls.some(url => url.includes('war_daily_bat')));
  assert(career.source.urls.some(url => url.includes('retrosheet.org')));
  assert(nonPlayoff.source.urls.some(url => url.includes('war_daily_pitch')));
  assert(nonPlayoff.source.urls.some(url => url.includes('retrosheet.org')));
  assert.equal(nonPlayoff.entries.at(-1)?.value, 0.08);
  assert.equal(nonPlayoff.entries.at(-1)?.rank, 498);
});
