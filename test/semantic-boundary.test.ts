import { expect, test } from "bun:test"

import { selfSpace } from "../src/auth/space.js"
import { findSimilarResources } from "../src/search/like.js"
import { queryResources } from "../src/search/query.js"
import { embeddingProfile, findSemanticCandidates } from "../src/search/semantic.js"
import { openResourceDatabase } from "../src/storage/database.js"
import { ensureResourceSpace } from "../src/storage/repository.js"

const embedding = new Float32Array(256)
embedding[0] = 1

const model = {
  modelID: "semantic-boundary-test",
  embeddingFingerprint: "test-encoder-v1",
  dimensions: 256,
  tokens: [],
  encode: () => Float64Array.from(embedding),
  effectiveVocabularyVector() {
    throw new Error("not used by semantic boundary tests")
  },
}

const dependencies = {
  topology: {
    async get(sessionID: string) {
      return { id: sessionID }
    },
  },
  model,
  ranking: { rrfRankConstant: 60 },
}

function createBoundaryFixture(
  database: ReturnType<typeof openResourceDatabase>,
  count: number,
  sectionEmbedding: (index: number) => Float32Array = () => embedding,
): { readonly spaceID: number; readonly ids: readonly string[] } {
  const spaceID = ensureResourceSpace(database, selfSpace("A"))
  const insertAllocation = database.query(
    "INSERT INTO resource_id_allocations(resource_id, prefix, ordinal) VALUES (?, ?, ?)",
  )
  const insertResource = database.query(
    "INSERT INTO resources(id, space_id, root_session_id, created_at, current_version) VALUES (?, ?, 'A', ?, 1)",
  )
  const insertPrimaryVersion = database.query(
    `INSERT INTO resource_versions(
      resource_id, version, raw_body, mime, version_created_at, tokens, lines
    ) VALUES (?, 1, ?, 'text/markdown', ?, 1, 1)`,
  )
  const insertSection = database.query(
    `INSERT INTO sections(
      resource_id, version, section_index, path_json, start_byte, end_byte, lines, tokens
    ) VALUES (?, 1, 0, '[]', 0, 1, 1, 1)`,
  )
  const insertSectionUnit = database.query(
    `INSERT INTO index_units(
      unit_key, space_id, resource_id, version, unit_kind, section_index,
      unit_index, content_hash, tokens
    ) VALUES (?, ?, ?, 1, 'section', 0, 0, 'test', 1)`,
  )
  const insertSectionVector = database.query(
    "INSERT INTO search_vec(index_unit_id, space_id, unit_kind, embedding) VALUES (?, ?, 'section', vec_f32(?))",
  )
  const ids: string[] = []
  database.transaction(() => {
    for (let index = 0; index < count; index += 1) {
      const id = `boundary-${String(index).padStart(5, "0")}`
      ids.push(id)
      insertAllocation.run(id, "semantic-boundary", index)
      insertResource.run(id, spaceID, "2026-01-01T00:00:00.000Z")
      insertPrimaryVersion.run(id, new TextEncoder().encode("x"), "2026-01-01T00:00:00.000Z")
      insertSection.run(id)
      insertSectionUnit.run(JSON.stringify([id, 1, "section", 0, 0]), spaceID, id)
      const unit = database.query("SELECT id FROM index_units WHERE resource_id = ?").get(id) as {
        readonly id: number
      }
      insertSectionVector.run(unit.id, spaceID, sectionEmbedding(index))
    }
  })()

  const insertExtraUnit = database.query(
    `INSERT INTO index_units(
      unit_key, space_id, resource_id, version, unit_kind, section_index,
      unit_index, content_hash, tokens
    ) VALUES (?, ?, ?, 1, ?, ?, ?, 'test-extra', 1)`,
  )
  const insertExtraVector = database.query(
    "INSERT INTO search_vec(index_unit_id, space_id, unit_kind, embedding) VALUES (?, ?, ?, vec_f32(?))",
  )
  for (const [kind, sectionIndex, unitIndex] of [
    ["resource", null, 1],
    ["fragment", 0, 2],
  ] as const) {
    const firstResourceID = ids[0]!
    const unitKey = JSON.stringify([firstResourceID, 1, kind, sectionIndex, unitIndex])
    insertExtraUnit.run(
      unitKey,
      spaceID,
      firstResourceID,
      kind,
      sectionIndex,
      unitIndex,
    )
    const unit = database.query("SELECT id FROM index_units WHERE unit_key = ?").get(
      unitKey,
    ) as { readonly id: number }
    insertExtraVector.run(unit.id, spaceID, kind, embedding)
  }

  const staleID = "boundary-stale-version"
  database.query(
    "INSERT INTO resource_id_allocations(resource_id, prefix, ordinal) VALUES (?, ?, 0)",
  ).run(staleID, "semantic-boundary-stale")
  database.query(
    "INSERT INTO resources(id, space_id, root_session_id, created_at, current_version) VALUES (?, ?, 'A', ?, 2)",
  ).run(staleID, spaceID, "2026-01-01T00:00:00.000Z")
  const insertStaleVersion = database.query(
    `INSERT INTO resource_versions(
      resource_id, version, raw_body, mime, version_created_at, tokens, lines
    ) VALUES (?, ?, ?, 'text/markdown', ?, 1, 1)`,
  )
  for (const version of [1, 2]) {
    insertStaleVersion.run(staleID, version, new TextEncoder().encode("x"), "2026-01-01T00:00:00.000Z")
  }
  database.query(
    `INSERT INTO sections(
      resource_id, version, section_index, path_json, start_byte, end_byte, lines, tokens
    ) VALUES (?, 1, 0, '[]', 0, 1, 1, 1)`,
  ).run(staleID)
  database.query(
    `INSERT INTO index_units(
      unit_key, space_id, resource_id, version, unit_kind, section_index,
      unit_index, content_hash, tokens
    ) VALUES (?, ?, ?, 1, 'section', 0, 0, 'stale', 1)`,
  ).run(JSON.stringify([staleID, 1, "section", 0, 0]), spaceID, staleID)
  const staleUnit = database.query("SELECT id FROM index_units WHERE resource_id = ?").get(staleID) as {
    readonly id: number
  }
  insertExtraVector.run(staleUnit.id, spaceID, "section", embedding)

  database.query("UPDATE index_units SET embedding_profile = ?").run(embeddingProfile(model))
  return { spaceID, ids }
}

test("semantic KNN batches all eligible vectors beyond 4096 and preserves filtering and ties", async () => {
  const database = openResourceDatabase(":memory:")
  try {
    const { spaceID, ids } = createBoundaryFixture(database, 4097)
    const candidates = findSemanticCandidates(database, spaceID, embedding)
    expect(candidates).toHaveLength(4099)
    expect(candidates.map(({ indexUnitID }) => indexUnitID)).toEqual(
      Array.from({ length: 4099 }, (_, index) => index + 1),
    )
    expect(candidates.some(({ resourceID }) => resourceID === "boundary-stale-version")).toBe(false)

    const resourceCandidates = findSemanticCandidates(database, spaceID, embedding, "resource")
    expect(resourceCandidates).toHaveLength(1)
    expect(resourceCandidates).toMatchObject([
      { resourceID: ids[0], unitKind: "resource" },
    ])
    expect(findSemanticCandidates(database, spaceID, embedding, "section")).toHaveLength(4097)
    const fragmentCandidates = findSemanticCandidates(database, spaceID, embedding, "fragment")
    expect(fragmentCandidates).toHaveLength(1)
    expect(fragmentCandidates).toMatchObject([
      { resourceID: ids[0], unitKind: "fragment" },
    ])

    const seed = ids.at(-1)!
    const singleton = findSemanticCandidates(database, spaceID, embedding, undefined, seed)
    expect(singleton).toHaveLength(1)
    expect(singleton[0]).toMatchObject({ resourceID: seed, unitKind: "section" })
    expect(singleton[0]!.indexUnitID).toBe(4097)
    const singleResource = await queryResources(database, "A", { id: seed, query: "x" }, dependencies)
    expect(singleResource).toMatchObject([{ section: 0, tokens: 1 }])

    const scoped = await queryResources(database, "A", { scope: "self", query: "x" }, dependencies)
    expect(scoped).toHaveLength(4097)
    expect(scoped.map((hit) => ("id" in hit ? hit.id : ""))).toEqual([...ids])

    const similar = await findSimilarResources(
      database,
      "A",
      { id: seed, section: 0, offset: 4090 },
      dependencies,
    )
    expect(similar.map(({ id }) => id)).toEqual(ids.slice(4090, 4096))
  } finally {
    database.close()
  }
})


test("zero vectors do not contribute semantic ranks, including persisted legacy vectors", async () => {
  const database = openResourceDatabase(":memory:")
  try {
    const zero = new Float32Array(256)
    zero[0] = -0
    const { spaceID, ids } = createBoundaryFixture(database, 2, (index) =>
      index === 0 ? zero : embedding,
    )
    expect(findSemanticCandidates(database, spaceID, zero)).toEqual([])
    expect(findSemanticCandidates(database, spaceID, embedding, "section")).toMatchObject([
      { resourceID: ids[1], distance: 0 },
    ])
    expect(findSemanticCandidates(database, spaceID, embedding, "section", ids[0])).toEqual([])

    // A zero-vector candidate remains discoverable via its lexical index.
    database.query(
      "INSERT INTO search_fts(rowid, index_unit_id, space_id, text) VALUES (1, 1, ?, 'x')",
    ).run(spaceID)
    const zeroDependencies = {
      ...dependencies,
      model: { ...model, encode: () => Float64Array.from(zero) },
    }
    const scoped = await queryResources(database, "A", { scope: "self", query: "x" }, zeroDependencies)
    expect(scoped).toMatchObject([{ id: ids[0], score: 1 / 61 }])
    const single = await queryResources(database, "A", { id: ids[0]!, query: "x" }, zeroDependencies)
    expect(single).toMatchObject([{ section: 0, score: 1 / 61 }])
    expect(await findSimilarResources(database, "A", { id: ids[1]!, section: 0 }, dependencies)).toEqual([])
    expect(await findSimilarResources(database, "A", { id: ids[0]!, section: 0 }, zeroDependencies)).toEqual([])
  } finally {
    database.close()
  }
})
