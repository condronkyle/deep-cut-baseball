import test from 'node:test';
import assert from 'node:assert/strict';
import { generateCategory } from '../lib/baseball.ts';

test('the shipped Retrosheet snapshot builds an uncached team and plate-appearance formula', () => {
  const category = generateCategory('Yankees most walks plus hit-by-pitches from 2019 to 2024 with at least 100 PA');
  assert.equal(category.source.label, 'Retrosheet');
  assert.equal(category.query?.teamId, 147);
  assert.equal(category.query?.minPlateAppearances, 100);
  assert(category.entries.length >= 10 && category.entries.length < 500);
  assert(category.entries.every(e => Number.isSafeInteger(e.value)));
});

test('the shipped Retrosheet snapshot computes a 500-entry OPS ranking over an explicit interval', () => {
  const category = generateCategory('Highest OPS from 2000 to 2026, minimum 1000 PA');
  assert.equal(category.source.label, 'Retrosheet');
  assert.equal(category.entries.length, 500);
  assert.equal(category.query?.metric, 'ops');
  assert.equal(category.query?.minPlateAppearances, 1000);
  assert(category.entries[0].value > 0.9);
});
