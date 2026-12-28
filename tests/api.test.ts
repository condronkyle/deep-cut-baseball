import test from 'node:test';
import assert from 'node:assert/strict';
import {handleApi} from '../lib/api.ts';
import {researchCachePrefix} from '../lib/baseball.ts';
import {createGame} from '../lib/game.ts';
import {insertGame,saveCategory} from '../lib/store.ts';
import {testDatabase} from './sqlite.ts';
import type {Category} from '../lib/types.ts';
const category:Category={id:'fixture',title:'Fixture hits',description:'API test',entries:Array.from({length:12},(_,i)=>({playerId:String(i+1),name:`Ballplayer ${i+1}`,value:120-i,rank:i+1})),source:{label:'Fixture',urls:[],asOf:'2026-12-24'},validation:{status:'test',checkedPlayers:0,notes:[]}};
const deps={categories:[category],directory:category.entries.map(x=>({id:x.playerId,name:x.name}))};
async function req(db:D1Database,path:string,body?:unknown,token?:string,extra:Record<string,string>={}){
  const r=await handleApi(new Request('https://game.test/api'+path,{method:body===undefined?'GET':'POST',headers:{...(body===undefined?{}:{'content-type':'application/json'}),...(token?{authorization:`Bearer ${token}`} :{}),...extra},body:body===undefined?undefined:JSON.stringify(body)}),db,deps);
  return {status:r.status,data:await r.json() as any,headers:r.headers};
}
test('a retired MLB category stays in its existing room and is excluded from the Retrosheet cache and new rooms', async () => {
  const { db, close } = testDatabase();
  try {
    const prompt = 'Most home runs in 2026';
    const legacy = { ...category, id: 'mlb-legacy', source: { ...category.source, label: 'Official MLB Stats API' } };
    const token = crypto.randomUUID();
    await saveCategory(db, legacy, prompt.toLowerCase());
    await insertGame(db, createGame({ id: 'legacy-room', category: legacy, name: 'Host', capacity: 2, token }));

    const archivedRoom = await req(db, '/games/legacy-room', undefined, token);
    assert.equal(archivedRoom.status, 200);
    assert.equal(archivedRoom.data.game.category.title, legacy.title);
    assert.equal(archivedRoom.data.game.category.id, 'room-legacy-room');
    assert.equal(archivedRoom.data.game.answers, undefined);
    assert.equal((await req(db, '/games', { categoryId: legacy.id, name: 'Host', capacity: 2 })).status, 404);

    const live = await req(db, '/lists/generate', { prompt });
    assert.equal(live.status, 200);
    assert.equal(live.data.category.source.label, 'Retrosheet');
    assert.equal(live.data.category.entries, undefined);
    assert.equal(live.data.cached, undefined);
    const cached = await req(db, '/lists/generate', { prompt });
    assert.equal(cached.data.cached, true);
    assert.equal(cached.data.category.id, live.data.category.id);
    assert.equal((await req(db, '/games', { categoryId: live.data.category.id, name: 'Host', capacity: 2 })).status, 201);
  } finally { close(); }
});
test('two clients share turns while private answers and seat tokens stay hidden',async()=>{
  const {db,close}=testDatabase();try{
    const created=await req(db,'/games',{categoryId:'fixture',name:'Kyle',capacity:2,scoringLimit:10});
    assert.equal(created.status,201);assert(created.data.token);
    const id=created.data.game.id,host=created.data.token;
    assert.equal(JSON.stringify(created.data.game).includes('Ballplayer 1'),false);
    const joined=await req(db,`/games/${id}/join`,{name:'Friend',requestId:crypto.randomUUID()});
    assert.equal(joined.status,200);
    const start=await req(db,`/games/${id}/actions`,{type:'start',requestId:crypto.randomUUID(),expectedRevision:1},host);
    assert.equal(start.status,200);
    const wrong=await req(db,`/games/${id}/actions`,{type:'guess',guess:'2',expectedRevision:2,requestId:crypto.randomUUID()},joined.data.token);
    assert.equal(wrong.status,409);
    const action={type:'guess',guess:'1',expectedRevision:2,requestId:crypto.randomUUID()};
    const one=await req(db,`/games/${id}/actions`,action,host);
    assert.equal(one.data.game.players[0].score,1);
    const retry=await req(db,`/games/${id}/actions`,action,host);
    assert.equal(retry.data.game.revision,3);
    const spectator=await req(db,`/games/${id}`);
    assert.equal(spectator.data.game.guesses.length,1);assert.equal(spectator.data.you,null);
    assert(!JSON.stringify(spectator.data).includes(host));assert(!JSON.stringify(spectator.data).includes(joined.data.token));
    assert.equal(spectator.data.game.category.entries,undefined);assert.equal(spectator.data.game.answers,undefined);
    assert.equal(spectator.headers.get('cache-control'),'no-store');
  }finally{close();}
});
test('simultaneous guesses at one revision accept exactly one score change',async()=>{
  const {db,close}=testDatabase();try{
    const c=await req(db,'/games',{categoryId:'fixture',name:'Kyle',capacity:2,scoringLimit:10});const id=c.data.game.id,t=c.data.token;
    await req(db,`/games/${id}/actions`,{type:'add-local',name:'Friend',requestId:crypto.randomUUID(),expectedRevision:0},t);
    await req(db,`/games/${id}/actions`,{type:'start',requestId:crypto.randomUUID(),expectedRevision:1},t);
    const turns=await Promise.all([1,2].map(i=>req(db,`/games/${id}/actions`,{type:'guess',guess:String(i),requestId:crypto.randomUUID(),expectedRevision:2},t)));
    assert.deepEqual(turns.map(x=>x.status).sort(),[200,409]);
    const read=await req(db,`/games/${id}`,undefined,t);assert.equal(read.data.game.guesses.length,1);assert.equal(read.data.game.revision,3);
  }finally{close();}
});
test('simultaneous room joins never exceed capacity',async()=>{
  const {db,close}=testDatabase();try{
    const c=await req(db,'/games',{categoryId:'fixture',name:'Kyle',capacity:2,scoringLimit:10});
    const joins=await Promise.all(['One','Two','Three'].map(name=>req(db,`/games/${c.data.game.id}/join`,{name,requestId:crypto.randomUUID()})));
    assert.equal(joins.filter(x=>x.status===200).length,1);
    const read=await req(db,`/games/${c.data.game.id}`);assert.equal(read.data.game.players.length,2);
  }finally{close();}
});
test('untrusted actions and cross-origin writes fail without leaking state',async()=>{
  const {db,close}=testDatabase();try{
    assert.equal((await req(db,'/games',{categoryId:'fixture',name:'Kyle',capacity:5})).status,400);
    assert.equal((await req(db,'/games',{categoryId:'fixture',name:'Kyle',capacity:2},{ } as any,{origin:'https://evil.test'})).status,403);
    assert.equal((await req(db,'/games/missing')).status,404);
    assert.equal((await req(db,'/players?q=Ballplayer')).data.players[0].rank,undefined);
    const c=await req(db,'/games',{categoryId:'fixture',name:'Kyle',capacity:2,scoringLimit:10});
    assert.equal((await req(db,`/games/${c.data.game.id}/actions`,{type:'start',requestId:crypto.randomUUID(),expectedRevision:0},'wrong')).status,401);
  }finally{close();}
});
test('an active custom room does not expose a reusable list ID',async()=>{
  const {db,close}=testDatabase();try{
    const id='import-private-list';
    await saveCategory(db,{...category,id,source:{...category.source,label:'User-supplied CSV'}});
    const c=await req(db,'/games',{categoryId:id,name:'Kyle',capacity:2,scoringLimit:10});
    const publicRead=await req(db,`/games/${c.data.game.id}`);
    assert.notEqual(publicRead.data.game.category.id,id);
    const clone=await req(db,'/games',{categoryId:publicRead.data.game.category.id,name:'Cheater',capacity:2,scoringLimit:10});
    assert.equal(clone.status,404);
    const ended=await req(db,`/games/${c.data.game.id}/actions`,{type:'end',expectedRevision:0,requestId:crypto.randomUUID()},c.data.token);
    assert.equal(ended.data.game.category.id,id);
    assert.equal(ended.data.game.answers.length,12);
  }finally{close();}
});
test('guess identity lookup cannot bypass seat and turn authorization',async()=>{
  const {db,close}=testDatabase();try{
    const imported={...category,id:'import-historic',source:{...category.source,label:'User-supplied CSV'},entries:category.entries.map((e,i)=>({...e,playerId:String(900000+i)}))};
    await saveCategory(db,imported);
    const c=await req(db,'/games',{categoryId:imported.id,name:'Kyle',capacity:2,scoringLimit:10});
    const guesses=await Promise.all(['900000','999999'].map(guess=>req(db,`/games/${c.data.game.id}/actions`,{type:'guess',guess,expectedRevision:0,requestId:crypto.randomUUID()},'invalid')));
    assert.deepEqual(guesses.map(r=>r.status),[401,401]);
  }finally{close();}
});

test('cached research is checked against current scope rules before reuse',async()=>{
  const {db,close}=testDatabase();try{
    await saveCategory(db,{...category,id:'old-historical-cache'},'most hits from 1920 to 1948');
    const rejected=await req(db,'/lists/generate',{prompt:'Most hits from 1920 to 1948'});
    assert.equal(rejected.status,422);
    assert.equal(rejected.data.code,'RETROSHEET_SCOPE_UNAVAILABLE');
    const current={...category,id:'retrosheet-valid-modern-cache',source:{...category.source,label:'Retrosheet'}};
    await saveCategory(db,current,researchCachePrefix+'most hits since 2000');
    const valid=await req(db,'/lists/generate',{prompt:'Most hits since 2000'});
    assert.equal(valid.status,200);
    assert.equal(valid.data.cached,true);
    assert.equal(valid.data.category.id,current.id);
  }finally{close();}
});

test('the neutral player search makes historical namesakes selectable',async()=>{
  const {db,close}=testDatabase();try{
    const historic:Category={...category,id:'historical-namesakes',entries:category.entries.map((entry,i)=>i?entry:{...entry,playerId:'115386',name:'Billy Hamilton'})};
    async function invoke(path:string,body?:unknown,seatToken?:string){
      const response=await handleApi(new Request('https://game.test/api'+path,{method:body?'POST':'GET',headers:{...(body?{'content-type':'application/json'}:{}),...(seatToken?{authorization:`Bearer ${seatToken}`}:{})},body:body?JSON.stringify(body):undefined}),db,{categories:[historic]});
      return {status:response.status,data:await response.json() as any};
    }
    const found=await invoke('/players?q=Billy%20Hamilton');
    assert(found.data.players.some((player:any)=>player.id==='115386'),'Historical Billy Hamilton is missing');
    assert(found.data.players.some((player:any)=>player.id==='571740'),'Modern Billy Hamilton is missing');
    assert.equal(found.data.players.find((player:any)=>player.id==='115386').birthYear,1866);
    assert.equal(found.data.players.find((player:any)=>player.id==='571740').birthYear,1990);
    assert(found.data.players.every((player:any)=>player.rank===undefined&&player.value===undefined));
    const created=await invoke('/games',{categoryId:historic.id,name:'Host',capacity:2,scoringLimit:10});
    const id=created.data.game.id,token=created.data.token;
    await invoke(`/games/${id}/actions`,{type:'add-local',name:'Friend',expectedRevision:0,requestId:crypto.randomUUID()},token);
    await invoke(`/games/${id}/actions`,{type:'start',expectedRevision:1,requestId:crypto.randomUUID()},token);
    const guessed=await invoke(`/games/${id}/actions`,{type:'guess',guess:'115386',expectedRevision:2,requestId:crypto.randomUUID()},token);
    assert.equal(guessed.status,200);
    assert.equal(guessed.data.result.guessedId,'115386');
    assert.equal(guessed.data.result.points,1);
  }finally{close();}
});

test('room polling does not load unrelated list or player data',async()=>{
  const {db,close}=testDatabase();try{
    const created=await req(db,'/games',{categoryId:category.id,name:'Host',capacity:2});
    const unused={get categories():Category[]{throw new Error('Room polling loaded lists');},get directory():never{throw new Error('Room polling loaded the player directory');}};
    const response=await handleApi(new Request(`https://game.test/api/games/${created.data.game.id}`),db,unused);
    assert.equal(response.status,200);
  }finally{close();}
});

test('an exact player name is selectable ahead of broad substring matches',async()=>{
  const {db,close}=testDatabase();try{
    const directory=[...Array.from({length:25},(_,i)=>({id:String(i+10),name:`Player ${i} Smith`})),{id:'999',name:'Smith'}];
    const response=await handleApi(new Request('https://game.test/api/players?q=Smith'),db,{directory});
    const body=await response.json() as any;
    assert.equal(body.players[0].id,'999');
  }finally{close();}
});

test('player-season guesses match by stable player identity and season', async () => {
  const {db,close}=testDatabase();
  try {
    const seasonList:Category = { ...category, id:'fixture-seasons', guessFormat:'player-season', entries:[
      {playerId:'42',name:'Billy Hamilton',season:1894,rank:1,value:8.5},
      {playerId:'42',name:'Billy Hamilton',season:1890,rank:2,value:8.0},
      ...category.entries.slice(2).map(e=>({...e,season:2000})),
    ]};
    const directory=[...deps.directory,{id:'42',name:'Billy Hamilton',birthYear:1866},{id:'43',name:'Billy Hamilton',birthYear:1990}];
    const invoke = async (path:string, body?:unknown, token?:string) => {
      const response=await handleApi(new Request('https://game.test/api'+path,{method:body?'POST':'GET',headers:{...(body?{'content-type':'application/json'}:{}),...(token?{authorization:'Bearer '+token}:{})},body:body?JSON.stringify(body):undefined}),db,{categories:[seasonList],directory});
      return {status:response.status,data:await response.json() as any};
    };
    const room=await invoke('/games',{categoryId:seasonList.id,name:'Host',capacity:2});
    const {game,token}=room.data;
    assert.equal(game.category.guessFormat,'player-season');
    const action=(type:string,revision:number,extra:object={})=>invoke('/games/'+game.id+'/actions',{type,expectedRevision:revision,requestId:crypto.randomUUID(),...extra},token);
    await action('add-local',0,{name:'Guest'});
    await action('start',1);
    const guess=(value:string,revision:number,seat:number)=>action('guess',revision,{guess:value,playerId:'player-'+seat});
    assert.equal((await guess('Billy Hamilton',2,1)).data.code,'season_required');
    assert.equal((await guess('Billy Hamilton 1894',2,1)).data.code,'ambiguous_player');
    const first=await guess('42 1894',2,1);
    assert.equal(first.status,200);
    assert.equal(first.data.result.name,'Billy Hamilton 1894');
    assert.equal(first.data.result.points,1);
    const second=await guess('42 1890',3,2);
    assert.equal(second.data.result.points,2);
    assert.notEqual(second.data.result.guessedId,first.data.result.guessedId);
    assert.equal((await guess('42 1894',4,1)).data.code,'duplicate_guess');
    const wrongSeason=await guess('42 1895',4,1);
    assert.equal(wrongSeason.data.result.strike,true);
    assert.equal(wrongSeason.data.result.rank,null);
    assert.equal(wrongSeason.data.game.answers,undefined);
    assert.equal(wrongSeason.data.game.category.entries,undefined);
    const neutral=await invoke('/players?q=Billy%20Hamilton');
    assert.deepEqual(neutral.data.players.map((p:any)=>p.id).sort(),['42','43']);
    assert(neutral.data.players.every((p:any)=>p.season===undefined&&p.rank===undefined));
    const completed=await action('end',5);
    assert.equal(completed.data.game.answers[0].season,1894);
  } finally {close();}
});

test('every player-season on the ready bWAR list is playable in a complete game', async () => {
  const {db,close}=testDatabase();
  try {
    const invoke = async (path:string, body?:unknown, token?:string, ip='192.0.2.1') => {
      const headers = {
        'cf-connecting-ip': ip,
        ...(body ? {'content-type':'application/json'} : {}),
        ...(token ? {authorization:'Bearer '+token} : {}),
      };
      const request = new Request('https://game.test/api'+path, {
        method: body ? 'POST' : 'GET',
        headers,
        body: body ? JSON.stringify(body) : undefined,
      });
      const response = await handleApi(request, db);
      return {status:response.status,data:await response.json() as any};
    };
    const {getBuiltinCategories}=await import('../lib/baseball.ts');
    const category=getBuiltinCategories().find(list=>list.guessFormat==='player-season')!;
    const catalog=await invoke('/catalog');
    const catalogList=catalog.data.categories.find((list:any)=>list.id===category.id);
    assert.equal(catalogList.count,500);
    assert.equal(catalogList.entries,undefined);
    const {data:created}=await invoke('/games',{categoryId:category.id,name:'Host',capacity:2,scoringLimit:500});
    const path='/games/'+created.game.id+'/actions';
    const action = (type:string, revision:number, extra:object={}) => {
      // Keep this simulated 500-turn game below the per-IP rate limit.
      const ip = '192.0.2.' + (Math.floor(revision / 100) + 1);
      const body = {type, expectedRevision:revision, requestId:crypto.randomUUID(), ...extra};
      return invoke(path, body, created.token, ip);
    };
    await action('add-local',0,{name:'Guest'});
    let result=await action('start',1);
    const scores=[0,0];
    for(const [i,entry] of category.entries.entries()){
      const player=i%2;
      const guess=entry.playerId+' '+entry.season;
      result=await action('guess',result.data.game.revision,{guess,playerId:'player-'+(player+1)});
      assert.equal(result.status,200,`Guess at entry ${i + 1} returned ${result.data.code ?? 'an unexpected response'}.`);
      assert.equal(result.data.result.name,entry.name+' '+entry.season);
      assert.equal(result.data.result.points,entry.rank);
      assert.equal(result.data.result.strike,false);
      const lastGuess=i===category.entries.length-1;
      assert.equal(result.data.game.status,lastGuess?'finished':'playing');
      if(!lastGuess) assert.equal(result.data.game.answers,undefined);
      scores[player]+=entry.rank;
    }
    assert.deepEqual(result.data.game.players.map((player:any)=>player.score),scores);
    assert.deepEqual(result.data.game.answers,category.entries);
  }finally{close();}
});
