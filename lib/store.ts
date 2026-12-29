import type {Category,PrivateGame} from './types.ts';

export async function insertGame(db:D1Database,state:PrivateGame) {
  await db.prepare('INSERT INTO games (id, revision, state, updated_at) VALUES (?, ?, ?, ?)')
    .bind(state.id,state.revision,JSON.stringify(state),new Date().toISOString()).run();
}
export async function readGame(db:D1Database,id:string):Promise<PrivateGame|null> {
  const row=await db.prepare('SELECT state FROM games WHERE id = ?').bind(id).first<{state:string}>();
  return row?JSON.parse(row.state):null;
}
export async function saveGame(db:D1Database,previous:PrivateGame,next:PrivateGame):Promise<boolean> {
  if(previous.id!==next.id||next.revision!==previous.revision+1) throw new Error('Invalid game revision update.');
  const updated=await db.prepare('UPDATE games SET state = ?, revision = ?, updated_at = ? WHERE id = ? AND revision = ? RETURNING id')
    .bind(JSON.stringify(next),next.revision,new Date().toISOString(),previous.id,previous.revision).first<{id:string}>();
  return updated!==null;
}
export async function saveCategory(db:D1Database,category:Category,prompt?:string) {
  await db.prepare('INSERT INTO categories (id, data, prompt, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO NOTHING')
    .bind(category.id,JSON.stringify(category),prompt??null,new Date().toISOString()).run();
}
export async function readCategory(db:D1Database,id:string):Promise<Category|null> {
  const row=await db.prepare('SELECT data FROM categories WHERE id = ?').bind(id).first<{data:string}>();
  return row?JSON.parse(row.data):null;
}
export async function readPrompt(db:D1Database,prompt:string):Promise<Category|null> {
  const row=await db.prepare('SELECT data FROM categories WHERE prompt = ? ORDER BY created_at DESC LIMIT 1').bind(prompt).first<{data:string}>();
  return row?JSON.parse(row.data):null;
}
export async function consumeLimit(db:D1Database,key:string,limit:number,windowSeconds:number,now=Math.floor(Date.now()/1000)) {
  const window=Math.floor(now/windowSeconds);
  const row=await db.prepare('INSERT INTO request_limits (key, window, hits) VALUES (?, ?, 1) ON CONFLICT(key) DO UPDATE SET hits = CASE WHEN window = excluded.window THEN hits + 1 ELSE 1 END, window = excluded.window RETURNING hits')
    .bind(key,window).first<{hits:number}>();
  return !!row&&row.hits<=limit;
}
