import type {Category,DirectoryPlayer,Entry} from './types.ts';
import {FORMULA_SCALE,parseQuery,QueryError} from './query.ts';
import type {QueryPlan} from './query.ts';
import builtinData from '../data/builtins.json' with {type:'json'};
import fwarData from '../data/fwar-seasons.json' with {type:'json'};
import careerWarMinusHrData from '../data/career-war-minus-hr.json' with {type:'json'};
import free90ClubData from '../data/free-90-club.json' with {type:'json'};
import nonPlayoffWarData from '../data/non-playoff-war-2026.json' with {type:'json'};
import directoryData from '../data/directory.json' with {type:'json'};

type Stat=Record<string,unknown>;
type SourceRow={season?:string;player?:{id?:number;fullName?:string};stat?:Stat;team?:{id?:number};numTeams?:number;gameType?:string};
type Ratio={value:number;n:bigint;d:bigint};
type Candidate={row:SourceRow;ratio:Ratio};
function validName(value:unknown):value is string{return typeof value==='string'&&Boolean(value.trim())&&value.length<=100;}
const API='https://statsapi.mlb.com/api/v1/';
const FIELDS='stats,type,displayName,group,totalSplits,splits,season,player,id,fullName,stat,homeRuns,hits,rbi,baseOnBalls,stolenBases,caughtStealing,doubles,triples,runs,totalBases,strikeOuts,wins,saves,inningsPitched,outsPitched,outs,gamesStarted,atBats,plateAppearances,hitByPitch,sacFlies,earnedRuns,ops,obp,slg,team,numTeams';

export class BaseballError extends Error {
  code:string;status:number;
  constructor(message:string,code='SOURCE_VALIDATION_FAILED',status=502){super(message);this.name='BaseballError';this.code=code;this.status=status;}
}
function count(stat:Stat,key:string):number {
  const value=stat[key];
  if(typeof value!=='number'||!Number.isSafeInteger(value)||value<0)throw new BaseballError(`MLB data has a missing or invalid ${key} value. No list was published.`);
  return value;
}
function outs(stat:Stat):number {
  if(stat.outsPitched!==undefined)return count(stat,'outsPitched');
  if(stat.outs!==undefined)return count(stat,'outs');
  if(typeof stat.inningsPitched!=='string'||!/^\d+\.[012]$/.test(stat.inningsPitched))throw new BaseballError('MLB data has missing innings pitched. No list was published.');
  const [whole,part]=stat.inningsPitched.split('.').map(Number);return whole*3+part;
}
function ratio(stat:Stat,metric:string,formula?:QueryPlan['formula']):Ratio {
  if(formula){
    const n=formula.reduce((sum,term)=>sum+BigInt(count(stat,term.metric))*BigInt(term.weightMilli),0n);
    return {value:Number(n)/FORMULA_SCALE,n,d:BigInt(FORMULA_SCALE)};
  }
  let n:number,d=1;
  switch(metric){
    case 'avg':n=count(stat,'hits');d=count(stat,'atBats');break;
    case 'obp':n=count(stat,'hits')+count(stat,'baseOnBalls')+count(stat,'hitByPitch');d=count(stat,'atBats')+count(stat,'baseOnBalls')+count(stat,'hitByPitch')+count(stat,'sacFlies');break;
    case 'slg':n=count(stat,'totalBases');d=count(stat,'atBats');break;
    case 'ops':{const ab=count(stat,'atBats'),obpDen=ab+count(stat,'baseOnBalls')+count(stat,'hitByPitch')+count(stat,'sacFlies');n=(count(stat,'hits')+count(stat,'baseOnBalls')+count(stat,'hitByPitch'))*ab+count(stat,'totalBases')*obpDen;d=ab*obpDen;break;}
    case 'era':n=27*count(stat,'earnedRuns');d=outs(stat);break;
    case 'whip':n=3*(count(stat,'hits')+count(stat,'baseOnBalls'));d=outs(stat);break;
    case 'strikeoutsPer9Inn':n=27*count(stat,'strikeOuts');d=outs(stat);break;
    case 'inningsPitched':n=outs(stat);d=3;break;
    default:n=count(stat,metric);
  }
  if(!d||!Number.isSafeInteger(n)||!Number.isSafeInteger(d))throw new BaseballError('MLB data cannot support an exact rate calculation for this request. No list was published.');
  return {value:n/d,n:BigInt(n),d:BigInt(d)};
}
function compare(a:Ratio,b:Ratio):number {const difference=a.n*b.d-b.n*a.d;return difference<0n?-1:difference>0n?1:0;}
function publishedOPS(stat:Stat):Ratio|undefined{
  if(stat.ops===undefined||stat.ops===null)return undefined;
  if(typeof stat.ops!=='string'||!/^(?:\d+)?\.\d{3}$/.test(stat.ops)||Number(stat.ops)>5)throw new BaseballError('MLB returned an invalid published career OPS. No list was published.');
  return {value:Number(stat.ops),n:BigInt(stat.ops.replace('.','')),d:1000n};
}
function passesMinimum(stat:Stat,plan:QueryPlan):boolean{
  if(plan.minPlateAppearances!==undefined&&count(stat,'plateAppearances')<plan.minPlateAppearances)return false;
  if(plan.minInningsPitched!==undefined&&outs(stat)<plan.minInningsPitched*3)return false;
  return true;
}
function rateIsDefined(stat:Stat,metric:string):boolean{
  if(['avg','slg','ops'].includes(metric))return count(stat,'atBats')>0;
  if(metric==='obp')return count(stat,'atBats')+count(stat,'baseOnBalls')+count(stat,'hitByPitch')+count(stat,'sacFlies')>0;
  if(['era','whip','strikeoutsPer9Inn'].includes(metric))return outs(stat)>0;
  return true;
}
function annualTotal(rows:SourceRow[],plan:QueryPlan):Stat {
  const seasons=new Map<string,SourceRow[]>();
  for(const row of rows){
    const year=Number(row.season);if(!Number.isInteger(year))throw new BaseballError('MLB player-year data is missing a season.');
    if(!plan.career&&(year<plan.startYear||year>plan.endYear))continue;
    if(row.gameType&&row.gameType!=='R')throw new BaseballError('MLB player-year data includes an unexpected game type.');
    if(!row.stat)throw new BaseballError('MLB player-year data is missing statistics.');
    const group=seasons.get(String(year))??[];group.push(row);seasons.set(String(year),group);
  }
  const selected:Stat[]=[];
  for(const rowsForYear of seasons.values()){
    if(plan.teamId!==undefined){
      const stints=rowsForYear.filter(row=>row.team?.id===plan.teamId);
      if(stints.length>1)throw new BaseballError('MLB player-year data contains duplicate team totals.');
      selected.push(...stints.map(row=>row.stat!));continue;
    }
    const combined=rowsForYear.filter(row=>!row.team);
    if(combined.length>1)throw new BaseballError('MLB player-year data contains more than one combined total.');
    const picked=combined.length?combined:rowsForYear;
    if(!combined.length&&new Set(picked.map(x=>x.team?.id)).size!==picked.length)throw new BaseballError('MLB player-year data contains duplicate team totals.');
    selected.push(...picked.map(row=>row.stat!));
  }
  if(!selected.length)throw new BaseballError('A selected player could not be checked in MLB year-by-year data. No list was published.');
  const keys=plan.formula?.map(term=>term.metric)??(plan.career&&plan.metric==='ops'?['hits','atBats','baseOnBalls','totalBases','plateAppearances']:plan.metric==='avg'?['hits','atBats']:plan.metric==='obp'?['hits','baseOnBalls','hitByPitch','atBats','sacFlies']:plan.metric==='slg'?['totalBases','atBats']:plan.metric==='ops'?['hits','baseOnBalls','hitByPitch','atBats','sacFlies','totalBases']:plan.metric==='era'?['earnedRuns']:plan.metric==='whip'?['hits','baseOnBalls']:plan.metric==='strikeoutsPer9Inn'?['strikeOuts']:plan.metric==='inningsPitched'?[]:[plan.metric]);
  if(plan.minPlateAppearances!==undefined)keys.push('plateAppearances');
  const total:Stat={};for(const key of new Set(keys))total[key]=selected.reduce((sum,stat)=>sum+count(stat,key),0);
  if(['era','whip','strikeoutsPer9Inn','inningsPitched'].includes(plan.metric)||plan.minInningsPitched!==undefined)total.outs=selected.reduce((sum,stat)=>sum+outs(stat),0);
  return total;
}

export function getBuiltinCategories():Category[]{
  const [defaultCategory,...otherCategories]=builtinData as Category[];
  return structuredClone([defaultCategory, nonPlayoffWarData, free90ClubData, fwarData as Category, careerWarMinusHrData, ...otherCategories]);
}
export function getDirectory():DirectoryPlayer[]{return structuredClone(directoryData) as DirectoryPlayer[];}

export async function generateCategory(prompt:string,options?:{fetcher?:typeof fetch;now?:Date}):Promise<Category>{
  const now=options?.now??new Date();const plan=parseQuery(prompt,now.getUTCFullYear());
  if(!plan.career&&!plan.formula&&!options?.fetcher){
    const cached=(builtinData as Category[]).find(c=>c.query?.metric===plan.metric&&c.query?.group===plan.group&&c.query?.startYear===plan.startYear&&c.query?.endYear===plan.endYear&&plan.direction==='desc'&&plan.teamId===undefined&&plan.minInningsPitched===undefined&&plan.minPlateAppearances===undefined);
    if(cached)return structuredClone(cached);
  }
  const fetcher=options?.fetcher??fetch;const deadline=Date.now()+55000;
  const json=async(url:string,kind:'stats'|'people'='stats'):Promise<any>=>{
    const remaining=deadline-Date.now();if(remaining<=0)throw new BaseballError('MLB research took too long. Try again, or use a ready category.','SOURCE_TIMEOUT');
    try{
      const response=await fetcher(url,{signal:AbortSignal.timeout(Math.max(1,Math.min(30000,remaining))),headers:{Accept:'application/json'}});
      if(!response.ok)throw new BaseballError(`MLB statistics are unavailable (HTTP ${response.status}). Try again or use a ready category.`,'SOURCE_UNAVAILABLE');
      const body:any=await response.json();
      if(kind==='people'){
        if(!body||!Array.isArray(body.people)||!body.people[0])throw new BaseballError('MLB could not identify a player in the selected historical list.');
        return body.people[0];
      }
      if(!body||!Array.isArray(body.stats)||!body.stats[0]||!Array.isArray(body.stats[0].splits))throw new BaseballError('MLB returned an incomplete statistics response. No list was published.');
      return body.stats[0];
    }catch(error){
      if(error instanceof BaseballError||error instanceof QueryError)throw error;
      if(error instanceof Error&&['TimeoutError','AbortError'].includes(error.name))throw new BaseballError('MLB research took too long. Try again, or use a ready category.','SOURCE_TIMEOUT');
      throw new BaseballError('Could not read MLB statistics. Try again or use a ready category.','SOURCE_UNAVAILABLE');
    }
  };
  const params=new URLSearchParams({stats:plan.career?'career':'byDateRange',group:plan.group,sportIds:'1',gameType:'R',playerPool:'ALL',sortStat:plan.metric,limit:'10000',fields:FIELDS});
  if(!plan.career){params.set('startDate',`${plan.startYear}-01-01`);params.set('endDate',`${plan.endYear}-12-31`);}
  if(plan.teamId!==undefined)params.set('teamIds',String(plan.teamId));
  const urls:string[]=[];const all:SourceRow[]=[];
  const page=async(offset:number)=>{
    const pageParams=new URLSearchParams(params);pageParams.set('offset',String(offset));const url=API+'stats?'+pageParams.toString();
    const result=await json(url);
    if(!Number.isInteger(result.totalSplits)||result.totalSplits<0||result.totalSplits>50000)throw new BaseballError('MLB did not return a valid complete player count. No list was published.');
    if(result.type?.displayName&&result.type.displayName!==(plan.career?'career':'byDateRange'))throw new BaseballError('MLB returned a different statistical scope than requested.');
    return {url,result};
  };
  const first=await page(0);urls.push(first.url);all.push(...first.result.splits);
  const expected:number=first.result.totalSplits,pageSize=first.result.splits.length;
  if(!pageSize&&expected)throw new BaseballError('MLB pagination ended before all players were returned.');
  if(pageSize>expected)throw new BaseballError('MLB returned more player rows than its reported total.');
  const offsets:number[]=[];if(pageSize)for(let offset=pageSize;offset<expected;offset+=pageSize)offsets.push(offset);
  for(let start=0;start<offsets.length;start+=6){
    const batchOffsets=offsets.slice(start,start+6);const pages=await Promise.all(batchOffsets.map(offset=>page(offset)));
    pages.forEach(({url,result},i)=>{
      if(result.totalSplits!==expected)throw new BaseballError('MLB data changed during pagination. Try the request again.');
      if(result.splits.length!==Math.min(pageSize,expected-batchOffsets[i]))throw new BaseballError('MLB pagination ended before all players were returned.');
      urls.push(url);all.push(...result.splits);
    });
  }
  if(all.length!==expected)throw new BaseballError('MLB did not return its complete reported player pool.');
  const officialCareerOPS=Boolean(plan.career&&plan.metric==='ops');
  const seen=new Set<number>();const candidates:Candidate[]=[];let missingOPS=0;
  for(const row of all){
    const id=row.player?.id,name=row.player?.fullName;
    if(!Number.isInteger(id)||!id||!row.stat||!plan.career&&(typeof name!=='string'||!name.trim()||name.length>100))throw new BaseballError('MLB returned a player without a valid identity or statistics.');
    if(seen.has(id))throw new BaseballError('MLB returned duplicate player totals. No list was published.');seen.add(id);
    if(!passesMinimum(row.stat,plan))continue;
    if(officialCareerOPS){const value=publishedOPS(row.stat);if(value)candidates.push({row,ratio:value});else missingOPS++;}
    else if(rateIsDefined(row.stat,plan.metric))candidates.push({row,ratio:ratio(row.stat,plan.metric,plan.formula)});
  }
  if(plan.career&&plan.group==='hitting'&&[492568,121578,110284].some(id=>!seen.has(id)))throw new BaseballError('MLB career data is missing a checked historical coverage anchor. No all-time list was published.','HISTORICAL_COVERAGE_FAILED');
  if(candidates.length<10)throw new QueryError(`Only ${candidates.length} players qualify. Use a wider interval or a lower minimum; games need at least 10 players.`,'TOO_FEW_PLAYERS',422);
  const compareCandidates=(a:Candidate,b:Candidate)=>{const byValue=compare(a.ratio,b.ratio)*(plan.direction==='asc'?1:-1);if(byValue)return byValue;const an=validName(a.row.player!.fullName)?a.row.player!.fullName:'',bn=validName(b.row.player!.fullName)?b.row.player!.fullName:'';return an<bn?-1:an>bn?1:a.row.player!.id!-b.row.player!.id!;};
  candidates.sort(compareCandidates);
  const boundary=candidates[Math.min(499,candidates.length-1)].ratio;
  const unnamed=candidates.filter(candidate=>compare(candidate.ratio,boundary)*(plan.direction==='asc'?1:-1)<=0&&!validName(candidate.row.player?.fullName));
  await Promise.all(unnamed.map(async candidate=>{
    const url=API+`people/${candidate.row.player!.id}`;const person=await json(url,'people');
    if(person.id!==candidate.row.player!.id||typeof person.fullName!=='string'||!person.fullName.trim()||person.fullName.length>100)throw new BaseballError('MLB could not identify a selected historical player. No list was published.');
    candidate.row.player!.fullName=person.fullName;urls.push(url);
  }));
  if(unnamed.length)candidates.sort(compareCandidates);
  let rank=1;const entries:Entry[]=candidates.slice(0,500).map((candidate,i)=>{if(i>0&&compare(candidate.ratio,candidates[i-1].ratio)!==0)rank=i+1;return{playerId:String(candidate.row.player!.id),name:candidate.row.player!.fullName!,value:candidate.ratio.value,rank};});
  const samples=[0,Math.floor((entries.length-1)/2),entries.length-1];
  const checks=await Promise.all(samples.map(async index=>{
    const entry=entries[index];const url=API+`people/${entry.playerId}/stats?`+new URLSearchParams({stats:'yearByYear',group:plan.group,sportIds:'1',gameType:'R'}).toString();
    const result=await json(url);const total=annualTotal(result.splits,plan);
    const aggregate=candidates[index].row.stat!;
    if(officialCareerOPS){
      const keys=['hits','atBats','baseOnBalls','totalBases','plateAppearances'];
      if(keys.some(key=>count(total,key)!==count(aggregate,key)))throw new BaseballError(`MLB aggregate and annual totals disagree for ${entry.name}. No list was published.`);
      const careerURL=API+`people/${entry.playerId}/stats?`+new URLSearchParams({stats:'career',group:plan.group,sportIds:'1',gameType:'R'}).toString();
      const career=await json(careerURL);const combined:SourceRow[]=career.splits.filter((row:SourceRow)=>!row.team);
      const direct:SourceRow|undefined=combined.length===1?combined[0]:career.splits.length===1?career.splits[0]:undefined;
      const directValue=direct?.stat?publishedOPS(direct.stat):undefined;
      if(!direct?.stat||!directValue||compare(directValue,candidates[index].ratio)!==0||keys.some(key=>count(direct.stat!,key)!==count(aggregate,key)))throw new BaseballError(`MLB career sources disagree for ${entry.name}. No list was published.`);
      return {urls:[url,careerURL],name:entry.name,value:entry.value};
    }
    if(plan.formula?.some(term=>count(total,term.metric)!==count(aggregate,term.metric)))throw new BaseballError('MLB aggregate and annual formula components disagree. No list was published.');
    const checked=ratio(total,plan.metric,plan.formula);
    if(compare(checked,candidates[index].ratio)!==0||plan.minPlateAppearances!==undefined&&count(total,'plateAppearances')!==count(aggregate,'plateAppearances')||plan.minInningsPitched!==undefined&&outs(total)!==outs(aggregate))throw new BaseballError('MLB aggregate and annual data disagree. No list was published.');
    return{urls:[url],name:entry.name,value:entry.value};
  }));
  if(!plan.formula)urls.push(...checks.flatMap(x=>x.urls));
  const validationSummary=plan.formula?`${checks.length} sampled players matched independent MLB year-by-year totals for each formula component and any playing-time minimum. Combined seasonal rows are counted once.`:officialCareerOPS?`${checks.length} sampled players matched published per-player career OPS and independent annual PA, H, AB, BB and TB totals: ${checks.map(x=>x.name).join(', ')}. Combined seasonal rows are counted once.`:`${checks.length} sampled players matched an independent sum of MLB year-by-year rows: ${checks.map(x=>x.name).join(', ')}. Combined seasonal rows are counted once.`;
  const formulaMethod='Rankings use exact decimal arithmetic on the published counts. Equal values share a competition rank.';
  const notes=[`Complete source pool: ${all.length} unique MLB players; ${candidates.length} meet the stated minimum and have a defined statistic.`,validationSummary,'Validation checks two official MLB API paths.',plan.formula?formulaMethod:officialCareerOPS?'All-time OPS uses MLB-published career values and source-precision ties. Missing historical HBP or sacrifice-fly counts are not invented as zero, and OPS is not reconstructed from incomplete fields.':'Rates are computed from underlying totals and ranked before display rounding. Zero-denominator rates are undefined and excluded. Equal values share a competition rank.'];
  if(officialCareerOPS)notes.push(`${missingOPS} players meet the PA minimum but have no recorded OPS; they are excluded. All-time means official MLB records, including MLB-recognized Negro Leagues; historical records can be revised as additional data is recovered.`);
  if(candidates.length>500&&compare(candidates[499].ratio,candidates[500].ratio)===0)notes.push('The fixed 500-row boundary splits a statistical tie. Boundary ties use player name, then MLB ID; some equal-value players are outside this list.');
  if(entries.length<500)notes.push(`This scope has only ${entries.length} eligible players. The list is not padded to 500.`);
  return{id:`mlb-${crypto.randomUUID()}`,title:plan.title,description:plan.description,entries,source:{label:'Official MLB Stats API',urls,asOf:now.toISOString()},validation:{status:'verified',checkedPlayers:checks.length,notes},query:{...plan}};
}
