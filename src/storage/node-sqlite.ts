/**
 * Cross-runtime SQLite storage adapter backed by the host runtime's built-in
 * SQLite — `node:sqlite` (`DatabaseSync`) under Node 22.5+, and `bun:sqlite`
 * (`Database`) under Bun.
 *
 * Why both: `bun build --compile` single-file binaries run under **Bun**, and
 * Bun does NOT implement `node:sqlite` (only `bun:sqlite`); plain `node` does
 * NOT implement `bun:sqlite`. Picking the right builtin at runtime is what lets
 * the same adapter give durable SQLite under Node, under Bun, AND inside a
 * compiled binary — all with no native addon to ship. Both builtins expose the
 * same `exec` / `prepare(sql) -> {run,get,all}` / `close` surface, so a single
 * shim wraps either.
 *
 * This adapter reuses every bit of {@link SQLiteStorageAdapter}'s schema,
 * migration, CRUD, versioning, lineage and FTS logic — it only swaps the
 * underlying database driver — so the adapters stay at parity by construction.
 *
 * The driver is imported lazily so merely importing this class never triggers
 * the `node:sqlite` experimental warning or requires either runtime.
 */

import { SQLiteStorageAdapter } from './sqlite.js';
import type {
  SqliteDatabase,
  SqliteStatement,
  SqliteRunResult,
} from './sqlite-driver.js';

/** Value types the built-in SQLite drivers accept as a bound parameter. */
type SqlParam = null | number | bigint | string | Uint8Array;

/** Minimal shape of a built-in prepared statement (`StatementSync` / bun `Statement`). */
interface BuiltinStatement {
  run(...params: SqlParam[]): { changes: number | bigint; lastInsertRowid: number | bigint };
  get(...params: SqlParam[]): unknown;
  all(...params: SqlParam[]): unknown[];
}

/** Minimal shape of a built-in database (`DatabaseSync` / bun `Database`). */
interface BuiltinDatabase {
  exec(sql: string): void;
  prepare(sql: string): BuiltinStatement;
  close(): void;
}

class BuiltinSqliteStatement implements SqliteStatement {
  constructor(private readonly stmt: BuiltinStatement) {}

  run(...params: unknown[]): SqliteRunResult {
    return this.stmt.run(...(params as SqlParam[]));
  }

  get(...params: unknown[]): unknown {
    return this.stmt.get(...(params as SqlParam[]));
  }

  all(...params: unknown[]): unknown[] {
    return this.stmt.all(...(params as SqlParam[]));
  }
}

class BuiltinSqliteDatabase implements SqliteDatabase {
  constructor(private readonly db: BuiltinDatabase) {}

  pragma(source: string): void {
    // Neither builtin has a dedicated pragma() — run it as a statement.
    this.db.exec(`PRAGMA ${source}`);
  }

  exec(source: string): void {
    this.db.exec(source);
  }

  prepare(sql: string): SqliteStatement {
    return new BuiltinSqliteStatement(this.db.prepare(sql));
  }

  transaction<T>(fn: () => T): () => T {
    return () => {
      this.db.exec('BEGIN');
      try {
        const result = fn();
        this.db.exec('COMMIT');
        return result;
      } catch (err) {
        this.db.exec('ROLLBACK');
        throw err;
      }
    };
  }

  close(): void {
    this.db.close();
  }
}

/**
 * SQLite storage adapter that runs on the host runtime's built-in SQLite.
 * Drop-in replacement for {@link SQLiteStorageAdapter} — same config, same
 * behavior — that works under Node, Bun, and compiled single-file binaries
 * without a native addon.
 */
export class NodeSqliteStorageAdapter extends SQLiteStorageAdapter {
  protected override async openDatabase(dbPath: string): Promise<SqliteDatabase> {
    // The specifier is assembled at runtime so bundlers (esbuild/tsup/bun)
    // can't statically rewrite these prefix-only builtins (e.g. strip `node:`
    // off `node:sqlite` → bare `sqlite`, which is not a valid module).
    const isBun = typeof (globalThis as { Bun?: unknown }).Bun !== 'undefined';
    if (isBun) {
      const spec = ['bun', 'sqlite'].join(':');
      const mod = (await import(spec)) as unknown as {
        Database: new (path: string) => BuiltinDatabase;
      };
      return new BuiltinSqliteDatabase(new mod.Database(dbPath));
    }
    const spec = ['node', 'sqlite'].join(':');
    const mod = (await import(spec)) as unknown as {
      DatabaseSync: new (path: string) => BuiltinDatabase;
    };
    return new BuiltinSqliteDatabase(new mod.DatabaseSync(dbPath));
  }
}
