// Build a neutral MLB directory from complete career batting AND pitching pools.
// No active category, rankings, values or game state are read by this script.
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';

const root=path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const api='https://statsapi.mlb.com/api/v1/';
const fields='stats,totalSplits,splits,player,id,fullName';
const previousDirectory=JSON.parse(await fs.readFile(path.join(root,'data/directory.json'),'utf8'));
async function json(url,allow404=false){
  const response=await fetch(url,{signal:AbortSignal.timeout(30000),headers:{Accept:'application/json'}});
  if(allow404&&response.status===404)return undefined;
  if(!response.ok)throw new Error(`MLB directory request failed: HTTP ${response.status}. Existing directory was not replaced.`);
  return response.json();
}
async function pool(group){
  const params=new URLSearchParams({stats:'career',group,gameType:'R',sportIds:'1',playerPool:'ALL',sortStat:group==='hitting'?'ops':'inningsPitched',limit:'10000',fields});
  async function page(offset){
    const query=new URLSearchParams(params);query.set('offset',String(offset));const url=api+'stats?'+query;
    const body=await json(url),stats=body?.stats?.[0];
    assert(stats&&Number.isInteger(stats.totalSplits)&&stats.totalSplits>0&&stats.totalSplits<50000&&Array.isArray(stats.splits),'MLB returned an incomplete career player pool.');
    return {url,total:stats.totalSplits,rows:stats.splits};
  }
  const first=await page(0),rows=[...first.rows],urls=[first.url],size=first.rows.length;
  assert(size>0&&size<=first.total,'Invalid initial MLB player page.');
  const offsets=[];for(let offset=size;offset<first.total;offset+=size)offsets.push(offset);
  for(let start=0;start<offsets.length;start+=6){
    const batch=offsets.slice(start,start+6),pages=await Promise.all(batch.map(offset=>page(offset)));
    pages.forEach((current,index)=>{assert.equal(current.total,first.total,'MLB pool changed during directory pagination.');assert.equal(current.rows.length,Math.min(size,first.total-batch[index]),'Incomplete directory page.');rows.push(...current.rows);urls.push(current.url);});
  }
  assert.equal(rows.length,first.total);const ids=new Set(),duplicateIDs=[];
  for(const row of rows){assert(Number.isSafeInteger(row.player?.id)&&row.player.id>0,'Missing MLB player ID.');if(ids.has(row.player.id))duplicateIDs.push(row.player.id);ids.add(row.player.id);}
  const complete=ids.size===first.total;
  if(group==='hitting')assert(complete,'The hitting directory pool must be complete and unique.');
  console.log(JSON.stringify({group,rows:rows.length,unique:ids.size,complete,pages:urls.length}));
  return {group,rows,urls,total:first.total,complete,unique:ids.size,duplicateIDs};
}
const validName=value=>typeof value==='string'&&Boolean(value.trim())&&value.length<=100&&!/[\u0000-\u001f\u007f]/.test(value);
const pools=await Promise.all(['hitting','pitching'].map(pool));
const players=new Map(),allIDs=new Set(),missingByGroup={};
function add(id,name){
  const existing=players.get(id);
  if(!existing){players.set(id,{id:String(id),name:name.trim()});return;}
  const clean=name.trim();if(existing.name!==clean&&!existing.aliases?.includes(clean))existing.aliases=[...(existing.aliases??[]),clean];
}
for(const group of pools){
  missingByGroup[group.group]=[];
  for(const row of group.rows){const player=row.player;allIDs.add(player.id);if(validName(player.fullName))add(player.id,player.fullName);else missingByGroup[group.group].push(player.id);}
}
const previousIdentityFallbacks=[];
for(const previous of previousDirectory){
  const id=Number(previous.id);if(!Number.isSafeInteger(id)||id<=0)continue;allIDs.add(id);
  if(!players.has(id)&&validName(previous.name))previousIdentityFallbacks.push(id);
  for(const name of [previous.name,...(previous.aliases??[])])if(validName(name))add(id,name);
  if(players.has(id)&&Number.isInteger(previous.birthYear)&&previous.birthYear>=1700&&previous.birthYear<=new Date().getUTCFullYear())players.get(id).birthYear=previous.birthYear;
}
const unresolved=[...allIDs].filter(id=>!players.has(id)),lookups=[];
for(let start=0;start<unresolved.length;start+=6){
  await Promise.all(unresolved.slice(start,start+6).map(async id=>{
    const url=api+`people/${id}`,body=await json(url,true),person=body?.people?.find(person=>person.id===id);
    lookups.push({id,url,status:body?200:404,resolved:Boolean(person&&validName(person.fullName))});
    if(person&&validName(person.fullName))add(id,person.fullName);
  }));
}
const normalize=name=>name.normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]/g,'');
const namesakes=new Map();
for(const person of players.values()){const key=normalize(person.name),ids=namesakes.get(key)??[];ids.push(person.id);namesakes.set(key,ids);}
const namesakeIDs=[...namesakes.values()].filter(ids=>ids.length>1).flat(),profileLookups=[];
for(let start=0;start<namesakeIDs.length;start+=600){
  const batches=[];for(let offset=start;offset<Math.min(start+600,namesakeIDs.length);offset+=100)batches.push(namesakeIDs.slice(offset,offset+100));
  await Promise.all(batches.map(async ids=>{
    const url=api+'people?'+new URLSearchParams({personIds:ids.join(','),fields:'people,id,birthDate'});
    try{
      const body=await json(url);assert(Array.isArray(body?.people),'Incomplete namesake profiles.');let resolved=0;
      for(const person of body.people){
        const year=typeof person.birthDate==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(person.birthDate)?Number(person.birthDate.slice(0,4)):undefined;
        if(year&&year>=1700&&year<=new Date().getUTCFullYear()&&players.has(person.id)){players.get(person.id).birthYear=year;resolved++;}
      }
      profileLookups.push({url,requested:ids.length,returned:body.people.length,birthYears:resolved});
    }catch(error){profileLookups.push({url,requested:ids.length,error:'Birth years unavailable; retain the MLB ID as the disambiguator.'});}
  }));
}
const directory=[...players.values()].sort((a,b)=>a.name<b.name?-1:a.name>b.name?1:Number(a.id)-Number(b.id));
assert(directory.length>20000,'Directory unexpectedly lacks historical MLB players.');
for(const [id,name] of [[115386,'Billy Hamilton'],[819844,'Johnny Davis'],[817021,'Ben Taylor'],[120719,'Boog Powell'],[492568,'Josh Gibson'],[121578,'Babe Ruth']])assert.equal(players.get(id)?.name,name,`Missing checked historical identity ${id}.`);
const evidence={
  asOf:new Date().toISOString(),scope:'Neutral official MLB career hitting and pitching player pools, all teams and all player pools. Independent of every game and category.',
  groups:pools.map(group=>({group:group.group,total:group.total,unique:group.unique,complete:group.complete,duplicateIDs:group.duplicateIDs,pages:group.urls.length,urls:group.urls,missingNames:missingByGroup[group.group]})),
  uniqueSourceIDs:allIDs.size,namedPlayers:directory.length,omittedUnidentifiedIDs:[...allIDs].filter(id=>!players.has(id)).sort((a,b)=>a-b),identityLookups:lookups,previousIdentityFallbacks,previousDirectoryCount:previousDirectory.length,namesakeIDs:namesakeIDs.length,profileLookups,
  notes:['The career hitting pool was fully paged and checked for unique IDs. Every returned pitching page was read, but duplicate pitching IDs prevent a completeness claim for that pool; all-time pitching requests remain disabled.','Only public identity fields are retained. No statistic, rank, category membership or active game data is present.','Existing names and aliases from the prior neutral MLB directory are preserved, including modern pitchers.','Records without a usable source name are checked through the MLB person endpoint. Only unresolved identities are omitted; omitted IDs and lookup results are recorded above.','Birth years are fetched only for neutral namesake groups, using public MLB person profiles. Missing birth years retain the MLB ID fallback.'],
};
await fs.writeFile(path.join(root,'data/directory.json'),JSON.stringify(directory)+'\n');
await fs.writeFile(path.join(root,'data/directory-sources.json'),JSON.stringify(evidence,null,2)+'\n');
console.log(JSON.stringify({namedPlayers:directory.length,uniqueSourceIDs:allIDs.size,omittedIDs:evidence.omittedUnidentifiedIDs,checkedHistoricalIDs:[115386,819844,817021,120719,492568,121578]}));
