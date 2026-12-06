import type { Database, SQLQueryBindings } from "bun:sqlite"

// Bun 1.3.14 only tracks the first 20 distinct Database.query statements for
// disposal (oven-sh/bun#36572). Scope each one-shot statement explicitly so
// neither workspace cleanup nor the release of a file handle depends on GC.
// Repeated statements within a batch use a scoped `using` declaration instead.
export function readRow(database: Database, sql: string, ...bindings: SQLQueryBindings[]): unknown {
  using statement = database.prepare<unknown, SQLQueryBindings[]>(sql)
  return statement.get(...bindings)
}

export function readRows(database: Database, sql: string, ...bindings: SQLQueryBindings[]): unknown[] {
  using statement = database.prepare<unknown, SQLQueryBindings[]>(sql)
  return statement.all(...bindings)
}

export function runStatement(database: Database, sql: string, ...bindings: SQLQueryBindings[]) {
  using statement = database.prepare<unknown, SQLQueryBindings[]>(sql)
  return statement.run(...bindings)
}
