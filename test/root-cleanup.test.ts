import { expect, test } from "bun:test"

import {
  ResourceSessionNotFoundError,
  type SessionTopology,
} from "../src/auth/authorize.js"
import { openResourceDatabase } from "../src/storage/database.js"
import { reclaimMissingRootResources } from "../src/storage/root-cleanup.js"

type ResourceDatabase = ReturnType<typeof openResourceDatabase>

function insertResource(
  database: ResourceDatabase,
  id: string,
  root: string,
  ordinal: number,
  versions = 1,
): void {
  database.query(
    "INSERT INTO resource_id_allocations(resource_id, prefix, ordinal) VALUES (?, ?, ?)",
  ).run(id, "cleanup-test", ordinal)
  database.query(
    "INSERT OR IGNORE INTO spaces(kind, self_session_id) VALUES ('self', ?)",
  ).run(id)
  const space = database.query(
    "SELECT id FROM spaces WHERE kind = 'self' AND self_session_id = ?",
  ).get(id) as { id: number }
  database.query(
    "INSERT INTO resources(id, space_id, root_session_id, created_at, current_version) VALUES (?, ?, ?, ?, ?)",
  ).run(id, space.id, root, "2026-10-08T00:00:00Z", versions)

  for (let version = 1; version <= versions; version += 1) {
    database.query(
      "INSERT INTO resource_versions(resource_id, version, raw_body, mime, version_created_at, tokens, lines) VALUES (?, ?, ?, 'text/markdown', ?, 1, 1)",
    ).run(id, version, new TextEncoder().encode(`# ${id}`), "2026-10-08T00:00:00Z")
    database.query(
      "INSERT INTO sections(resource_id, version, section_index, path_json, start_byte, end_byte, lines, tokens) VALUES (?, ?, 0, '[]', 0, 1, 1, 1)",
    ).run(id, version)
  }

  const indexID = database.query(
    "INSERT INTO index_units(unit_key, space_id, resource_id, version, unit_kind, unit_index, content_hash, tokens) VALUES (?, ?, ?, ?, 'fragment', 0, ?, 1) RETURNING id",
  ).get(`${id}:index`, space.id, id, versions, `hash-${id}`) as { id: number }
  database.query(
    "INSERT INTO search_fts(rowid, index_unit_id, space_id, text) VALUES (?, ?, ?, ?)",
  ).run(indexID.id, indexID.id, space.id, `searchable ${id}`)
  const embedding = new Float32Array(256)
  embedding[0] = 1
  database.query(
    "INSERT INTO search_vec(index_unit_id, space_id, unit_kind, embedding) VALUES (?, ?, 'fragment', vec_f32(?))",
  ).run(indexID.id, space.id, embedding)
}

function ids(database: ResourceDatabase, table: "resources" | "resource_id_allocations") {
  return (database.query(
    `SELECT ${table === "resources" ? "id" : "resource_id"} AS id FROM ${table} ORDER BY id`,
  ).all() as readonly { id: string }[]).map((row) => row.id)
}

function count(database: ResourceDatabase, table: string): number {
  return (database.query(`SELECT count(*) AS count FROM ${table}`).get() as { count: number }).count
}

test("confirmed missing roots remove all versions and both indexes but preserve other roots and allocations", async () => {
  const database = openResourceDatabase(":memory:")
  try {
    insertResource(database, "gone-one", "gone", 1, 2)
    insertResource(database, "gone-two", "gone", 2)
    insertResource(database, "kept", "active", 3, 2)
    database.query(
      "INSERT INTO embedding_cache(identity, profile, dimensions, embedding, created_at) VALUES ('shared', 'model', 256, ?, '2026-10-08T00:00:00Z')",
    ).run(new Uint8Array([0, 0, 0, 0]))

    const inspected: string[] = []
    const topology: SessionTopology = {
      async get(id) {
        inspected.push(id)
        if (id === "gone") throw new ResourceSessionNotFoundError(id)
        return { id }
      },
    }
    await reclaimMissingRootResources(database, topology)

    expect(inspected).toEqual(["active", "gone"])
    expect(ids(database, "resources")).toEqual(["kept"])
    expect(ids(database, "resource_id_allocations")).toEqual(["gone-one", "gone-two", "kept"])
    expect(count(database, "resource_versions")).toBe(2)
    expect(count(database, "sections")).toBe(2)
    expect(count(database, "index_units")).toBe(1)
    expect(count(database, "search_fts")).toBe(1)
    expect(count(database, "search_vec")).toBe(1)
    expect(count(database, "embedding_cache")).toBe(1)

    await reclaimMissingRootResources(database, topology)
    expect(ids(database, "resources")).toEqual(["kept"])
  } finally {
    database.close()
  }
})

test("unknown inspection results preserve their roots without blocking confirmed cleanup", async () => {
  const database = openResourceDatabase(":memory:")
  try {
    insertResource(database, "one", "A", 1)
    insertResource(database, "two", "B", 2)
    for (const thrown of [
      new Error("network unavailable"),
      new ResourceSessionNotFoundError("other"),
      new Error("Session not found: B"),
    ]) {
      await reclaimMissingRootResources(database, {
        async get(id) {
          if (id === "A") return { id }
          throw thrown
        },
      })
      expect(ids(database, "resources")).toEqual(["one", "two"])
    }
    await reclaimMissingRootResources(database, {
      async get(id) { return id === "A" ? { id } : { id: "wrong" } },
    })
    expect(ids(database, "resources")).toEqual(["one", "two"])

    await reclaimMissingRootResources(database, {
      async get(id) {
        if (id === "A") throw new ResourceSessionNotFoundError(id)
        throw new Error("network unavailable")
      },
    })
    expect(ids(database, "resources")).toEqual(["two"])
    expect(count(database, "search_fts")).toBe(1)
    expect(count(database, "search_vec")).toBe(1)
  } finally {
    database.close()
  }
})

test("a failure during deletion rolls back Resource, version, FTS and vector changes", async () => {
  const database = openResourceDatabase(":memory:")
  try {
    insertResource(database, "doomed", "gone", 1, 2)
    database.exec(`CREATE TRIGGER stop_version_deletion BEFORE DELETE ON resource_versions
      BEGIN SELECT RAISE(ABORT, 'delete failed'); END`)

    await expect(reclaimMissingRootResources(database, {
      async get(id) { throw new ResourceSessionNotFoundError(id) },
    })).rejects.toThrow("delete failed")

    expect(ids(database, "resources")).toEqual(["doomed"])
    expect(count(database, "resource_versions")).toBe(2)
    expect(count(database, "sections")).toBe(2)
    expect(count(database, "index_units")).toBe(1)
    expect(count(database, "search_fts")).toBe(1)
    expect(count(database, "search_vec")).toBe(1)
  } finally {
    database.close()
  }
})

test("empty database requires no Session inspection", async () => {
  const database = openResourceDatabase(":memory:")
  try {
    await reclaimMissingRootResources(database, {
      async get() { throw new Error("Session inspection was not expected") },
    })
  } finally {
    database.close()
  }
})

test("cleanup does not reclaim a newly allocated Resource after a root id is reused", async () => {
  const database = openResourceDatabase(":memory:")
  try {
    insertResource(database, "old", "A", 1)
    insertResource(database, "other", "B", 2)
    await reclaimMissingRootResources(database, {
      async get(id) {
        if (id === "A") throw new ResourceSessionNotFoundError(id)
        // A separate live setup can store under a reused Session id while
        // cleanup awaits inspection of another root.
        insertResource(database, "new", "A", 3)
        return { id }
      },
    })
    expect(ids(database, "resources")).toEqual(["new", "other"])
    expect(ids(database, "resource_id_allocations")).toEqual(["new", "old", "other"])
    expect(count(database, "search_fts")).toBe(2)
    expect(count(database, "search_vec")).toBe(2)
  } finally {
    database.close()
  }
})
