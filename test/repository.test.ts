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
