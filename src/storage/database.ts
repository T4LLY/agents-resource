import { mkdirSync } from "node:fs"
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

/** Lazily keep one Resource database open per canonical OpenCode worktree. */
export class WorkspaceResourceDatabases {
  readonly #databases = new Map<string, Database>()
  #closed = false

  get(worktree: string): Database {
    if (this.#closed) throw new Error("Workspace Resource databases are closed")
    const path = workspaceResourceDatabasePath(worktree)
    const current = this.#databases.get(path)
    if (current !== undefined) return current

    mkdirSync(dirname(path), { recursive: true })
    const database = openResourceDatabase(path)
    this.#databases.set(path, database)
    return database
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
