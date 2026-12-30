import { readFile, writeFile } from 'node:fs/promises';
import { parseQuery } from '../lib/query.ts';
import { rankRetrosheetCategory } from '../lib/retrosheet.ts';

const dataFile = name => new URL(`../data/${name}.json`, import.meta.url);
const readData = async name => JSON.parse(await readFile(dataFile(name), 'utf8'));
const [snapshot, directory] = await Promise.all([readData('retrosheet-stats'), readData('retrosheet-players')]);
const prompts = [
  'home runs', 'hits', 'RBI', 'walks', 'stolen bases', 'doubles', 'triples', 'total bases',
  'pitcher strikeouts', 'pitcher wins', 'pitcher saves', 'pitcher innings pitched',
];
const scope = `from ${snapshot.startYear} to ${snapshot.endYear}`;
const lists = prompts.map(prompt => {
  const plan = parseQuery(`${prompt} ${scope}`, snapshot.endYear);
  const category = rankRetrosheetCategory(plan, snapshot, directory);
  const title = plan.group === 'pitching' ? `${category.title} (pitching)` : category.title;
  return { ...category, title, id: `retrosheet-${plan.group}-${plan.metric}-${snapshot.startYear}-${snapshot.endYear}` };
});

const free90Start = snapshot.endYear - 9;
const free90Plan = parseQuery(`Most walks plus hit-by-pitches plus stolen bases from ${free90Start} to ${snapshot.endYear}`, snapshot.endYear);
const free90 = rankRetrosheetCategory(free90Plan, snapshot, directory);
lists.push({
  ...free90, id: `free-90-club-${free90Start}-${snapshot.endYear}`,
  title: `The Free 90 Club (${free90Start}–${snapshot.endYear})`,
});

for (const list of lists) {
  if (list.entries.length !== 500) throw new Error(`The ready list ${list.id} needs 500 verified players.`);
}

const whipPlan = parseQuery('Lowest WHIP from 2020 to 2026, minimum 150 IP', snapshot.endYear);
const whip = rankRetrosheetCategory(whipPlan, snapshot, directory, 250);
if (whip.entries.length !== 250) throw new Error('The ready WHIP list needs 250 verified players.');

await Promise.all([
  writeFile(dataFile('retrosheet-ready'), JSON.stringify(lists) + '\n'),
  writeFile(dataFile('lowest-whip-2020-2026'), JSON.stringify({ ...whip, id: 'lowest-whip-2020-2026' }) + '\n'),
]);
console.log(`Built ${lists.length + 1} verified lists from Retrosheet.`);
