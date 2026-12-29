import type { Category, GameAction, GameResponse, Guess, Player, PrivateGame, PublicGame } from './types.ts';

const scoringLimits = [10, 25, 50, 100, 250, 500];
const strikeLimit = 3;

type CreateInput = {
  id: string;
  category: Category;
  name: string;
  capacity: number;
  scoringLimit?: number;
  token: string;
  accountId?: string;
  now?: Date | string;
};

type JoinInput = { name: string; token: string; requestId: string; accountId?: string };
type ResolvedGuess = { id: string; name: string; season?: number };
type Transition = { state: PrivateGame; result?: Guess };

export class GameError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'GameError';
    this.status = status;
    this.code = code;
  }
}

function cleanText(value: string): string {
  return value.normalize('NFKC').trim().replace(/\s+/gu, ' ');
}

function comparisonKey(value: string): string {
  return cleanText(value).normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
}

function playerName(value: unknown): string {
  const name = typeof value === 'string' ? cleanText(value) : '';
  if (!name || [...name].length > 24 || /[\p{Cc}\p{Cf}]/u.test(name)) {
    throw new GameError(400, 'invalid_name', 'Enter a name between 1 and 24 characters.');
  }
  return name;
}

function requestKey(kind: 'action' | 'join', value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || value.length > 128 || /\p{Cc}/u.test(value)) {
    throw new GameError(400, 'invalid_request_id', 'Provide a request ID between 1 and 128 characters.');
  }
  return `${kind}:${value}`;
}

function playerForSeat(number: number, name: string, local: boolean): Player {
  return { id: `player-${number}`, name, score: 0, strikes: 0, eliminated: false, local };
}

function authenticate(state: PrivateGame, token: string | undefined) {
  if (!token) return undefined;
  return state.seats.find((seat) => seat.token === token && seat.playerId === seat.controlledBy);
}

export function accountSeatToken(state: PrivateGame, accountId: string) {
  return state.seats.find(seat => seat.accountId === accountId && seat.playerId === seat.controlledBy)?.token;
}

export function guestSeatToken(state: PrivateGame, token: string | undefined) {
  const seat = authenticate(state, token);
  return seat && !seat.accountId ? seat.token : undefined;
}

export function linkGuestSeat(state: PrivateGame, token: string, accountId: string): PrivateGame | undefined {
  const seat = authenticate(state, token);
  if (!seat || seat.accountId || accountSeatToken(state, accountId)) return undefined;
  return {
    ...state,
    revision: state.revision + 1,
    seats: state.seats.map(candidate => candidate === seat ? { ...seat, accountId, token: crypto.randomUUID() } : candidate),
  };
}

function addSeat(state: PrivateGame, name: string, token: string, controller?: string, accountId?: string) {
  if (state.status !== 'lobby') {
    throw new GameError(409, 'lobby_closed', 'This game has already left the lobby.');
  }
  if (state.players.some((player) => comparisonKey(player.name) === comparisonKey(name))) {
    throw new GameError(409, 'duplicate_name', 'That name is already in use.');
  }
  if (state.players.length >= state.capacity) {
    throw new GameError(409, 'game_full', 'All seats are occupied.');
  }

  const player = playerForSeat(state.players.length + 1, name, Boolean(controller));
  return {
    player,
    state: {
      ...state,
      players: [...state.players, player],
      seats: [...state.seats, { playerId: player.id, token, controlledBy: controller ?? player.id, ...(accountId ? { accountId } : {}) }],
    },
  };
}

export function createGame({ id, category, name, capacity, scoringLimit, token, accountId, now = new Date() }: CreateInput): PrivateGame {
  if (!Number.isInteger(capacity) || capacity < 2 || capacity > 4) {
    throw new GameError(400, 'invalid_capacity', 'Choose between 2 and 4 seats.');
  }
  const limit = scoringLimit ?? scoringLimits.findLast((value) => value <= 100 && value <= category.entries.length);
  if (limit === undefined || !scoringLimits.includes(limit) || limit > category.entries.length) {
    throw new GameError(400, 'invalid_scoring_limit', 'Choose an available scoring limit for this list.');
  }
  if (!token) throw new GameError(400, 'invalid_token', 'A seat token is required.');

  const host = playerForSeat(1, playerName(name), false);
  return {
    id,
    category,
    revision: 0,
    status: 'lobby',
    capacity,
    strikeLimit,
    scoringLimit: limit,
    hostPlayerId: host.id,
    currentPlayerId: null,
    createdAt: new Date(now).toISOString(),
    players: [host],
    seats: [{ playerId: host.id, token, controlledBy: host.id, ...(accountId ? { accountId } : {}) }],
    guesses: [],
    requests: [],
    winnerIds: [],
  };
}

function recordRequest(state: PrivateGame, id: string, actor: string): PrivateGame {
  return { ...state, revision: state.revision + 1, requests: [...state.requests, { id, actor }] };
}

export function joinGame(state: PrivateGame, input: JoinInput): { state: PrivateGame; playerId: string } {
  const id = requestKey('join', input.requestId);
  const name = playerName(input.name);
  const existing = input.accountId && state.seats.find(seat => seat.accountId === input.accountId);
  if (existing) return { state, playerId: existing.playerId };
  const prior = state.requests.find((request) => request.id === id);
  if (prior) {
    const player = state.players.find((candidate) => candidate.id === prior.actor);
    const seat = state.seats.find(candidate => candidate.playerId === prior.actor);
    if (!player || !seat || seat.accountId !== input.accountId || comparisonKey(player.name) !== comparisonKey(name)) {
      throw new GameError(409, 'request_conflict', 'This join request already belongs to another name.');
    }
    return { state, playerId: player.id };
  }
  if (!input.token || authenticate(state, input.token)) {
    throw new GameError(400, 'invalid_token', 'A new seat token is required.');
  }

  const added = addSeat(state, name, input.token, undefined, input.accountId);
  return { state: recordRequest(added.state, id, added.player.id), playerId: added.player.id };
}

function finish(state: PrivateGame): PrivateGame {
  const highestScore = Math.max(...state.players.map((player) => player.score));
  return {
    ...state,
    status: 'finished',
    currentPlayerId: null,
    winnerIds: state.players.filter((player) => player.score === highestScore).map((player) => player.id),
  };
}

function currentPlayer(state: PrivateGame): Player {
  const player = state.players.find((candidate) => candidate.id === state.currentPlayerId);
  if (state.status !== 'playing' || !player) {
    throw new GameError(409, 'game_not_playing', 'This game is not in progress.');
  }
  return player;
}

function takeTurn(
  state: PrivateGame,
  player: Player,
  event: Pick<Guess, 'guessedId' | 'name' | 'rank' | 'value' | 'kind' | 'points' | 'strike'>,
  now: Date | string,
): Transition {
  const result: Guess = {
    ...event,
    id: `turn-${state.revision + 1}`,
    playerId: player.id,
    playerName: player.name,
    at: new Date(now).toISOString(),
  };
  const strikes = player.strikes + Number(result.strike);
  const updatedPlayer = { ...player, strikes, score: player.score + result.points, eliminated: strikes >= state.strikeLimit };
  const playerIndex = state.players.indexOf(player);
  const players = state.players.map((candidate) => candidate.id === player.id ? updatedPlayer : candidate);
  const guesses = [...state.guesses, result];
  const next = { ...state, players, guesses };

  const turnOrder = [...players.slice(playerIndex + 1), ...players.slice(0, playerIndex + 1)];
  const nextPlayer = turnOrder.find((candidate) => !candidate.eliminated);
  const guessedScoringEntries = guesses.filter((guess) => guess.rank !== null && guess.rank <= state.scoringLimit).length;
  const scoringEntries = state.category.entries.filter((entry) => entry.rank <= state.scoringLimit).length;
  if (!nextPlayer || guessedScoringEntries === scoringEntries) {
    return { state: finish(next), result };
  }
  return { state: { ...next, currentPlayerId: nextPlayer.id }, result };
}

function guessEvent(state: PrivateGame, player: Player, input: unknown, resolved: ResolvedGuess | undefined) {
  const guess = typeof input === 'string' ? cleanText(input) : '';
  if (!guess || guess.length > 160 || /[\p{Cc}\p{Cf}]/u.test(guess)) {
    throw new GameError(400, 'invalid_guess', 'Enter a player name between 1 and 160 characters.');
  }
  const season = resolved?.season;
  const playerId = resolved?.id ?? `unlisted:${comparisonKey(guess)}`;
  const guessedId = season === undefined ? playerId : `${playerId}:${season}`;
  if (state.guesses.some((event) => event.kind !== 'forfeit' && event.guessedId === guessedId)) {
    throw new GameError(409, 'duplicate_guess', 'That player has already been guessed.');
  }
  const entry = resolved && state.category.entries.find((candidate) => candidate.playerId === resolved.id && candidate.season === season);
  const foulTip = player.strikes === 2 && !!entry && entry.rank >= 101 && entry.rank <= 110;
  const points = !foulTip && entry && entry.rank <= state.scoringLimit ? entry.rank : 0;
  const name = entry?.name ?? resolved?.name ?? guess;
  return {
    kind: foulTip ? 'foul-tip' as const : 'guess' as const,
    guessedId,
    name: season === undefined ? name : `${name} ${season}`,
    rank: entry?.rank ?? null,
    value: entry?.value ?? null,
    points,
    strike: !foulTip && points === 0,
  };
}

export function applyAction(
  state: PrivateGame,
  token: string,
  action: GameAction,
  resolvedGuess?: ResolvedGuess,
  now: Date | string = new Date(),
): Transition {
  const actor = authenticate(state, token);
  if (!actor) throw new GameError(401, 'unauthorized', 'A valid seat token is required.');

  const id = requestKey('action', action.requestId);
  if (state.requests.some((request) => request.id === id && request.actor === actor.playerId)) {
    return { state };
  }
  if (!Number.isSafeInteger(action.expectedRevision) || action.expectedRevision < 0) {
    throw new GameError(400, 'invalid_revision', 'Provide a valid game revision.');
  }
  if (action.expectedRevision !== state.revision) {
    throw new GameError(409, 'revision_conflict', 'The game changed. Use the latest game state.');
  }
  if (action.type !== 'guess' && actor.playerId !== state.hostPlayerId) {
    throw new GameError(403, 'forbidden', 'Only the host can perform this action.');
  }

  let update: Transition;
  switch (action.type) {
    case 'start':
      if (state.status !== 'lobby') throw new GameError(409, 'lobby_closed', 'This game has already left the lobby.');
      if (state.players.length !== state.capacity) throw new GameError(409, 'seats_open', 'Fill all seats before starting.');
      update = { state: { ...state, status: 'playing', currentPlayerId: state.hostPlayerId } };
      break;
    case 'add-local':
      update = addSeat(state, playerName(action.name), '', actor.playerId);
      break;
    case 'end':
      if (state.status === 'finished') throw new GameError(409, 'game_finished', 'This game has already ended.');
      update = { state: finish(state) };
      break;
    case 'forfeit-turn': {
      const player = currentPlayer(state);
      if (action.playerId !== undefined && action.playerId !== player.id) {
        throw new GameError(409, 'wrong_turn', 'This seat does not have the current turn.');
      }
      update = takeTurn(state, player, {
        guessedId: '', kind: 'forfeit', name: 'Forfeit', rank: null, value: null, points: 0, strike: true,
      }, now);
      break;
    }
    case 'guess': {
      const player = currentPlayer(state);
      const target = action.playerId ?? actor.playerId;
      if (!state.seats.some((seat) => seat.playerId === target && seat.controlledBy === actor.playerId)) {
        throw new GameError(403, 'forbidden', 'This token cannot play for that seat.');
      }
      if (target !== player.id) {
        throw new GameError(409, 'wrong_turn', 'This seat does not have the current turn.');
      }
      update = takeTurn(state, player, guessEvent(state, player, action.guess, resolvedGuess), now);
      break;
    }
    default:
      throw new GameError(400, 'invalid_action', 'Choose a valid game action.');
  }
  return { ...update, state: recordRequest(update.state, id, actor.playerId) };
}

export function projectGame(state: PrivateGame, token?: string): GameResponse {
  const { entries, ...category } = state.category;
  const game: PublicGame = {
    id: state.id,
    revision: state.revision,
    status: state.status,
    category: state.status === 'finished'
      ? { ...category, count: entries.length }
      : { ...category, id: `room-${state.id}`, source: { ...category.source, urls: [] }, validation: { ...category.validation, notes: [] }, count: entries.length },
    players: state.players,
    currentPlayerId: state.currentPlayerId,
    hostPlayerId: state.hostPlayerId,
    capacity: state.capacity,
    scoringLimit: state.scoringLimit,
    strikeLimit: state.strikeLimit,
    guesses: state.guesses,
    winnerIds: state.winnerIds,
    createdAt: state.createdAt,
  };
  if (state.status === 'finished') game.answers = entries;
  const actor = authenticate(state, token);
  const you = actor ? {
    playerId: actor.playerId,
    isHost: actor.playerId === state.hostPlayerId,
    controlledPlayerIds: state.seats.filter((seat) => seat.controlledBy === actor.playerId).map((seat) => seat.playerId),
  } : null;
  return { game, you };
}
