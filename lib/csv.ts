import type {Category,DirectoryPlayer,Entry} from './types.ts';

export class CsvError extends Error {
  code='INVALID_CSV';status=400;
  constructor(message:string){super(message);this.name='CsvError';}
}
function normalize(value:string):string{return value.normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]/g,'');}
function safeText(value:string,label:string,max:number):string {
  const v=value.trim();
  if(!v||v.length>max||/[\u0000-\u001f\u007f]/.test(v)||/^[=+@-]/.test(v))throw new CsvError(`${label} must be plain text with 1–${max} characters.`);
  return v;
}
function parseCsv(csv:string):string[][]{
  if(typeof csv!=='string'||csv.length>200000)throw new CsvError('The CSV must be at most 200 KB.');
  const text=csv.replace(/^\ufeff/,'');const rows:string[][]=[];let row:string[]=[],field='',quoted=false,closed=false;
  const finishField=()=>{row.push(field);field='';closed=false;};
  const finishRow=()=>{finishField();if(row.some(x=>x.trim()))rows.push(row);row=[];};
  for(let i=0;i<text.length;i++){
    const c=text[i];
    if(quoted){if(c==='"'){if(text[i+1]==='"'){field+='"';i++;}else{quoted=false;closed=true;}}else field+=c;continue;}
    if(c==='"'){if(field!==''||closed)throw new CsvError('A quote must start an empty CSV field.');quoted=true;continue;}
    if(c===','){finishField();continue;}
    if(c==='\r'||c==='\n'){if(c==='\r'&&text[i+1]==='\n')i++;finishRow();continue;}
    if(closed){if(c===' '||c==='\t')continue;throw new CsvError('Only a comma or line break can follow a closing quote.');}
    field+=c;
  }
  if(quoted)throw new CsvError('The CSV has an unclosed quoted field.');
  if(field||row.length||closed)finishRow();
  if(rows.length<2)throw new CsvError('The CSV must have a header and player rows.');
  const width=rows[0].length;if(rows.some(x=>x.length!==width))throw new CsvError('Every CSV row must have the same number of columns.');
  return rows;
}
function numberCell(value:string,label:string):number {
  if(!/^-?(?:\d+(?:\.\d*)?|\.\d+)$/.test(value.trim()))throw new CsvError(`${label} must be a finite number.`);
  const n=Number(value);if(!Number.isFinite(n))throw new CsvError(`${label} must be a finite number.`);return n;
}

export function importCategory(title:string,csv:string,directory:DirectoryPlayer[]):Category{
  const name=safeText(title,'Title',100);const table=parseCsv(csv);
  const headers=table.shift()!.map(x=>safeText(x,'Column header',80).toLowerCase().replace(/[\s-]+/g,'_'));
  if(new Set(headers).size!==headers.length)throw new CsvError('Column headers must be unique.');
  const playerColumn=headers.findIndex(x=>['player','name','player_name'].includes(x));
  const rankColumn=headers.findIndex(x=>['rank','ranking'].includes(x));
  const idColumn=headers.findIndex(x=>['mlb_player_id','player_id','mlbid','mlb_id'].includes(x));
  const valueColumns=headers.flatMap((x,i)=>['value','stat','stat_value','total','home_runs','home_runs_2000_2026'].includes(x)?[i]:[]);
  if(playerColumn<0||valueColumns.length>1||rankColumn<0&&valueColumns.length===0)throw new CsvError('Use a player column and one value or rank column. Optional MLB IDs use mlb_player_id.');
  const valueColumn=valueColumns[0]??-1;
  if(table.length<10||table.length>500)throw new CsvError('Supply 10–500 player rows.');
  const ids=new Map(directory.map(x=>[x.id,x]));const names=new Map<string,DirectoryPlayer[]>();
  for(const p of directory)for(const alias of [p.name,...(p.aliases??[])]){const key=normalize(alias);const found=names.get(key)??[];if(!found.some(x=>x.id===p.id))found.push(p);names.set(key,found);}
  const usedIds=new Set<string>(),usedNames=new Map<string,boolean>();const ranks:number[]=[],values:number[]=[];let unverifiedIdentities=0;
  const entries:Entry[]=table.map((cells,i)=>{
    const supplied=safeText(cells[playerColumn],`Player on row ${i+2}`,100);const key=normalize(supplied);
    if(!key)throw new CsvError(`Player on row ${i+2} has no letters or numbers.`);
    const candidates=names.get(key)??[];let player:DirectoryPlayer|undefined;
    let suppliedId=idColumn>=0?cells[idColumn].trim():'';const explicitId=Boolean(suppliedId);
    if(suppliedId){
      const retroid=headers[idColumn]==='player_id'&&/^retro:[a-z][a-z0-9]{7}$/i.test(suppliedId);
      if(retroid){
        suppliedId=suppliedId.toLowerCase();player=ids.get(suppliedId);
        if(!player)throw new CsvError(`Retrosheet player ID on row ${i+2} is not in the player directory.`);
      }else{
        if(!/^\d+$/.test(suppliedId)||!Number.isSafeInteger(Number(suppliedId))||Number(suppliedId)<=0)throw new CsvError(`MLB player ID on row ${i+2} must be a positive whole number.`);
        suppliedId=String(Number(suppliedId));player=ids.get(suppliedId);
      }
      if(player&&![player.name,...(player.aliases??[])].some(x=>normalize(x)===key))throw new CsvError(`Player name and ${retroid?'Retrosheet':'MLB'} ID do not match on row ${i+2}.`);
    }else{
      if(candidates.length>1)throw new CsvError(`“${supplied}” matches more than one MLB player. Add mlb_player_id.`);
      player=candidates[0];
    }
    if(!player)unverifiedIdentities++;
    const playerId=player?.id??(suppliedId||`custom:${key}`);
    if(usedIds.has(playerId)||usedNames.has(key)&&!(explicitId&&usedNames.get(key)))throw new CsvError(`Duplicate or ambiguous player on row ${i+2}: ${supplied}. Distinct players with the same name need explicit distinct MLB IDs.`);
    usedIds.add(playerId);usedNames.set(key,explicitId);
    const rank=rankColumn>=0?numberCell(cells[rankColumn],`Rank on row ${i+2}`):i+1;
    if(!Number.isInteger(rank)||rank<1||rank>500)throw new CsvError(`Rank on row ${i+2} must be a whole number from 1 to 500.`);
    ranks.push(rank);
    const value=valueColumn>=0?numberCell(cells[valueColumn],`Value on row ${i+2}`):rank;values.push(value);
    return {playerId,name:player?.name??supplied,value,rank,...(player?.aliases?.length?{aliases:player.aliases}:{})};
  });
  if(rankColumn>=0&&(ranks[0]!==1||ranks.some((x,i)=>i>0&&x<ranks[i-1])))throw new CsvError('Ranks must start at 1 and stay in increasing order; ties are allowed.');
  if(valueColumn<0&&ranks.some((rank,i)=>i>0&&rank!==ranks[i-1]&&rank!==i+1))throw new CsvError('Rank-only lists must use competition ranks without arbitrary gaps: 1, 2, 3, or 1, 1, 3 for a tie.');
  if(valueColumn>=0){
    const rising=values.every((x,i)=>i===0||x>=values[i-1]);const falling=values.every((x,i)=>i===0||x<=values[i-1]);
    if(!rising&&!falling)throw new CsvError('Values must be sorted from highest to lowest or lowest to highest.');
    let rank=1;for(let i=0;i<entries.length;i++){if(i>0&&values[i]!==values[i-1])rank=i+1;entries[i].rank=rank;}
  }
  const notes=['User-supplied list. The source statistics were not independently verified.','Player identity matches use the MLB directory where available; unmatched names use custom IDs.'];
  if(unverifiedIdentities)notes.push(`${unverifiedIdentities} supplied player identities are unverified because they are outside the modern MLB directory. Supplied numeric IDs are preserved.`);
  if(valueColumn<0)notes.push('Rank-only import. The displayed value is the supplied rank, not a statistical total.');
  else notes.push('Equal supplied values share a competition rank. File order is preserved.');
  return {id:`import-${crypto.randomUUID()}`,title:name,description:`User-supplied ${entries.length}-player list. ${valueColumn<0?'Rank-only import; values shown are supplied ranks.':'Ranking follows the supplied value order.'}`,entries,source:{label:'User-supplied CSV',urls:[],asOf:new Date().toISOString()},validation:{status:'user-supplied',checkedPlayers:0,notes}};
}
