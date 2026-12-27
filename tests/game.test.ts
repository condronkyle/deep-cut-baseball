import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyAction, createGame, GameError, joinGame, projectGame } from '../lib/game.ts';
import type { Category, GameAction, PrivateGame } from '../lib/types.ts';

const category: Category = {
  id: 'category',
  title: 'Fixture leaderboard',
  description: 'Competition ranking with a tie at rank 10.',
  entries: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 10, 12].map((rank, index) => ({
    playerId: `entry-${index + 1}`,
    name: `Entry ${index + 1}`,
    rank,
    value: 100 - rank,
  })),
  source: { label: 'Test source', urls: [], asOf: '2026-12-24' },
  validation: { status: 'verified', checkedPlayers: 12, notes: [] },
};

const hostToken = 'secret-host-token';
const visitorToken = 'secret-visitor-token';

function lobby(capacity = 2) {
  return createGame({ id: 'room', category, name: '  Alice  ', capacity, token: hostToken });
}

function join(state: PrivateGame) {
  return joinGame(state, { name: 'Bob', token: visitorToken, requestId: 'visitor-join' });
}

function act(
  state: PrivateGame, token: string, input: Omit<GameAction, 'expectedRevision' | 'requestId'>, requestId = `request-${state.revision}`,
) {
  return applyAction(state, token, { ...input, requestId, expectedRevision: state.revision });
}

function playing() {
  const { state, playerId } = join(lobby());
  return { state: act(state, hostToken, { type: 'start' }).state, visitorId: playerId };
}

function selected(state: PrivateGame, token: string, index: number, playerId?: string) {
  const entry = category.entries[index - 1];
  return applyAction(state, token, {
    type: 'guess',
    requestId: `request-${state.revision}`,
    expectedRevision: state.revision,
    guess: entry.name,
    playerId,
  }, { id: entry.playerId, name: entry.name });
}

function isError(status: number, code?: string) {
  return (error: unknown) => error instanceof GameError && error.status === status && (!code || error.code === code);
}

test('creation trims the host name, defaults to an available scoring limit, and checks game settings', () => {
  const state = lobby();
  assert.equal(state.players[0].name, 'Alice');
  assert.equal(state.scoringLimit, 10);
  assert.equal(state.strikeLimit, 3);
  for (const patch of [{ capacity: 1 }, { capacity: 2.5 }, { scoringLimit: 12 }, { scoringLimit: 25 }, { name: ' '.repeat(25) }, { name: 'A'.repeat(25) }]) {
    assert.throws(() => createGame({
      id: 'room', category, name: 'Alice', capacity: 2, token: hostToken, ...patch,
    }), isError(400));
  }
});

test('duplicate seat names ignore case, diacritics and surrounding whitespace', () => {
  const state = lobby();
  assert.throws(() => joinGame(state, { name: ' áLICE ', token: visitorToken, requestId: 'join' }), isError(409));
  assert.throws(() => act(state, hostToken, { type: 'add-local', name: ' ALÏCE ' }), isError(409));
});

test('a repeated join returns the original seat even after the game starts', () => {
  const { state, visitorId } = playing();
  const retry = joinGame(state, { name: ' Bob ', token: 'different-generated-token', requestId: 'visitor-join' });
  assert.equal(retry.playerId, visitorId);
  assert.strictEqual(retry.state, state);
  assert.throws(() => joinGame(state, { name: 'New name', token: visitorToken, requestId: 'visitor-join' }), isError(409));
});

test('only the host can start or manage seats and all seats must be occupied to start', () => {
  const { state } = join(lobby(3));
  assert.throws(() => act(state, hostToken, { type: 'start' }), isError(409));
  for (const input of [{ type: 'start' }, { type: 'add-local' }, { type: 'forfeit-turn' }, { type: 'end' }] as const) {
    assert.throws(() => act(state, visitorToken, input), isError(403, 'forbidden'));
  }
  assert.throws(() => act(state, 'unknown-token', { type: 'start' }), isError(401, 'unauthorized'));
  const full = act(state, hostToken, { type: 'add-local', name: 'Cara' }).state;
  assert.throws(() => act(full, hostToken, { type: 'add-local', name: 'Dave' }), isError(409, 'game_full'));
  const started = act(full, hostToken, { type: 'start' }).state;
  assert.equal(started.status, 'playing');
  assert.equal(started.currentPlayerId, started.hostPlayerId);
});

test('a remote seat cannot use a host-controlled seat and the host cannot use a remote seat', () => {
  const { state: withVisitor, playerId: visitorId } = join(lobby(3));
  const withLocal = act(withVisitor, hostToken, { type: 'add-local', name: 'Cara' }).state;
  const local = withLocal.players[2];
  let state = act(withLocal, hostToken, { type: 'start' }).state;
  state = selected(state, hostToken, 1).state;
  assert.throws(() => selected(state, hostToken, 2, visitorId), isError(403, 'forbidden'));
  state = selected(state, visitorToken, 2).state;
  assert.throws(() => selected(state, visitorToken, 3, local.id), isError(403, 'forbidden'));
  assert.equal(selected(state, hostToken, 3, local.id).state.players[2].score, 3);
});

test('a guest cannot guess from their own seat during the host turn', () => {
  const { state } = playing();
  assert.throws(() => selected(state, visitorToken, 1), isError(409, 'wrong_turn'));
  assert.equal(selected(state, hostToken, 1).state.players[0].score, 1);
});

test('replayed action IDs are scoped to the seat and stale competing updates conflict', () => {
  const { state } = playing();
  const snapshot = structuredClone(state);
  const request: GameAction = { type: 'guess', guess: 'Entry 1', expectedRevision: state.revision, requestId: 'same-id' };
  const { state: updated } = applyAction(state, hostToken, request, { id: 'entry-1', name: 'Entry 1' });
  assert.equal(updated.revision, state.revision + 1);
  assert.deepEqual(state, snapshot);
  assert.strictEqual(applyAction(updated, hostToken, request).state, updated);
  assert.throws(() => applyAction(updated, visitorToken, request), isError(409, 'revision_conflict'));
  const visitor = applyAction(updated, visitorToken, { ...request, guess: 'Miss', expectedRevision: updated.revision });
  assert.equal(visitor.state.revision, updated.revision + 1);
  for (const requestId of ['', 'A'.repeat(129)]) {
    assert.throws(() => applyAction(updated, visitorToken, { ...request, requestId }), isError(400));
  }
});

test('duplicates of scoring, listed strike and unlisted strike events preserve the turn', () => {
  for (const entry of [category.entries[0], category.entries[11], null]) {
    const { state } = playing();
    const guess = entry?.name ?? 'Álvaro Unknown';
    const resolved = entry ? { id: entry.playerId, name: entry.name } : undefined;
    const { state: updated } = applyAction(state, hostToken, {
      type: 'guess', guess, expectedRevision: state.revision, requestId: 'first',
    }, resolved);
    const snapshot = structuredClone(updated);
    assert.throws(() => applyAction(updated, visitorToken, {
      type: 'guess', guess: entry?.name ?? ' alvaro   unknown ', expectedRevision: updated.revision, requestId: 'duplicate',
    }, resolved), isError(409, 'duplicate_guess'));
    assert.deepEqual(updated, snapshot);
  }
});

test('off-scoring listed guesses reveal their rank and value and give a strike', () => {
  const { state, visitorId } = playing();
  const update = selected(state, hostToken, 12);
  assert.deepEqual(
    [update.result?.rank, update.result?.value, update.result?.points, update.result?.strike],
    [12, 88, 0, true],
  );
  assert.equal(update.state.players[0].strikes, 1);
  assert.equal(update.state.currentPlayerId, visitorId);
});

test('all players tied at the cutoff score their rank and all must be guessed to finish', () => {
  let { state } = playing();
  for (let index = 1; index <= 11; index++) {
    const update = selected(state, index % 2 ? hostToken : visitorToken, index);
    assert.equal(update.result?.points, index === 11 ? 10 : index);
    state = update.state;
    assert.equal(state.status, index === 11 ? 'finished' : 'playing');
  }
  assert.equal(state.currentPlayerId, null);
  assert.deepEqual(state.winnerIds, [state.hostPlayerId]);
});

test('forfeits strike the current seat, skip eliminated players, and allow the last survivor to play', () => {
  let { state, visitorId } = playing();
  for (let turn = 0; turn < 6; turn++) {
    const currentPlayerId = state.currentPlayerId;
    const update = act(state, hostToken, { type: 'forfeit-turn' });
    assert.equal(update.result?.kind, 'forfeit');
    assert.equal(update.result?.playerId, currentPlayerId);
    state = update.state;
    if (turn === 4) {
      assert.equal(state.currentPlayerId, visitorId);
      assert.equal(state.players[0].eliminated, true);
      state = selected(state, visitorToken, 1).state;
      assert.equal(state.currentPlayerId, visitorId);
      assert.equal(state.status, 'playing');
    }
  }
  assert.equal(state.status, 'finished');
  assert.equal(state.players.every((player) => player.eliminated), true);
  assert.deepEqual(state.winnerIds, [visitorId]);
});

test('host can end a game and players with the highest tied score share the win', () => {
  const { state, visitorId } = playing();
  const ended = act(state, hostToken, { type: 'end' }).state;
  assert.deepEqual(ended.winnerIds, [state.hostPlayerId, visitorId]);
  assert.equal(ended.status, 'finished');
  assert.throws(() => act(ended, hostToken, { type: 'end' }), isError(409));
});

test('projections hide the unrevealed list and credentials and reveal full answers after the game', () => {
  const { state: withVisitor, playerId: visitorId } = join(lobby(3));
  const full = act(withVisitor, hostToken, { type: 'add-local', name: 'Cara' }).state;
  const publicState = projectGame(full);
  assert.equal(publicState.you, null);
  const serialized = JSON.stringify(publicState);
  for (const privateText of ['seats', 'requests', 'entries', 'answers', 'Entry 12', visitorToken, hostToken]) {
    assert.equal(serialized.includes(privateText), false);
  }
  assert.deepEqual(projectGame(full, visitorToken).you, {
    playerId: visitorId, isHost: false, controlledPlayerIds: [visitorId],
  });
  assert.deepEqual(projectGame(full, hostToken).you, {
    playerId: full.hostPlayerId, isHost: true, controlledPlayerIds: [full.hostPlayerId, full.players[2].id],
  });
  assert.equal(projectGame(full, 'bad-token').you, null);
  const started = act(full, hostToken, { type: 'start' }).state;
  const ended = act(started, hostToken, { type: 'end' }).state;
  assert.deepEqual(projectGame(ended).game.answers, category.entries);
});

test('two-strike ranks 101 through 110 are foul tips and consume the guess', () => {
  for (const rank of [100, 101, 110, 111]) {
    const entries = Array.from({ length: 111 }, (_, i) => ({ playerId: String(i + 1), name: 'Player ' + (i + 1), value: 112 - i, rank: i + 1 }));
    let { state, visitorId } = playing();
    state = { ...state, scoringLimit: 100, category: { ...category, entries }, players: state.players.map((player, i) => ({ ...player, strikes: i === 0 ? 2 : 0 })) };
    const entry = entries[rank - 1];
    const result = applyAction(state, hostToken, { type: 'guess', guess: entry.name, expectedRevision: state.revision, requestId: 'new' }, { id: entry.playerId, name: entry.name });
    const isFoul = rank >= 101 && rank <= 110;
    assert.equal(result.result?.kind, isFoul ? 'foul-tip' : 'guess');
    assert.equal(result.state.players[0].score, rank === 100 ? 100 : 0);
    assert.equal(result.state.players[0].strikes, rank === 111 ? 3 : 2);
    assert.equal(result.state.currentPlayerId, visitorId);
    assert.throws(() => applyAction(result.state, visitorToken, { type: 'guess', guess: entry.name, expectedRevision: result.state.revision, requestId: 'already-used' }, { id: entry.playerId, name: entry.name }), isError(409, 'duplicate_guess'));
  }
});

test('a foul tip inside a higher scoring cutoff completes the list without scoring that guess', () => {
  let { state } = playing();
  const entry = { playerId: 'last', name: 'Last player', rank: 101, value: 30 };
  state = { ...state, scoringLimit: 250, category: { ...category, entries: [entry] }, players: state.players.map((player, i) => ({ ...player, strikes: i === 0 ? 2 : 0 })) };
  const result = applyAction(state, hostToken, { type: 'guess', guess: entry.name, expectedRevision: state.revision, requestId: 'foul-last' }, { id: entry.playerId, name: entry.name });
  assert.equal(result.result?.kind, 'foul-tip');
  assert.equal(result.result?.points, 0);
  assert.equal(result.state.status, 'finished');
});

test('rank 101 follows the room cutoff when the guesser has fewer than two strikes', () => {
  const entry = { playerId: 'deep', name: 'Deep rank', rank: 101, value: 1 };
  for (const scoringLimit of [100, 250]) {
    let { state } = playing();
    state = { ...state, scoringLimit, category: { ...category, entries: [entry] }, players: state.players.map((player, i) => ({ ...player, strikes: i === 0 ? 1 : 0 })) };
    const update = applyAction(state, hostToken, { type: 'guess', guess: entry.name, expectedRevision: state.revision, requestId: 'regular' }, { id: entry.playerId, name: entry.name });
    assert.equal(update.result?.kind, 'guess');
    assert.equal(update.result?.points, scoringLimit === 100 ? 0 : 101);
    assert.equal(update.state.players[0].strikes, scoringLimit === 100 ? 2 : 1);
  }
});
