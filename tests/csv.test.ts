import test from 'node:test';
import assert from 'node:assert/strict';
import { importCategory } from '../lib/csv.ts';
import type { DirectoryPlayer } from '../lib/types.ts';
const dir: DirectoryPlayer[] = Array.from({length: 12}, (_,i) => ({id:String(100+i),name:`Player ${i+1}`}));
const rows = () => dir.slice(0,10).map((p,i)=>`${i+1},${p.name},${100-i},${p.id}`);
const csv = () => '\ufeffrank,player,home_runs_2000_2026,mlb_player_id\r\n'+rows().join('\r\n');
test('imports the prior Desktop CSV schema and keeps MLB identities', () => {
  const c=importCategory('Home runs',csv(),dir);
  assert.equal(c.entries.length,10);assert.equal(c.entries[0].playerId,'100');
  assert.equal(c.entries[0].value,100);assert.equal(c.validation.status,'user-supplied');
  assert.notEqual(c.id,importCategory('Home runs',csv(),dir).id);
});
test('accepts a verified Retrosheet identity in the general player ID column', () => {
  const player = { id: 'retro:abcde001', name: 'Historical Player' };
  const text = 'player,value,player_id\n' + [player, ...dir.slice(0, 9)]
    .map((record, index) => `${record.name},${100 - index},${record.id}`).join('\n');
  const category = importCategory('Verified identities', text, [player, ...dir]);
  assert.equal(category.entries[0].playerId, player.id);
  assert.throws(() => importCategory('Unverified Retrosheet identity', text, dir), /not in the player directory/);
});
test('parses quoted names and escaped quotes', () => {
  const text='player,value\n'+Array.from({length:10},(_,i)=>`"Name, ""${i}""",${20-i}`).join('\n');
  assert.equal(importCategory('Quoted CSV',text,[]).entries[0].name,'Name, "0"');
});
test('uses competition ranks for ties and supports ascending values', () => {
  const text='player,value\n'+dir.slice(0,10).map((p,i)=>`${p.name},${i<2?1:i}`).join('\n');
  const c=importCategory('Lowest ERA',text,dir);
  assert.deepEqual(c.entries.slice(0,3).map(x=>x.rank),[1,1,3]);
});
test('imports supplied ranks without inventing statistical values', () => {
  const text='rank,player\n'+dir.slice(0,10).map((p,i)=>`${i+1},${p.name}`).join('\n');
  const c=importCategory('Research list',text,dir);
  assert.equal(c.entries[9].rank,10);assert(c.validation.notes.some(x=>/rank.only/i.test(x)));
});
test('rejects bad ranks, duplicates, mismatched IDs, formulas and malformed CSV', () => {
  const bad=[csv().replace('2,Player 2,99,101','1,Player 1,99,100'), csv().replace('1,Player 1,100,100','1,Player 2,100,100'), csv().replace('99','NaN'),csv().replace('Player 1','=HYPERLINK("bad")'),csv().replace('2,Player 2,99','0,Player 2,99'),'player,value\n"broken,3', 'player,value\n'+rows().slice(0,9).join('\n')];
  for(const text of bad) assert.throws(()=>importCategory('Example',text,dir));
  assert.throws(()=>importCategory('',csv(),dir));
  assert.throws(()=>importCategory('=unsafe',csv(),dir));
  assert.throws(()=>importCategory('Too many','player,value\n'+Array.from({length:501},(_,i)=>`Person ${i},${i}`).join('\n'),[]));
});
test('allows duplicate player names only with explicit distinct IDs',()=>{
  const people=[{id:'1',name:'Will Smith'},{id:'2',name:'Will Smith'},...dir];
  const text='rank,player,value,mlb_player_id\n1,Will Smith,100,1\n2,Will Smith,99,2\n'+dir.slice(0,8).map((p,i)=>`${i+3},${p.name},${98-i},${p.id}`).join('\n');
  const c=importCategory('Two MLB players',text,people);
  assert.deepEqual(c.entries.slice(0,2).map(x=>x.playerId),['1','2']);
  assert.throws(()=>importCategory('Ambiguous player',text.replace('100,1','100,'),people));
});
test('accepts historical IDs outside the modern directory as unverified identities',()=>{
  const text='rank,player,value,mlb_player_id\n1,Babe Ruth,714,112460\n'+dir.slice(0,9).map((p,i)=>`${i+2},${p.name},${100-i},${p.id}`).join('\n');
  const c=importCategory('Historical MLB list',text,dir);
  assert.equal(c.entries[0].playerId,'112460');assert.equal(c.entries[0].name,'Babe Ruth');
  assert(c.validation.notes.some(x=>/identit.*unverified|unverified.*identit/i.test(x)));
});
test('rank-only imports require competition-rank positions without arbitrary gaps',()=>{
  const invalid='rank,player\n'+dir.slice(0,10).map((p,i)=>`${i===0?1:490+i},${p.name}`).join('\n');
  assert.throws(()=>importCategory('Unplayable ranks',invalid,dir));
  const valid='rank,player\n'+dir.slice(0,10).map((p,i)=>`${i<2?1:i+1},${p.name}`).join('\n');
  assert.deepEqual(importCategory('Valid ties',valid,dir).entries.slice(0,3).map(x=>x.rank),[1,1,3]);
});
