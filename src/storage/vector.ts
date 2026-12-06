import type { Database } from "bun:sqlite"
import { getLoadablePath } from "sqlite-vec"

import { readRow } from "./statement.js"
export const SQLITE_VEC_VERSION = "0.1.9"
export const POTION_CODE_EMBEDDING_DIMENSIONS = 256

/** Load the pinned sqlite-vec extension and fail closed on a version mismatch. */
export function loadSqliteVec(database: Database): void {
  database.loadExtension(getLoadablePath())

  const row = readRow(database,
    "SELECT vec_version() AS version",
  ) as { readonly version?: unknown } | null
  const version = typeof row?.version === "string" ? row.version.replace(/^v/u, "") : undefined

  if (version !== SQLITE_VEC_VERSION) {
    throw new Error(
      `sqlite-vec ${SQLITE_VEC_VERSION} is required, received ${String(row?.version)}`,
    )
  }
}
