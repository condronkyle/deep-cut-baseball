import type { Category, DirectoryPlayer } from './types.ts';
import { parseQuery, type QueryPlan } from './query.ts';
import { rankRetrosheetCategory, type RetrosheetSnapshot } from './retrosheet.ts';
import statsFile from '../data/retrosheet-stats.json' with { type: 'json' };
import modernPlayers from '../data/retrosheet-players.json' with { type: 'json' };
import countLists from '../data/retrosheet-ready.json' with { type: 'json' };
import bwarLists from '../data/retrosheet-bwar.json' with { type: 'json' };
import playoffBwar from '../data/playoff-bwar-2026.json' with { type: 'json' };
import lowestWhip from '../data/lowest-whip-2020-2026.json' with { type: 'json' };
import topFwar from '../data/top-fwar-2020-2026.json' with { type: 'json' };
import historicalPlayers from '../data/bwar-players.json' with { type: 'json' };

const snapshot = statsFile as unknown as RetrosheetSnapshot;
const readyLists = [...countLists, ...bwarLists, playoffBwar, lowestWhip, topFwar] as Category[];
const spotlightIds = [
  'non-playoff-bwar-2026',
  'playoff-bwar-2026',
  'free-90-club-2017-2026',
  'top-500-total-bwar-seasons-1871-2026',
  'career-position-player-war-minus-tenth-hr-1871-2026',
];
const [defaultCategory] = readyLists;
const categories = [
  defaultCategory,
  ...spotlightIds.map(id => {
    const category = readyLists.find(list => list.id === id);
    if (!category) throw new Error('A ready Retrosheet or bWAR category is missing.');
    return category;
  }),
  ...readyLists.filter(list => list !== defaultCategory && !spotlightIds.includes(list.id)),
];

const directory = new Map<string, DirectoryPlayer>();
for (const player of [...historicalPlayers, ...modernPlayers] as DirectoryPlayer[]) {
  const existing = directory.get(player.id);
  const aliases = [...new Set([...(existing?.aliases ?? []), ...(player.aliases ?? []), ...(existing ? [existing.name] : [])])].filter(name => name !== player.name);
  const birthYear = player.birthYear ?? existing?.birthYear;
  directory.set(player.id, { id: player.id, name: player.name, ...(aliases.length ? { aliases } : {}), ...(birthYear ? { birthYear } : {}) });
}
const players = [...directory.values()];

export const researchCachePrefix = `retrosheet-v1:${snapshot.asOf}:`;

export function parseResearchQuery(prompt: string): QueryPlan {
  return parseQuery(prompt, snapshot.endYear);
}

export function getBuiltinCategories(): Category[] {
  return structuredClone(categories);
}

export function getDirectory(): DirectoryPlayer[] {
  return structuredClone(players);
}

export function generateCategory(prompt: string): Category {
  return rankRetrosheetCategory(parseResearchQuery(prompt), snapshot, players);
}
