import assert from 'node:assert/strict';
import test from 'node:test';
import { getBuiltinCategories } from '../lib/baseball.ts';

test('playoff-team bWAR ranks exactly 100 players at the verified cutoff', () => {
  const category = getBuiltinCategories().find(list => list.id === 'playoff-bwar-2026');
  assert.ok(category, 'The playoff-team bWAR category is available');
  assert.equal(category.entries.length, 100);
  assert.equal(category.validation.checkedPlayers, 626);
  assert.equal(category.entries.at(-1)?.value, 1.94);
  assert.equal(category.entries.at(-1)?.rank, 100);
});
