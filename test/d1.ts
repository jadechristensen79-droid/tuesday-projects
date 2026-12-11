// Minimal D1-compatible adapter over node:sqlite, for tests only.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';

class Stmt {
  constructor(private db: DatabaseSync, private sql: string, private args: unknown[] = []) {}
  bind(...args: unknown[]) { return new Stmt(this.db, this.sql, args); }
  private s() { return this.db.prepare(this.sql); }
  async first<T>() { return (this.s().get(...(this.args as never[])) ?? null) as T | null; }
  async all<T>() { return { results: this.s().all(...(this.args as never[])) as T[], success: true }; }
  async run() {
    const r = this.s().run(...(this.args as never[]));
    return { success: true, results: [], meta: { last_row_id: Number(r.lastInsertRowid), changes: Number(r.changes) } };
  }
  async exec() { return this.sql.trim().toUpperCase().startsWith('SELECT') ? this.all() : this.run(); }
}

export function makeDb(seed = true): D1Database {
  const db = new DatabaseSync(':memory:');
  for (const f of readdirSync('migrations').sort()) db.exec(readFileSync(`migrations/${f}`, 'utf8'));
  if (seed) db.exec(readFileSync('seed/seed.sql', 'utf8'));
  const d1 = {
    prepare: (sql: string) => new Stmt(db, sql),
    async batch(stmts: Stmt[]) {
      db.exec('BEGIN');
      try { const out = []; for (const s of stmts) out.push(await s.exec()); db.exec('COMMIT'); return out; }
      catch (e) { db.exec('ROLLBACK'); throw e; }
    },
  };
  return d1 as unknown as D1Database;
}
