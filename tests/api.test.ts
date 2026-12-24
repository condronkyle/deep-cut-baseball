import test from 'node:test';
import assert from 'node:assert/strict';
import {handleApi} from '../lib/api.ts';
import {testDatabase} from './sqlite.ts';
import type {Category} from '../lib/types.ts';
const category:Category={id:'fixture',title:'Fixture hits',description:'API test',entries:Array.from({length:12},(_,i)=>({playerId:String(i+1),name:`Ballplayer ${i+1}`,value:120-i,rank:i+1})),source:{label:'Fixture',urls:[],asOf:'2026-12-24'},validation:{status:'test',checkedPlayers:0,notes:[]}};
const deps={categories:[category],directory:category.entries.map(x=>({id:x.playerId,name:x.name}))};
async function req(db:D1Database,path:string,body?:unknown,token?:string,extra:Record<string,string>={}){
  const r=await handleApi(new Request('https://game.test/api'+path,{method:body===undefined?'GET':'POST',headers:{...(body===undefined?{}:{'content-type':'application/json'}),...(token?{authorization:`Bearer ${token}`} :{}),...extra},body:body===undefined?undefined:JSON.stringify(body)}),db,deps);
  return {status:r.status,data:await r.json() as any,headers:r.headers};
}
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
    const {saveCategory}=await import('../lib/store.ts');
    await saveCategory(db,{...category,id:'private-import-list'});
    const c=await req(db,'/games',{categoryId:'private-import-list',name:'Kyle',capacity:2,scoringLimit:10});
    const publicRead=await req(db,`/games/${c.data.game.id}`);
    assert.notEqual(publicRead.data.game.category.id,'private-import-list');
    const clone=await req(db,'/games',{categoryId:publicRead.data.game.category.id,name:'Cheater',capacity:2,scoringLimit:10});
    assert.equal(clone.status,404);
    const ended=await req(db,`/games/${c.data.game.id}/actions`,{type:'end',expectedRevision:0,requestId:crypto.randomUUID()},c.data.token);
    assert.equal(ended.data.game.category.id,'private-import-list');
    assert.equal(ended.data.game.answers.length,12);
  }finally{close();}
});
test('guess identity lookup cannot bypass seat and turn authorization',async()=>{
  const {db,close}=testDatabase();try{
    const {saveCategory}=await import('../lib/store.ts');
    const imported={...category,id:'historic',entries:category.entries.map((e,i)=>({...e,playerId:String(900000+i)}))};
    await saveCategory(db,imported);
    const c=await req(db,'/games',{categoryId:'historic',name:'Kyle',capacity:2,scoringLimit:10});
    const guesses=await Promise.all(['900000','999999'].map(guess=>req(db,`/games/${c.data.game.id}/actions`,{type:'guess',guess,expectedRevision:0,requestId:crypto.randomUUID()},'invalid')));
    assert.deepEqual(guesses.map(r=>r.status),[401,401]);
  }finally{close();}
});

test('cached research is checked against current scope rules before reuse',async()=>{
  const {db,close}=testDatabase();try{
    const {saveCategory}=await import('../lib/store.ts');
    await saveCategory(db,{...category,id:'old-historical-cache'},'most hits from 1920 to 1948');
    const rejected=await req(db,'/lists/generate',{prompt:'Most hits from 1920 to 1948'});
    assert.equal(rejected.status,422);
    assert.equal(rejected.data.code,'HISTORICAL_RANGE_UNAVAILABLE');
    await saveCategory(db,{...category,id:'valid-modern-cache'},'most hits since 2000');
    const valid=await req(db,'/lists/generate',{prompt:'Most hits since 2000'});
    assert.equal(valid.status,200);
    assert.equal(valid.data.cached,true);
    assert.equal(valid.data.category.id,'valid-modern-cache');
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
