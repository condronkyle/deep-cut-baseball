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
