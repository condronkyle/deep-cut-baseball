import test from 'node:test';
import assert from 'node:assert/strict';
import {generateCategory,getBuiltinCategories,getDirectory} from '../lib/baseball.ts';

function fetchFixture(kind:'valid'|'duplicate'|'missing'|'mismatch'='valid'): typeof fetch {
  const players=Array.from({length:12},(_,i)=>({player:{id:100+i,fullName:`Player ${i+1}`},stat:{homeRuns:i<2?20:20-i,hits:100-i,atBats:200,plateAppearances:220}}));
  return (async(input:any)=>{
    const u=new URL(String(input));
    if(u.pathname.includes('/people/')) {
      const id=Number(u.pathname.split('/')[4]);const row=players.find(x=>x.player.id===id)!;
      const value=row.stat.homeRuns+(kind==='mismatch'?1:0);
      return Response.json({stats:[{splits:[{season:'2020',team:{id:147},stat:{homeRuns:3,hits:10,atBats:20,plateAppearances:22}},{season:'2020',team:{id:121},stat:{homeRuns:value-3,hits:row.stat.hits-10,atBats:180,plateAppearances:198}},{season:'2020',numTeams:2,stat:{...row.stat,homeRuns:value}}]}]});
    }
    const rows=structuredClone(players);
    if(kind==='duplicate') rows[1].player.id=100;
    if(kind==='missing') delete (rows[0].stat as any).homeRuns;
    return Response.json({stats:[{totalSplits:rows.length,splits:rows}]});
  }) as typeof fetch;
}
test('generates source-backed competition ranks and validates team totals once', async()=>{
  const c=await generateCategory('most home runs since 2000',{fetcher:fetchFixture(),now:new Date('2026-12-24T00:00:00Z')});
  assert.equal(c.entries.length,12);assert.deepEqual(c.entries.slice(0,3).map(x=>x.rank),[1,1,3]);
  assert.equal(c.validation.checkedPlayers,3);assert(c.source.urls.length>=4);assert.equal(c.query?.endYear,2026);
});
test('rejects incomplete, duplicate or unreconciled source data',async()=>{
  for(const kind of ['duplicate','missing','mismatch'] as const) await assert.rejects(()=>generateCategory('home runs since 2000',{fetcher:fetchFixture(kind),now:new Date('2026-12-24T00:00:00Z')}));
});
test('surfaces upstream failures',async()=>{
  await assert.rejects(()=>generateCategory('home runs since 2000',{fetcher:(async()=>new Response('unavailable',{status:503})) as typeof fetch}));
});
test('uses team-earned annual rows rather than combined career totals',async()=>{
  const base=fetchFixture();
  const fetcher=(async(input:any,init:any)=>{
    const response=await base(input,init);const body:any=await response.json();
    if(String(input).includes('/people/')){const rows=body.stats[0].splits;const total=rows[2].stat.homeRuns;rows[0].stat.homeRuns=total;rows[1].stat.homeRuns=100;rows[2].stat.homeRuns=total+100;}
    return Response.json(body);
  }) as typeof fetch;
  const c=await generateCategory('Yankees home runs since 2000',{fetcher,now:new Date('2026-12-24T00:00:00Z')});
  assert.equal(c.query?.teamId,147);assert.equal(c.entries[0].value,20);
});
test('ranks rates from exact counts rather than rounded API strings',async()=>{
  const rows=Array.from({length:12},(_,i)=>({player:{id:100+i,fullName:`Player ${i}`},stat:{hits:i===0?100:99-i,atBats:i===0?333:330,plateAppearances:400,avg:'.300'}}));
  const fetcher=(async(input:any)=>{
    const u=new URL(String(input));
    if(u.pathname.includes('/people/')){const id=Number(u.pathname.split('/')[4]);return Response.json({stats:[{splits:[{...rows.find(x=>x.player.id===id),season:'2020',team:{id:147}}]}]});}
    return Response.json({stats:[{totalSplits:rows.length,splits:rows}]});
  }) as typeof fetch;
  const c=await generateCategory('highest batting average since 2000 with at least 300 PA',{fetcher,now:new Date('2026-12-24T00:00:00Z')});
  assert.equal(c.entries[0].playerId,'100');assert.equal(c.entries[0].rank,1);assert(c.entries[0].value>0.3);assert.equal(c.entries[1].rank,2);
});
test('checks the rate qualification counts against annual rows',async()=>{
  const rows=Array.from({length:12},(_,i)=>({player:{id:100+i,fullName:`Player ${i}`},stat:{hits:100-i,atBats:330,plateAppearances:400}}));
  const fetcher=(async(input:any)=>{
    const u=new URL(String(input));
    if(u.pathname.includes('/people/')){const id=Number(u.pathname.split('/')[4]);const row=rows.find(x=>x.player.id===id)!;return Response.json({stats:[{splits:[{...row,season:'2020',team:{id:147},stat:{...row.stat,plateAppearances:200}}]}]});}
    return Response.json({stats:[{totalSplits:rows.length,splits:rows}]});
  }) as typeof fetch;
  await assert.rejects(()=>generateCategory('batting average since 2000 with at least 300 PA',{fetcher,now:new Date('2026-12-24T00:00:00Z')}));
});
test('omits a defined-source zero-denominator rate instead of failing the list',async()=>{
  const rows=Array.from({length:12},(_,i)=>({player:{id:100+i,fullName:`Player ${i}`},stat:{hits:i===0?0:100-i,atBats:i===0?0:330,plateAppearances:400,avg:i===0?'.---':'.300'}}));
  const fetcher=(async(input:any)=>{
    const u=new URL(String(input));
    if(u.pathname.includes('/people/')){const id=Number(u.pathname.split('/')[4]);return Response.json({stats:[{splits:[{...rows.find(x=>x.player.id===id),season:'2020',team:{id:147}}]}]});}
    return Response.json({stats:[{totalSplits:rows.length,splits:rows}]});
  }) as typeof fetch;
  const c=await generateCategory('highest batting average since 2000 with at least 100 PA',{fetcher,now:new Date('2026-12-24T00:00:00Z')});
  assert.equal(c.entries.length,11);assert(!c.entries.some(x=>x.playerId==='100'));
});
test('fetches the complete player pool and ignores auxiliary tie rows',async()=>{
  const base=fetchFixture();
  const fetcher=(async(input:any,init:any)=>{
    const response=await base(input,init);const body:any=await response.json();
    if(!String(input).includes('/people/')){const rows=body.stats[0].splits;const offset=Number(new URL(String(input)).searchParams.get('offset'));body.stats[0].splits=rows.slice(offset,offset+6);body.stats[0].splitsTiedWithLimit=[rows[0]];}
    return Response.json(body);
  }) as typeof fetch;
  const c=await generateCategory('home runs since 2000',{fetcher,now:new Date('2026-12-24T00:00:00Z')});
  assert.equal(c.entries.length,12);assert.equal(new Set(c.entries.map(x=>x.playerId)).size,12);
});
test('built-in lists contain real unique players and truthful evidence',()=>{
  const lists=getBuiltinCategories().filter(category=>category.query?.metric!==undefined);assert(lists.length>=8);assert(getDirectory().length>6000);
  for(const c of lists){assert(c.entries.length>100&&c.entries.length<=500);assert.equal(new Set(c.entries.map(x=>x.playerId)).size,c.entries.length);assert(c.validation.checkedPlayers>=3);assert(c.source.urls.every(x=>x.startsWith('https://statsapi.mlb.com/')));}
  const hr=lists.find(x=>x.query?.metric==='homeRuns'&&x.query?.group==='hitting')!;
  assert.equal(hr.entries.find(x=>x.name==='Albert Pujols')?.value,703);
  assert.equal(hr.entries.find(x=>x.name==='David Ortiz')?.value,531);
});

test('the ready fWAR leaderboard verifies 500 distinct player-seasons and the published cutoff', () => {
  const category = getBuiltinCategories().find(list => list.guessFormat === 'player-season');
  assert(category);
  const {entries} = category;
  const directory = new Map(getDirectory().map(player => [player.id, player]));
  assert.equal(entries.length, 500);
  assert.equal(new Set(entries.map(entry => entry.playerId + ':' + entry.season)).size, 500);
  assert.equal(entries[0].name, 'Babe Ruth');
  assert.equal(entries[0].season, 1923);
  assert.equal(entries[0].value, 14.7);
  assert.equal(entries.find(entry => entry.name === 'Barry Bonds' && entry.season === 2004)?.value, 11.9);
  assert.equal(entries.find(entry => entry.name === 'Charlie Sweeney' && entry.season === 1884)?.value, 10.2);
  assert.equal(entries.find(entry => entry.name === 'Pete Crow-Armstrong' && entry.season === 2026)?.value, 10.6);
  assert.equal(entries.some(entry => entry.name === 'Aaron Judge' && entry.season === 2023), false);
  assert.equal(entries.filter(entry => entry.rank === 483 && entry.value === 7.7).length, 18);
  assert.equal(entries.at(-1)?.name, 'Jim Rice');
  assert.equal(entries.at(-1)?.season, 1978);
  assert.equal(entries.some(entry => entry.name === 'Dave Parker' && entry.season === 1977), false);
  for (const [i, entry] of entries.entries()) {
    const player = directory.get(entry.playerId);
    assert.equal(entry.name, player?.name);
    assert(entry.season && entry.season >= 1871 && entry.season <= 2026);
    assert.equal(entry.value * 10, Math.round(entry.value * 10));
    if (i === 0) continue;
    const previous = entries[i - 1];
    assert(previous.value >= entry.value);
    assert.equal(entry.rank, entry.value === previous.value ? previous.rank : i + 1);
    if (entry.value === previous.value) assert(previous.season! >= entry.season);
  }
  assert(category.source.urls.every(url => new URL(url).hostname === 'www.fangraphs.com'));
  assert(directory.get('122566')?.aliases?.includes('Tris Speaker'));
});

test('the career position-player WAR minus one-tenth of HR category contains 500 unique players through 2022', () => {
  const list = getBuiltinCategories().find(category => category.id === 'career-position-player-war-minus-tenth-hr-1871-2022');
  assert(list);
  assert.equal(list.guessFormat, undefined);
  const { entries } = list;
  const directory = new Map(getDirectory().map(player => [player.id, player.name]));
  assert.equal(entries.length, 500);
  assert.equal(new Set(entries.map(entry => entry.playerId)).size, 500);
  assert.deepEqual(entries.slice(0, 3).map(({ name, value }) => [name, value]), [
    ['Ty Cobb', 139.7], ['Tristram Speaker', 123.1], ['Honus Wagner', 120.7],
  ]);
  assert.deepEqual(entries.slice(-3).map(({ name, rank, value }) => [name, rank, value]), [
    ['Al Bridwell', 498, 18.9], ['Curt Welch', 498, 18.9], ['Don Money', 498, 18.9],
  ]);
  assert.equal(entries.some(entry => entry.name === 'Jim Piersall'), false);
  assert.equal(entries.some(entry => entry.name === 'Walter Johnson'), false);
  assert.equal(entries.find(entry => entry.name === 'Babe Ruth')?.value, 91.3);
  assert.equal(list.validation.checkedPlayers, 2240);
  assert.equal(list.source.asOf, '2022-12-31');
  assert(list.source.urls.includes('https://sabr.org/lahman-database'));
  for (const [i, entry] of entries.entries()) {
    assert.equal(entry.name, directory.get(entry.playerId));
    assert.equal(entry.season, undefined);
    const previous = entries[i - 1];
    assert(!previous || previous.value >= entry.value);
    assert.equal(entry.rank, previous?.value === entry.value ? previous.rank : i + 1);
  }
});

test('The Free 90 Club contains 500 ranked players from the ten completed seasons', () => {
  const category = getBuiltinCategories().find(list => list.id === 'free-90-club-2017-2026');
  assert(category);
  const {entries} = category;
  assert.equal(category.guessFormat, undefined);
  assert.equal(entries.length, 500);
  assert.equal(new Set(entries.map(entry => entry.playerId)).size, 500);
  assert.equal(entries.at(-1)?.value, 127);
  assert.equal(entries.at(-1)?.rank, 500);
  const directory = new Map(getDirectory().map(player => [player.id, player.name]));
  for (const [i, entry] of entries.entries()) {
    assert.equal(entry.name, directory.get(entry.playerId));
    assert(Number.isSafeInteger(entry.value));
    const previous = entries[i - 1];
    assert(!previous || previous.value >= entry.value);
    assert.equal(entry.rank, previous?.value === entry.value ? previous.rank : i + 1);
  }
});

test('2026 non-playoff Nightly WAR has 500 players with consecutive positions and shared tie ranks', () => {
  const category = getBuiltinCategories().find(list => list.id === 'non-playoff-nightly-war-2026');
  assert(category);
  const {entries} = category;
  assert.equal(entries.length, 500);
  assert.equal(new Set(entries.map(entry => entry.playerId)).size, 500);
  const directory = new Set(getDirectory().map(player => player.id));
  const cutoff = entries.at(-1);
  assert.equal(cutoff?.value, 0.08);
  assert.equal(cutoff?.rank, entries.findIndex(entry => entry.value === 0.08) + 1);
  for (const [i, entry] of entries.entries()) {
    assert(directory.has(entry.playerId));
    const hundredths = Math.round(entry.value * 100);
    assert.equal(entry.value, hundredths / 100);
    const previous = entries[i - 1];
    assert(!previous || previous.value >= entry.value);
    assert.equal(entry.rank, previous?.value === entry.value ? previous.rank : i + 1);
  }
});
