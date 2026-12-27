import test from 'node:test';
import assert from 'node:assert/strict';
import {generateCategory} from '../lib/baseball.ts';

const asOf=new Date('2026-12-24T00:00:00Z');
function historicalRows(){
  const rows=Array.from({length:12},(_,i)=>({player:{id:100000+i,fullName:`Historical Player ${i}`},stat:{hits:300,atBats:1000,baseOnBalls:100,totalBases:500,plateAppearances:1100,ops:(0.864-i*.001).toFixed(3)} as Record<string,any>}));
  rows[0]={player:{id:492568,fullName:'Josh Gibson'},stat:{hits:860,atBats:2313,baseOnBalls:358,totalBases:1659,plateAppearances:2699,ops:'1.175'}};
  rows[1]={player:{id:121578,fullName:'Babe Ruth'},stat:{hits:2873,atBats:8399,baseOnBalls:2062,totalBases:5793,plateAppearances:10617,ops:'1.164'}};
  rows[2]={player:{id:110284,fullName:'Cap Anson'},stat:{hits:3081,atBats:10119,baseOnBalls:984,totalBases:4080,plateAppearances:11459,ops:'.842'}};
  return rows;
}
function historicalFetch(options:{missingOPS?:boolean;missingSelectedName?:boolean;shortPage?:boolean;duplicate?:boolean;badCareer?:boolean;large?:boolean}={}):typeof fetch{
  const rows=historicalRows();
  if(options.missingOPS)delete rows[11].stat.ops;
  if(options.missingSelectedName)delete (rows[0].player as any).fullName;
  if(options.large){for(let i=rows.length;i<22247;i++)rows.push({player:{id:1000000+i,fullName:`Unqualified Player ${i}`},stat:{plateAppearances:1}} as any);}
  return(async(input:any)=>{
    const u=new URL(String(input));
    if(u.pathname.includes('/people/')){
      const id=Number(u.pathname.split('/')[4]);const row=rows.find(x=>x.player.id===id)!;
      if(!u.pathname.endsWith('/stats'))return Response.json({people:[{id,fullName:'Josh Gibson'}]});
      if(u.searchParams.get('stats')==='career')return Response.json({stats:[{type:{displayName:'career'},splits:[{...row,stat:{...row.stat,...(options.badCareer?{ops:'.999'}:{})}}]}]});
      return Response.json({stats:[{type:{displayName:'yearByYear'},splits:[{...row,season:id===110284?'1890':'1930',team:{id:1492}}]}]});
    }
    assert.equal(u.searchParams.get('stats'),'career');assert.equal(u.searchParams.get('playerPool'),'ALL');assert(!u.searchParams.has('startDate'));
    const offset=Number(u.searchParams.get('offset')??0),size=options.large?1000:6;
    let splits=rows.slice(offset,offset+size);
    if(options.shortPage&&offset>0)splits=[];
    if(options.duplicate&&offset>0)splits=[rows[0],...splits.slice(1)];
    return Response.json({stats:[{type:{displayName:'career'},totalSplits:rows.length,splits}]});
  }) as typeof fetch;
}
test('all-time OPS uses published full-career values with missing historical SF and HBP',async()=>{
  const category=await generateCategory('Highest OPS, minimum 1000 PAs, of all time',{fetcher:historicalFetch(),now:asOf});
  assert.equal(category.query?.career,true);assert.equal(category.query?.minPlateAppearances,1000);
  assert.equal(category.entries[0].name,'Josh Gibson');assert.equal(category.entries[0].value,1.175);assert.equal(category.entries[1].value,1.164);
  assert.equal(category.validation.checkedPlayers,3);assert(category.validation.notes.some(note=>/published.*precision|source.precision/i.test(note)));
});
test('career pagination honors actual 1000-row server pages beyond the old 20000-player cap',async()=>{
  const category=await generateCategory('Highest OPS, minimum 1000 PAs, of all time',{fetcher:historicalFetch({large:true}),now:asOf});
  assert(category.validation.notes.some(note=>note.includes('22247')));assert.equal(category.entries.length,12);
});
test('unrecorded OPS is excluded with a count rather than invented as zero',async()=>{
  const category=await generateCategory('Highest OPS, minimum 1000 PAs, of all time',{fetcher:historicalFetch({missingOPS:true}),now:asOf});
  assert.equal(category.entries.length,11);assert(category.validation.notes.some(note=>/1.*(?:no|missing|unrecorded|undefined).*OPS/i.test(note)));
});
test('missing selected historical names are resolved without dropping the player',async()=>{
  const category=await generateCategory('Highest OPS, minimum 1000 PAs, of all time',{fetcher:historicalFetch({missingSelectedName:true}),now:asOf});
  assert.equal(category.entries[0].name,'Josh Gibson');
});
test('incomplete pagination, duplicates and inconsistent published career OPS fail safely',async()=>{
  for(const options of [{shortPage:true},{duplicate:true},{badCareer:true}])await assert.rejects(()=>generateCategory('Highest OPS, minimum 1000 PAs, of all time',{fetcher:historicalFetch(options),now:asOf}));
});
