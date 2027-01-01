import test from 'node:test';
import assert from 'node:assert/strict';
import { generateCategory, getBuiltinCategories, getDirectory } from '../lib/baseball.ts';
import type { Category } from '../lib/types.ts';

function checkCompetitionRanks(category: Category, expectedCount = 500) {
  assert.equal(category.entries.length, expectedCount);
  const identities = new Set(category.entries.map(entry => entry.playerId + ':' + (entry.season ?? '')));
  assert.equal(identities.size, expectedCount);
  const directory = new Set(getDirectory().map(player => player.id));
  const ascending = category.query?.direction === 'asc';
  for (const [index, entry] of category.entries.entries()) {
    const previous = category.entries[index - 1];
    assert(directory.has(entry.playerId));
    assert(Number.isFinite(entry.value));
    if (previous) assert(ascending ? previous.value <= entry.value : previous.value >= entry.value);
    assert.equal(entry.rank, previous?.value === entry.value ? previous.rank : index + 1);
  }
}

test('ready categories credit their sources and include verifiable rankings', () => {
  const lists = getBuiltinCategories();
  assert.equal(lists.length, 21);
  assert.equal(new Set(lists.map(list => list.id)).size, lists.length);
  assert.equal(lists.filter(c => c.source.label === 'Retrosheet').length, 14);
  const listSizes = new Map([
    ['playoff-bwar-2026', 100],
    ['lowest-whip-2020-2026', 250],
    ['top-fwar-2020-2026', 250],
    ['yankees-bwar-1998-2009', 270],
    ['mariners-bwar-2019-2026', 264],
  ]);
  for (const list of lists) {
    assert.equal(list.source.urls.some(url => /statsapi\.mlb\.com|fangraphs\.com/.test(url)), list.id === 'top-fwar-2020-2026');
    checkCompetitionRanks(list, listSizes.get(list.id) ?? 500);
  }
});

test('the Yankees bWAR list includes the complete 1998–2009 player pool', () => {
  const list = getBuiltinCategories().find(category => category.id === 'yankees-bwar-1998-2009');
  assert(list);
  assert.match(list.source.label, /Baseball-Reference/);
  assert.equal(list.guessFormat, undefined);
  assert.equal(list.validation.checkedPlayers, 270);
  assert.deepEqual(list.entries.slice(0, 3).map(entry => entry.value), [59.59, 41.77, 41.44]);
  assert.equal(list.entries.filter(entry => entry.value === 0).length, 2);
  assert.equal(list.entries.filter(entry => entry.value < 0).length, 116);
  assert.equal(list.entries.at(-1)?.value, -3.10);
  assert(list.entries.every(entry => entry.season === undefined && /^\d+$/.test(entry.playerId)));
});

test('the Mariners bWAR list includes the complete 2019–2026 player pool', () => {
  const list = getBuiltinCategories().find(category => category.id === 'mariners-bwar-2019-2026');
  assert(list);
  assert.match(list.source.label, /Baseball-Reference/);
  assert.equal(list.guessFormat, undefined);
  assert.equal(list.validation.checkedPlayers, 264);
  assert.deepEqual(list.entries.slice(0, 3).map(entry => entry.value), [25.38, 21.73, 19.63]);
  assert.equal(list.entries.filter(entry => entry.value === 0).length, 1);
  assert.equal(list.entries.filter(entry => entry.value < 0).length, 123);
  assert.equal(list.entries.at(-1)?.value, -1.79);
  assert(list.entries.every(entry => entry.season === undefined && /^\d+$/.test(entry.playerId)));
});

test('the ready WHIP category matches the exact Retrosheet order through the cutoff', () => {
  const list = getBuiltinCategories().find(category => category.id === 'lowest-whip-2020-2026');
  assert(list);
  assert.equal(list.guessFormat, undefined);
  const fresh = generateCategory('Lowest WHIP from 2020 to 2026, minimum 150 IP');
  assert.equal(list.validation.checkedPlayers, 590);
  assert.equal(list.entries.at(-1)?.value, 633 / 505);
  assert.equal(fresh.entries[250].value, 331 / 264);
  assert.deepEqual(list.entries, fresh.entries.slice(0, 250));
});

test('the ready fWAR category uses one combined regular-season ranking per player', () => {
  const list = getBuiltinCategories().find(category => category.id === 'top-fwar-2020-2026');
  assert(list);
  assert.match(list.source.label, /FanGraphs/);
  assert.equal(list.guessFormat, undefined);
  assert(list.entries.every(entry => entry.season === undefined));
  assert.equal(list.validation.checkedPlayers, 3097);
  assert.equal(list.entries.at(-1)?.value, 8.0830478);
  assert.equal(list.entries.at(-1)?.rank, 250);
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
