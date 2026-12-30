import { FORMULA_SCALE, QueryError, type QueryPlan } from './query.ts';
import type { Category, DirectoryPlayer, Entry } from './types.ts';

export const RETROSHEET_SOURCE = 'Retrosheet';

// Rows record one player's totals with one franchise in one completed season.
export type RetrosheetRow = [year: number, teamId: number, playerId: string, ...counts: number[]];
export type RetrosheetSnapshot = {
  startYear: number;
  endYear: number;
  asOf: string;
  sourceUrls: string[];
  hitting: RetrosheetRow[];
  pitching: RetrosheetRow[];
};

const fields = {
  hitting: [
    'plateAppearances', 'atBats', 'hits', 'doubles', 'triples', 'homeRuns', 'runs', 'rbi',
    'baseOnBalls', 'hitByPitch', 'sacFlies', 'strikeOuts', 'stolenBases', 'caughtStealing',
  ],
  pitching: ['outsPitched', 'hits', 'homeRuns', 'earnedRuns', 'baseOnBalls', 'strikeOuts', 'gamesStarted', 'wins', 'saves'],
} as const;

type Counts = Record<string, number>;
type Fraction = { numerator: bigint; denominator: bigint };

function integer(stats: Counts, metric: string): number {
  const value = stats[metric];
  if (!Number.isSafeInteger(value) || value < 0) throw new Error(`Retrosheet counts are invalid for ${metric}.`);
  return value;
}

function fractionFor(stats: Counts, plan: QueryPlan): Fraction | undefined {
  const count = (metric: string) => BigInt(integer(stats, metric));
  if (plan.formula) {
    const numerator = plan.formula.reduce((sum, term) => sum + count(term.metric) * BigInt(term.weightMilli), 0n);
    return { numerator, denominator: BigInt(FORMULA_SCALE) };
  }
  let numerator: bigint;
  let denominator = 1n;
  switch (plan.metric) {
    case 'avg':
      numerator = count('hits'); denominator = count('atBats'); break;
    case 'obp': {
      const walksAndHBP = count('baseOnBalls') + count('hitByPitch');
      numerator = count('hits') + walksAndHBP;
      denominator = count('atBats') + walksAndHBP + count('sacFlies');
      break;
    }
    case 'slg':
      numerator = count('totalBases'); denominator = count('atBats'); break;
    case 'ops': {
      const atBats = count('atBats');
      const walksAndHBP = count('baseOnBalls') + count('hitByPitch');
      const obpDenominator = atBats + walksAndHBP + count('sacFlies');
      numerator = (count('hits') + walksAndHBP) * atBats + count('totalBases') * obpDenominator;
      denominator = atBats * obpDenominator;
      break;
    }
    case 'era':
      numerator = 27n * count('earnedRuns'); denominator = count('outsPitched'); break;
    case 'whip':
      numerator = 3n * (count('hits') + count('baseOnBalls')); denominator = count('outsPitched'); break;
    case 'strikeoutsPer9Inn':
      numerator = 27n * count('strikeOuts'); denominator = count('outsPitched'); break;
    case 'inningsPitched':
      numerator = count('outsPitched'); denominator = 3n; break;
    default:
      numerator = count(plan.metric);
  }
  return denominator > 0n ? { numerator, denominator } : undefined;
}

function compare(a: Fraction, b: Fraction): number {
  const difference = a.numerator * b.denominator - b.numerator * a.denominator;
  return difference < 0n ? -1 : difference > 0n ? 1 : 0;
}

function playerTotals(plan: QueryPlan, snapshot: RetrosheetSnapshot): Map<string, number[]> {
  if (plan.startYear < snapshot.startYear || plan.endYear > snapshot.endYear) {
    throw new Error('The requested season range is outside Retrosheet coverage.');
  }
  const width = fields[plan.group].length;
  const totals = new Map<string, number[]>();
  const coveredYears = new Set<number>();
  const stints = new Set<string>();
  for (const row of snapshot[plan.group]) {
    const [year, team, id] = row;
    if (year < plan.startYear || year > plan.endYear) continue;
    coveredYears.add(year);
    if (plan.teamId !== undefined && team !== plan.teamId) continue;
    const key = `${year}:${team}:${id}`;
    if (stints.has(key)) throw new Error('The Retrosheet snapshot contains a duplicate player stint.');
    if (row.length !== width + 3) throw new Error('The Retrosheet snapshot has an incomplete player stint.');
    stints.add(key);
    const existing = totals.get(id);
    if (!existing) {
      totals.set(id, row.slice(3) as number[]);
      continue;
    }
    for (let column = 0; column < width; column++) existing[column] += row[column + 3] as number;
  }
  if (coveredYears.size !== plan.endYear - plan.startYear + 1) {
    throw new Error('The Retrosheet snapshot has incomplete season coverage.');
  }
  return totals;
}

export function rankRetrosheetCategory(plan: QueryPlan, snapshot: RetrosheetSnapshot, directory: readonly DirectoryPlayer[], limit = 500): Category {
  const names = new Map(directory.map(player => [player.id, player.name]));
  const totals = playerTotals(plan, snapshot);
  const candidates: { playerId: string; name: string; score: Fraction }[] = [];
  for (const [playerId, values] of totals) {
    const name = names.get(playerId);
    if (!name) throw new Error('A Retrosheet player is missing a verified directory identity.');
    const stats: Counts = {};
    for (const [index, field] of fields[plan.group].entries()) stats[field] = values[index];
    if (plan.minPlateAppearances !== undefined && integer(stats, 'plateAppearances') < plan.minPlateAppearances) continue;
    if (plan.minInningsPitched !== undefined && integer(stats, 'outsPitched') < plan.minInningsPitched * 3) continue;
    if (plan.group === 'hitting') {
      stats.totalBases = integer(stats, 'hits') + integer(stats, 'doubles') + 2 * integer(stats, 'triples') + 3 * integer(stats, 'homeRuns');
    }
    const score = fractionFor(stats, plan);
    if (score) candidates.push({ playerId, name, score });
  }
  if (candidates.length < 10) {
    throw new QueryError(`Only ${candidates.length} players qualify. Use a wider interval or a lower minimum; games need at least 10 players.`, 'TOO_FEW_PLAYERS', 422);
  }
  const sortDirection = plan.direction === 'asc' ? 1 : -1;
  candidates.sort((a, b) => {
    const scoreOrder = sortDirection * compare(a.score, b.score);
    if (scoreOrder) return scoreOrder;
    if (a.name !== b.name) return a.name < b.name ? -1 : 1;
    return a.playerId.localeCompare(b.playerId, 'en', { numeric: true });
  });
  let rank = 1;
  const entries: Entry[] = candidates.slice(0, limit).map(({ playerId, name, score }, index) => {
    if (index > 0 && compare(score, candidates[index - 1].score) !== 0) rank = index + 1;
    return { playerId, name, value: Number(score.numerator) / Number(score.denominator), rank };
  });
  const notes = [
    `Scored ${candidates.length} eligible players from ${totals.size} players with records in the requested scope.`,
    'Retrosheet game records are summed by player, team and season. The snapshot uses completed regular seasons.',
    'Rankings use exact arithmetic. Equal values share a competition rank.',
  ];
  if (candidates.length > limit && compare(candidates[limit - 1].score, candidates[limit].score) === 0) {
    notes.push(`The ${limit}-player boundary splits a tie. Name and then player ID order decide which tied entries fit.`);
  }
  return {
    id: `retrosheet-${crypto.randomUUID()}`, title: plan.title, description: plan.description, entries,
    source: { label: RETROSHEET_SOURCE, urls: [...snapshot.sourceUrls], asOf: snapshot.asOf },
    validation: { status: 'verified', checkedPlayers: candidates.length, notes },
    query: { ...plan },
  };
}
