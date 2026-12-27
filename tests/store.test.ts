import test from 'node:test';
import assert from 'node:assert/strict';
import {testDatabase} from './sqlite.ts';
import {insertGame,readGame,saveGame,saveCategory,readCategory,consumeLimit} from '../lib/store.ts';
import type {PrivateGame,Category} from '../lib/types.ts';
const category:Category={id:'test',title:'Hits',description:'Test list',entries:[],source:{label:'Test',urls:[],asOf:'2026-12-24'},validation:{status:'test',checkedPlayers:0,notes:[]}};
const state={id:'room',revision:0,status:'lobby',category,players:[],seats:[],requests:[],currentPlayerId:null,hostPlayerId:'host',capacity:2,scoringLimit:100,strikeLimit:3,guesses:[],winnerIds:[],createdAt:'2026-12-24'} as PrivateGame;
test('a stale game write cannot replace a concurrent accepted turn',async()=>{
  const {db,close}=testDatabase();try{
    await insertGame(db,state);
    const first=await readGame(db,'room');const second=await readGame(db,'room');
    assert(first&&second);
    assert.equal(await saveGame(db,first,{...first,revision:1,status:'playing'}),true);
    assert.equal(await saveGame(db,second,{...second,revision:1,status:'finished'}),false);
    assert.equal((await readGame(db,'room'))?.status,'playing');
  }finally{close();}
});
test('immutable category IDs cannot overwrite an existing list',async()=>{
  const {db,close}=testDatabase();try{
    await saveCategory(db,category,'hits since 2000');
    await saveCategory(db,{...category,title:'Changed'},'other');
    assert.equal((await readCategory(db,'test'))?.title,'Hits');
  }finally{close();}
});
test('rate limit counts are atomic and reset in a new time window',async()=>{
  const {db,close}=testDatabase();try{
    assert.equal(await consumeLimit(db,'ip',2,60,100),true);
    assert.equal(await consumeLimit(db,'ip',2,60,101),true);
    assert.equal(await consumeLimit(db,'ip',2,60,102),false);
    assert.equal(await consumeLimit(db,'ip',2,60,180),true);
  }finally{close();}
});
