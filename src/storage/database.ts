import { Database } from "bun:sqlite"

import { initializeResourceSchema } from "./schema.js"
import { loadSqliteVec } from "./vector.js"

export const RESOURCE_DATABASE_FILENAME = "resources.db"

/** Open one Resource database, load sqlite-vec, and ensure the v1 schema exists. */
export function openResourceDatabase(path: string): Database {
  const database = new Database(path, {
    create: true,
    readwrite: true,
  })

  try {
    database.exec("PRAGMA foreign_keys = ON")
    loadSqliteVec(database)
    initializeResourceSchema(database)
    return database
  } catch (error) {
    database.close()
    throw error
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
