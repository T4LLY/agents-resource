import { expect, test } from "bun:test"
import { existsSync, mkdtempSync, rmSync, symlinkSync, mkdirSync, statSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import {
  openResourceDatabase,
  workspaceResourceDatabasePath,
  WorkspaceResourceDatabases,
  withImmediateTransaction,
} from "../src/storage/database.ts"
import { RESOURCE_SCHEMA_VERSION } from "../src/storage/schema.ts"
import {
  POTION_CODE_EMBEDDING_DIMENSIONS,
  SQLITE_VEC_VERSION,
} from "../src/storage/vector.ts"

function vector(value: number): Float32Array {
  return new Float32Array(POTION_CODE_EMBEDDING_DIMENSIONS).fill(value)
}

test("Resource database initializes the complete current storage foundation", () => {
  const database = openResourceDatabase(":memory:")

  try {
    const expected = [
      "embedding_cache",
      "index_units",
      "resource_id_allocations",
      "resource_versions",
      "resources",
      "search_fts",
      "search_vec",
      "sections",
      "spaces",
    ]
    const names = database
      .query(
        "SELECT name FROM sqlite_master WHERE name IN (?, ?, ?, ?, ?, ?, ?, ?, ?) ORDER BY name",
      )
      .all(...expected) as readonly { readonly name: string }[]

    expect(names.map(({ name }) => name)).toEqual(expected)

    const schema = database.query("PRAGMA user_version").get() as {
      readonly user_version: number
    }
    expect(schema.user_version).toBe(RESOURCE_SCHEMA_VERSION)

    const columns = database.query("PRAGMA table_info(resources)").all() as
      readonly { readonly name: string; readonly notnull: number }[]
    expect(columns.find(({ name }) => name === "root_session_id")?.notnull).toBe(1)
    expect(columns.some(({ name }) => name.includes("ttl") || name.includes("expires"))).toBe(false)

    const vec = database.query("SELECT vec_version() AS version").get() as {
      readonly version: string
    }
    expect(vec.version.replace(/^v/u, "")).toBe(SQLITE_VEC_VERSION)
  } finally {
    database.close()
  }
})

test("FTS5 and vec0 retrieve only the requested space", () => {
  const database = openResourceDatabase(":memory:")

  try {
    database
      .query("INSERT INTO search_fts(rowid, index_unit_id, space_id, text) VALUES (?, ?, ?, ?)")
      .run(1, 1, 10, "alpha resource")
    database
      .query("INSERT INTO search_fts(rowid, index_unit_id, space_id, text) VALUES (?, ?, ?, ?)")
      .run(2, 2, 20, "alpha resource")

    const lexical = database
      .query(
        "SELECT index_unit_id FROM search_fts WHERE search_fts MATCH ? AND space_id = ? ORDER BY rowid",
      )
      .all("alpha", 10) as readonly { readonly index_unit_id: number }[]
    expect(lexical).toEqual([{ index_unit_id: 1 }])

    const insertVector = database.query(
      "INSERT INTO search_vec(index_unit_id, space_id, unit_kind, embedding) VALUES (?, ?, ?, vec_f32(?))",
    )
    insertVector.run(1, 10, "fragment", vector(0.1))
    insertVector.run(2, 20, "fragment", vector(0.1))

    const semantic = database
      .query(
        `SELECT index_unit_id
         FROM search_vec
         WHERE embedding MATCH ?
           AND space_id = ?
           AND k = 1
         ORDER BY distance`,
      )
      .all(vector(0.1), 10) as readonly { readonly index_unit_id: number | bigint }[]

    expect(semantic.map(({ index_unit_id }) => Number(index_unit_id))).toEqual([1])
  } finally {
    database.close()
  }
})

test("BEGIN IMMEDIATE helper commits on success and rolls back on failure", () => {
  const database = openResourceDatabase(":memory:")

  try {
    const insert = database.query(
      "INSERT INTO spaces(kind, self_session_id) VALUES ('self', ?)",
    )

    withImmediateTransaction(database, () => {
      insert.run("session-committed")
    })

    expect(() =>
      withImmediateTransaction(database, () => {
        insert.run("session-rolled-back")
        throw new Error("rollback")
      }),
    ).toThrow("rollback")

    const rows = database
      .query("SELECT self_session_id FROM spaces ORDER BY self_session_id")
      .all() as readonly { readonly self_session_id: string }[]
    expect(rows).toEqual([{ self_session_id: "session-committed" }])
  } finally {
    database.close()
  }
})


test("workspace Resource storage is rooted at .agentresource and reused per worktree", () => {
  const root = mkdtempSync(join(tmpdir(), "agent-resource-workspace-"))
  const databases = new WorkspaceResourceDatabases()
  try {
    const expected = join(root, ".agentresource", "resources.db")
    expect(workspaceResourceDatabasePath(root)).toBe(expected)
    const first = databases.get(root)
    const second = databases.get(root)
    expect(second).toBe(first)
    expect(first.query("PRAGMA user_version").get()).toEqual({
      user_version: RESOURCE_SCHEMA_VERSION,
    })
  } finally {
    databases.close()
    rmSync(root, { recursive: true, force: true })
  }
})

test("closed workspace Resource managers never open another database", () => {
  const root = mkdtempSync(join(tmpdir(), "agent-resource-workspace-closed-"))
  const firstWorktree = join(root, "first")
  const secondWorktree = join(root, "second")
  const databases = new WorkspaceResourceDatabases()
  try {
    const first = databases.get(firstWorktree)
    expect(first.query("SELECT 1 AS open").get()).toEqual({ open: 1 })
    databases.close()
    databases.close()
    expect(() => first.query("SELECT 1").get()).toThrow()
    expect(() => databases.get(firstWorktree)).toThrow("Workspace Resource databases are closed")
    expect(() => databases.get(secondWorktree)).toThrow("Workspace Resource databases are closed")
    expect(existsSync(workspaceResourceDatabasePath(secondWorktree))).toBe(false)
  } finally {
    databases.close()
    rmSync(root, { recursive: true, force: true })
  }
})

test("cleanup before the first workspace access is terminal", () => {
  const root = mkdtempSync(join(tmpdir(), "agent-resource-workspace-unused-"))
  const databases = new WorkspaceResourceDatabases()
  try {
    databases.close()
    expect(() => databases.get(root)).toThrow("Workspace Resource databases are closed")
    expect(existsSync(workspaceResourceDatabasePath(root))).toBe(false)
  } finally {
    databases.close()
    rmSync(root, { recursive: true, force: true })
  }
})


test("workspace database manager reuses actual path aliases without merging distinct worktrees", () => {
  const root = mkdtempSync(join(tmpdir(), "resource-workspace-alias-"))
  const worktree = join(root, "Project")
  const alias = join(root, "Alias")
  const lower = join(root, "project")
  const databases = new WorkspaceResourceDatabases()
  try {
    mkdirSync(worktree)
    symlinkSync(worktree, alias, process.platform === "win32" ? "junction" : "dir")
    const first = databases.get(worktree)
    expect(databases.get(alias)).toBe(first)
    // On a case-insensitive volume these spellings address the same directory.
    // On a case-sensitive volume they must remain separate workspaces.
    const originalStat = statSync(worktree, { bigint: true })
    const lowerStat = existsSync(lower) ? statSync(lower, { bigint: true }) : undefined
    if (lowerStat?.dev === originalStat.dev && lowerStat.ino === originalStat.ino) {
      expect(databases.get(lower)).toBe(first)
    } else {
      expect(databases.get(lower)).not.toBe(first)
    }
    expect(databases.get(join(root, "other"))).not.toBe(first)
  } finally {
    databases.close()
    rmSync(root, { recursive: true, force: true })
  }
})
