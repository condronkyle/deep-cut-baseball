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
  const lists=getBuiltinCategories();assert(lists.length>=8);assert(getDirectory().length>6000);
  for(const c of lists){assert(c.entries.length>100&&c.entries.length<=500);assert.equal(new Set(c.entries.map(x=>x.playerId)).size,c.entries.length);assert(c.validation.checkedPlayers>=3);assert(c.source.urls.every(x=>x.startsWith('https://statsapi.mlb.com/')));}
  const hr=lists.find(x=>x.query?.metric==='homeRuns'&&x.query?.group==='hitting')!;
  assert.equal(hr.entries.find(x=>x.name==='Albert Pujols')?.value,703);
  assert.equal(hr.entries.find(x=>x.name==='David Ortiz')?.value,531);
});
