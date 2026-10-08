import { expect, test } from "bun:test"

import { edgeSpace, selfSpace } from "../src/auth/space.js"
import { openResourceDatabase } from "../src/storage/database.js"
import {
  ensureResourceSpace,
  getResourceRecord,
  getResourceVersionRecord,
  insertResourceRecord,
  insertResourceVersionRecord,
} from "../src/storage/repository.js"

test("canonical spaces resolve to stable SQLite identities", () => {
  const database = openResourceDatabase(":memory:")
  try {
    const self = ensureResourceSpace(database, selfSpace("A"))
    expect(ensureResourceSpace(database, selfSpace("A"))).toBe(self)

    const edge = ensureResourceSpace(database, edgeSpace("A", "B"))
    expect(ensureResourceSpace(database, edgeSpace("A", "B"))).toBe(edge)
    expect(edge).not.toBe(self)
  } finally {
    database.close()
  }
})

test("Resource identity and exact raw version content are stored separately", () => {
  const database = openResourceDatabase(":memory:")
  try {
    const spaceID = ensureResourceSpace(database, edgeSpace("A", "B"))
    database
      .query(
        `INSERT INTO resource_id_allocations(
          resource_id, prefix, ordinal, tag_1, tag_2, tag_3
        ) VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run("node-graph-python000", "node-graph-python", 0, "node", "graph", "python")

    insertResourceRecord(database, {
      id: "node-graph-python000",
      spaceID,
      rootSessionID: "A",
      createdAt: "2026-09-19T08:00:00.000Z",
      currentVersion: 1,
    })

    const raw = '{\n  "日本語": "exact spacing"\n}\n'
    insertResourceVersionRecord(database, {
      resourceID: "node-graph-python000",
      version: 1,
      body: raw,
      mime: "application/json",
      versionCreatedAt: "2026-09-19T08:00:01.000Z",
      tokens: 7,
      lines: 4,
    })

    expect(getResourceRecord(database, "node-graph-python000")).toEqual({
      id: "node-graph-python000",
      space: edgeSpace("A", "B"),
      rootSessionID: "A",
      createdAt: "2026-09-19T08:00:00.000Z",
      currentVersion: 1,
    })
    expect(getResourceVersionRecord(database, "node-graph-python000", 1)).toEqual({
      resourceID: "node-graph-python000",
      version: 1,
      body: raw,
      mime: "application/json",
      versionCreatedAt: "2026-09-19T08:00:01.000Z",
      tokens: 7,
      lines: 4,
    })
  } finally {
    database.close()
  }
})

test("Resource versions preserve a leading U+FEFF and reject unpaired surrogates", () => {
  const database = openResourceDatabase(":memory:")
  try {
    const spaceID = ensureResourceSpace(database, selfSpace("A"))
    const id = "utf8-resource000"
    database
      .query("INSERT INTO resource_id_allocations(resource_id, prefix, ordinal) VALUES (?, ?, 0)")
      .run(id, "utf8-resource")
    insertResourceRecord(database, {
      id,
      spaceID,
      rootSessionID: "A",
      createdAt: "2026-09-19T08:00:00.000Z",
      currentVersion: 1,
    })

    const body = "\uFEFFexact text"
    insertResourceVersionRecord(database, {
      resourceID: id,
      version: 1,
      body,
      mime: "text/markdown",
      versionCreatedAt: "2026-09-19T08:00:01.000Z",
      tokens: body.length,
      lines: 1,
    })
    expect(getResourceVersionRecord(database, id, 1)?.body).toBe(body)
    const persisted = database
      .query("SELECT raw_body FROM resource_versions WHERE resource_id = ?")
      .get(id) as { readonly raw_body: Uint8Array }
    expect([...persisted.raw_body]).toEqual([...new TextEncoder().encode(body)])

    expect(() => insertResourceVersionRecord(database, {
      resourceID: id,
      version: 2,
      body: "unpaired \uD800 surrogate",
      mime: "text/markdown",
      versionCreatedAt: "2026-09-19T08:00:02.000Z",
      tokens: 1,
      lines: 1,
    })).toThrow("valid UTF-8")
    expect(getResourceVersionRecord(database, id, 2)).toBeUndefined()
  } finally {
    database.close()
  }
})
