import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
export function testDatabase() {
  const sqlite = new DatabaseSync(':memory:');
  const migrations = new URL('../drizzle/', import.meta.url);
  for (const file of readdirSync(migrations).filter(name => name.endsWith('.sql')).sort()) {
    sqlite.exec(readFileSync(new URL(file, migrations), 'utf8'));
  }
  const db = { prepare(sql:string) {
    const stmt=sqlite.prepare(sql); let values:unknown[]=[];
    const run=()=>{const r=stmt.run(...values as never[]);return {success:true,meta:{changes:Number(r.changes)}};};
    const bound={bind(...args:unknown[]){values=args;return bound;},async first(){return stmt.get(...values as never[])??null;},async all(){return {results:stmt.all(...values as never[])};},run};
    return bound;
  }, async batch(statements: { run: () => unknown }[]) {
    sqlite.exec('BEGIN');
    try {
      const results=statements.map(statement=>statement.run());
      sqlite.exec('COMMIT');
      return results;
    } catch (error) {
      sqlite.exec('ROLLBACK');
      throw error;
    }
  }} as unknown as D1Database;
  return {db,close:()=>sqlite.close()};
}
