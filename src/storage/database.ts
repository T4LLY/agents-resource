import { mkdirSync, realpathSync, statSync } from "node:fs"
import { dirname, isAbsolute, join, normalize } from "node:path"

import { Database } from "bun:sqlite"

import { initializeResourceSchema } from "./schema.js"
import { loadSqliteVec } from "./vector.js"

export const RESOURCE_STATE_DIRECTORY = ".agentresource"
export const RESOURCE_DATABASE_FILENAME = "resources.db"

/** Open one Resource database, load sqlite-vec, and ensure the v1 schema exists. */
export function openResourceDatabase(path: string): Database {
  const database = new Database(path, {
    create: true,
    readwrite: true,
  })

  try {
    database.exec("PRAGMA foreign_keys = ON")
    database.exec("PRAGMA busy_timeout = 5000")
    loadSqliteVec(database)
    initializeResourceSchema(database)
    return database
  } catch (error) {
    database.close()
    throw error
  }
}

/** Resolve the canonical workspace-local Resource database path. */
export function workspaceResourceDatabasePath(worktree: string): string {
  const root = worktree.trim()
  if (root.length === 0 || !isAbsolute(root)) {
    throw new TypeError("OpenCode worktree must be a non-empty absolute workspace root")
  }
  return join(normalize(root), RESOURCE_STATE_DIRECTORY, RESOURCE_DATABASE_FILENAME)
}

/** Canonicalize the actual database path without folding case-sensitive names. */
function canonicalDatabasePath(worktree: string): string {
  const path = workspaceResourceDatabasePath(worktree)
  mkdirSync(dirname(path), { recursive: true })
  const canonical = join(realpathSync.native(dirname(path)), RESOURCE_DATABASE_FILENAME)
  try {
    return realpathSync.native(canonical)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
    // The directory exists, but SQLite has not created the file yet.
    return canonical
  }
}

/** File identity also handles case aliases when realpath preserves input casing. */
function databaseIdentity(path: string): string | undefined {
  try {
    const stat = statSync(path, { bigint: true })
    return stat.ino === 0n ? `path:${path}` : `file:${stat.dev}:${stat.ino}`
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
    return undefined
  }
}

/** Lazily keep one Resource database open per canonical OpenCode worktree. */
export class WorkspaceResourceDatabases {
  readonly #databases = new Map<string, Database>()
  #closed = false

  get(worktree: string): Database {
    if (this.#closed) throw new Error("Workspace Resource databases are closed")
    const path = canonicalDatabasePath(worktree)
    const identity = databaseIdentity(path)
    const current = identity === undefined ? undefined : this.#databases.get(identity)
    if (current !== undefined) return current

    const database = openResourceDatabase(path)
    try {
      const openedIdentity = databaseIdentity(path)
      if (openedIdentity === undefined) throw new Error("Opened Resource database path is missing")
      this.#databases.set(openedIdentity, database)
      return database
    } catch (error) {
      database.close()
      throw error
    }
  }

  close(): void {
    this.#closed = true
    for (const database of this.#databases.values()) database.close()
    this.#databases.clear()
  }
}

/** Run an atomic write using SQLite's normal BEGIN transaction. */
export function withTransaction<T>(database: Database, operation: () => T): T {
  return database.transaction(operation)()
}

/** Run an atomic write under BEGIN IMMEDIATE for prefix-local allocation. */
export function withImmediateTransaction<T>(
  database: Database,
  operation: () => T,
): T {
  return database.transaction(operation).immediate()
}
