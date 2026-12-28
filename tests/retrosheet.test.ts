import test from 'node:test';
import assert from 'node:assert/strict';
import { parseQuery } from '../lib/query.ts';
import { rankRetrosheetCategory, type RetrosheetSnapshot } from '../lib/retrosheet.ts';

const players = Array.from({ length: 12 }, (_, index) => ({ id: String(index + 100), name: `Player ${String(index).padStart(2, '0')}` }));
const snapshot: RetrosheetSnapshot = {
  startYear: 2024, endYear: 2026, asOf: '2026-12-11', sourceUrls: ['https://www.retrosheet.org/downloads/csvdownloads.html'],
  hitting: players.flatMap(({ id }, index) => [
    [2025, 147, id, 200, 180, 60 - index, 10, 0, index < 2 ? 10 : 7, 40, 30, index === 1 ? 3 : 1, index === 1 ? 1 : 0, 2, 12, 4, 0],
    [2026, 147, id, 100, 90, 25, 4, 0, 3, 20, 10, 8, 0, 1, 5, 3, 1],
    [2026, 121, id, 200, 180, 100, 20, 2, 40, 60, 75, 15, 1, 3, 12, 5, 1],
  ]),
  pitching: players.map(({ id }, index) => [2026, 147, id, 600, 118, 3, 42 + index, 20, 205 - index, 30, 10, 0]),
};

test('sums the eligible team stints and preserves exact weighted ties', () => {
  const plan = parseQuery('Yankees most home runs plus 0.1 times walks minus 0.2 times HBP from 2025 to 2026 minimum 300 PA', 2026);
  const category = rankRetrosheetCategory(plan, snapshot, players);
  assert.deepEqual(category.entries.slice(0, 3).map(e => [e.value, e.rank]), [[13.9, 1], [13.9, 1], [10.9, 3]]);
  assert.equal(category.entries.length, 12);
  assert.equal(category.source.asOf, '2026-12-11');
  assert.equal(category.source.label, 'Retrosheet');
  assert(!category.validation.notes.some(note => note.includes(players[0].name)));
});

test('computes OPS and ERA from Retrosheet component totals', () => {
  const ops = rankRetrosheetCategory(parseQuery('Highest Yankees OPS in 2025 minimum 100 PA', 2026), snapshot, players);
  const era = rankRetrosheetCategory(parseQuery('Lowest ERA in 2026 with at least 200 innings', 2026), snapshot, players);
  assert.equal(ops.entries[0].value, 8 / 9);
  assert.equal(era.entries[0].value, 1.89);
  assert.equal(era.entries.at(-1)?.rank, 12);
});

test('rejects truncated snapshots, duplicate stints and missing player IDs', () => {
  const plan = parseQuery('Most home runs from 2025 to 2026', 2026);
  assert.throws(() => rankRetrosheetCategory(plan, { ...snapshot, endYear: 2025 }, players), /coverage/i);
  assert.throws(() => rankRetrosheetCategory(plan, { ...snapshot, hitting: [...snapshot.hitting, snapshot.hitting[0]] }, players), /duplicate/i);
  assert.throws(() => rankRetrosheetCategory(plan, snapshot, players.slice(1)), /identity/i);
});
