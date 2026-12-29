import test from 'node:test';
import assert from 'node:assert/strict';
import { generateCategory, getBuiltinCategories, getDirectory } from '../lib/baseball.ts';
import type { Category } from '../lib/types.ts';

function checkCompetitionRanks(category: Category, expectedCount = 500) {
  assert.equal(category.entries.length, expectedCount);
  const identities = new Set(category.entries.map(entry => entry.playerId + ':' + (entry.season ?? '')));
  assert.equal(identities.size, expectedCount);
  const directory = new Set(getDirectory().map(player => player.id));
  for (const [index, entry] of category.entries.entries()) {
    const previous = category.entries[index - 1];
    assert(directory.has(entry.playerId));
    assert(Number.isFinite(entry.value));
    assert(!previous || previous.value >= entry.value);
    assert.equal(entry.rank, previous?.value === entry.value ? previous.rank : index + 1);
  }
}

test('ready categories use the approved source pair and include verifiable rankings', () => {
  const lists = getBuiltinCategories();
  assert.equal(lists.length, 17);
  assert.equal(new Set(lists.map(list => list.id)).size, lists.length);
  assert.equal(lists.filter(c => c.source.label === 'Retrosheet').length, 13);
  for (const list of lists) {
    assert(!list.source.urls.some(url => /statsapi\.mlb\.com|fangraphs\.com/.test(url)));
    checkCompetitionRanks(list, list.id === 'playoff-bwar-2026' ? 100 : 500);
  }
});

test('the bWAR player-season answers use published values and distinct player and season pairs', () => {
  const category = getBuiltinCategories().find(list => list.id === 'top-500-total-bwar-seasons-1871-2026');
  assert(category);
  assert.equal(category.guessFormat, 'player-season');
  assert.match(category.source.label, /Baseball-Reference/);
  assert(category.entries.every(e => Number.isInteger(e.season) && e.season! >= 1871 && e.season! <= 2026));
  checkCompetitionRanks(category);
});

test('the computed Free 90 formula agrees with the ready category', () => {
  const ready = getBuiltinCategories().find(list => list.id === 'free-90-club-2017-2026');
  assert(ready);
  const fresh = generateCategory('Most walks plus hit-by-pitches plus stolen bases from 2017 to 2026');
  assert.equal(fresh.source.label, 'Retrosheet');
  assert.equal(fresh.entries.length, 500);
  assert.equal(fresh.entries.at(-1)?.value, 127);
  assert(fresh.entries.every((entry, index) => {
    const stored = ready.entries[index];
    return entry.playerId === stored.playerId && entry.value === stored.value && entry.rank === stored.rank;
  }));
});
