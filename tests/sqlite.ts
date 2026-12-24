import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
export function testDatabase() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(readFileSync(new URL('../drizzle/0000_game.sql', import.meta.url), 'utf8').replaceAll('--> statement-breakpoint',''));
  const db = { prepare(sql:string) {
    const stmt=sqlite.prepare(sql); let values:unknown[]=[];
    const bound={bind(...args:unknown[]){values=args;return bound;},async first(){return stmt.get(...values as never[])??null;},async all(){return {results:stmt.all(...values as never[])};},async run(){const r=stmt.run(...values as never[]);return {success:true,meta:{changes:Number(r.changes)}};}};
    return bound;
  }} as unknown as D1Database;
  return {db,close:()=>sqlite.close()};
}
