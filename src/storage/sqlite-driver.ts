/**
 * Minimal SQLite driver contract.
 *
 * `SQLiteStorageAdapter` is written against this interface rather than a
 * concrete driver, so the same adapter code can run on top of different
 * SQLite bindings:
 *
 *   - `better-sqlite3` (default) — fastest, but a native addon that can't be
 *     embedded in a `bun build --compile` single-file binary.
 *   - `node:sqlite` (`DatabaseSync`) — built into Node 22+ and Bun, so it
 *     works in both runtimes *and* in compiled binaries with no native addon
 *     to ship. See {@link ./node-sqlite.ts}.
 *
 * The surface here is exactly what the adapter uses — nothing more. Both
 * drivers are loaded lazily (dynamic `import()`), so importing an adapter
 * class never pulls in a binding the caller doesn't use.
 */

export interface SqliteRunResult {
  /** Number of rows the statement changed/inserted/deleted. */
  readonly changes: number | bigint;
  /** Row id of the last inserted row, when applicable. */
  readonly lastInsertRowid?: number | bigint;
}

export interface SqliteStatement {
  run(...params: unknown[]): SqliteRunResult;
  get(...params: unknown[]): unknown;
  all(...params: unknown[]): unknown[];
}

export interface SqliteDatabase {
  /** Set a PRAGMA, e.g. `pragma('journal_mode = WAL')`. */
  pragma(source: string): unknown;
  /** Execute one or more SQL statements with no bound parameters. */
  exec(source: string): unknown;
  prepare(sql: string): SqliteStatement;
  /**
   * Wrap `fn` in a transaction. Returns a function that, when called, runs
   * `fn` inside BEGIN/COMMIT, rolling back and rethrowing on error.
   */
  transaction<T>(fn: () => T): () => T;
  close(): unknown;
}
