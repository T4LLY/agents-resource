import { expect, test } from "bun:test"

import { selfSpace } from "../src/auth/space.js"
import { extractMarkdownSections } from "../src/document/markdown.js"
import type { Model2VecModel } from "../src/resource/semantic-id/model2vec.js"
import { indexCurrentResourceVersion } from "../src/resource/version.js"
import { openResourceDatabase } from "../src/storage/database.js"
import {
  ensureResourceSpace,
  insertResourceRecord,
  insertResourceSectionRecords,
  insertResourceVersionRecord,
  listIndexUnitRecords,
} from "../src/storage/repository.js"
import { INDEX_UNIT_KIND, type MarkdownFragmenter } from "../src/search/fragment.js"
import { encodeSemanticText, findSemanticCandidates } from "../src/search/semantic.js"

const countTokens = (source: string): number => Array.from(source).length

function model(): Model2VecModel {
  return {
    modelID: "test-index-model",
    dimensions: 256,
    tokens: [],
    encode(text) {
      const output = new Float64Array(256)
      output[0] = 1
      output[1] = text.length / 1000
      output[2] = Array.from(text).reduce((sum, character) => sum + character.codePointAt(0)!, 0) / 1_000_000
      return output
    },
    effectiveVocabularyVector() {
      throw new Error("not used by indexing tests")
    },
  }
}

function allocateID(database: ReturnType<typeof openResourceDatabase>, id: string): void {
  database
    .query(
      `INSERT INTO resource_id_allocations(
        resource_id, prefix, ordinal, tag_1, tag_2, tag_3
      ) VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(id, "index-test-resource", 0, "index", "test", "resource")
}

function storeMarkdownVersion(
  database: ReturnType<typeof openResourceDatabase>,
  id: string,
  version: number,
  body: string,
): void {
  insertResourceVersionRecord(database, {
    resourceID: id,
    version,
    body,
    mime: "text/markdown",
    versionCreatedAt: `2026-09-19T0${version}:00:00.000Z`,
    tokens: countTokens(body),
    lines: body.split(/\r\n|\r|\n/u).length,
  })
  const sections = extractMarkdownSections(body, countTokens)
  insertResourceSectionRecords(
    database,
    sections.map((section) => ({ resourceID: id, version, ...section })),
  )
}

function createMarkdownFixture(database: ReturnType<typeof openResourceDatabase>): string {
  const id = "index-test-resource000"
  allocateID(database, id)
  const spaceID = ensureResourceSpace(database, selfSpace("A"))
  insertResourceRecord(database, {
    id,
    spaceID,
    rootSessionID: "A",
    createdAt: "2026-09-19T00:00:00.000Z",
    currentVersion: 1,
  })
  storeMarkdownVersion(
    database,
    id,
    1,
    "# Alpha\nfirst second\n## Beta\nthird fourth\n",
  )
  return id
}

const fragmenter: MarkdownFragmenter = (sectionText, section) => {
  if (section.index !== 0) {
    return [{
      startByte: 0,
      endByte: new TextEncoder().encode(sectionText).length,
      tokens: countTokens(sectionText),
    }]
  }
  const split = sectionText.indexOf("second")
  const splitByte = new TextEncoder().encode(sectionText.slice(0, split)).length
  const byteLength = new TextEncoder().encode(sectionText).length
  return [
    { startByte: 0, endByte: splitByte, tokens: countTokens(sectionText.slice(0, split)) },
    { startByte: splitByte, endByte: byteLength, tokens: countTokens(sectionText.slice(split)) },
  ]
}

function count(
  database: ReturnType<typeof openResourceDatabase>,
  table: "search_fts" | "search_vec" | "embedding_cache",
): number {
  const row = database.query(`SELECT count(*) AS count FROM ${table}`).get() as {
    readonly count: number | bigint
  }
  return Number(row.count)
}

test("current Markdown indexing builds Section-bounded fragments, FTS rows, vectors, and reusable cache", () => {
  const database = openResourceDatabase(":memory:")
  try {
    const id = createMarkdownFixture(database)
    indexCurrentResourceVersion(database, id, model(), { fragmenter })

    const units = listIndexUnitRecords(database, id)
    expect(units.map(({ unitKind, sectionIndex }) => ({ unitKind, sectionIndex }))).toEqual([
      { unitKind: "resource", sectionIndex: undefined },
      { unitKind: "section", sectionIndex: 0 },
      { unitKind: "fragment", sectionIndex: 0 },
      { unitKind: "fragment", sectionIndex: 0 },
      { unitKind: "section", sectionIndex: 1 },
      { unitKind: "fragment", sectionIndex: 1 },
    ])
    expect(count(database, "search_fts")).toBe(2)
    expect(count(database, "search_vec")).toBe(6)
    expect(count(database, "embedding_cache")).toBe(5)

    indexCurrentResourceVersion(database, id, model(), { fragmenter })
    expect(listIndexUnitRecords(database, id)).toHaveLength(6)
    expect(count(database, "search_fts")).toBe(2)
    expect(count(database, "search_vec")).toBe(6)
    expect(count(database, "embedding_cache")).toBe(5)
  } finally {
    database.close()
  }
})

test("index replacement keeps only the current Version searchable while retaining cache rows", () => {
  const database = openResourceDatabase(":memory:")
  try {
    const id = createMarkdownFixture(database)
    indexCurrentResourceVersion(database, id, model(), { fragmenter })
    const cacheBefore = count(database, "embedding_cache")

    storeMarkdownVersion(database, id, 2, "# Changed\nnew material\n")
    database.query("UPDATE resources SET current_version = 2 WHERE id = ?").run(id)
    indexCurrentResourceVersion(database, id, model(), { fragmenter })

    const units = listIndexUnitRecords(database, id)
    expect(new Set(units.map(({ version }) => version))).toEqual(new Set([2]))
    expect(count(database, "embedding_cache")).toBeGreaterThan(cacheBefore)
  } finally {
    database.close()
  }
})

test("invalid Fragment range fails before current searchable membership is replaced", () => {
  const database = openResourceDatabase(":memory:")
  try {
    const id = createMarkdownFixture(database)
    indexCurrentResourceVersion(database, id, model(), { fragmenter })
    const before = listIndexUnitRecords(database, id).map(({ unitKey }) => unitKey)

    expect(() =>
      indexCurrentResourceVersion(database, id, model(), {
        fragmenter(sectionText, section) {
          return [{
            startByte: 0,
            endByte: new TextEncoder().encode(sectionText).length + 1,
            tokens: section.tokens,
          }]
        },
      }),
    ).toThrow("inside its Section")

    expect(listIndexUnitRecords(database, id).map(({ unitKey }) => unitKey)).toEqual(before)
  } finally {
    database.close()
  }
})

test("JSON gets lexical current-Version membership but no semantic vector rows", () => {
  const database = openResourceDatabase(":memory:")
  try {
    const id = "index-json-resource000"
    allocateID(database, id)
    const spaceID = ensureResourceSpace(database, selfSpace("A"))
    insertResourceRecord(database, {
      id,
      spaceID,
      rootSessionID: "A",
      createdAt: "2026-09-19T00:00:00.000Z",
      currentVersion: 1,
    })
    const body = '{"name":"alpha","enabled":true}'
    insertResourceVersionRecord(database, {
      resourceID: id,
      version: 1,
      body,
      mime: "application/json",
      versionCreatedAt: "2026-09-19T01:00:00.000Z",
      tokens: countTokens(body),
      lines: 1,
    })

    indexCurrentResourceVersion(database, id, model())
    expect(listIndexUnitRecords(database, id).map(({ unitKind }) => unitKind)).toEqual(["json"])
    expect(count(database, "search_fts")).toBe(1)
    expect(count(database, "search_vec")).toBe(0)
    expect(count(database, "embedding_cache")).toBe(0)
  } finally {
    database.close()
  }
})

test("stale vector rows cannot consume current semantic candidate slots", () => {
  const database = openResourceDatabase(":memory:")
  try {
    const id = createMarkdownFixture(database)
    const embeddingModel = model()
    indexCurrentResourceVersion(database, id, embeddingModel, { fragmenter })

    const spaceID = ensureResourceSpace(database, selfSpace("A"))
    const queryEmbedding = encodeSemanticText(embeddingModel, "stale-vector-probe")
    database
      .query(
        `INSERT INTO search_vec(index_unit_id, space_id, unit_kind, embedding)
         VALUES (?, ?, ?, vec_f32(?))`,
      )
      .run(999_999, spaceID, INDEX_UNIT_KIND.section, queryEmbedding)

    expect(findSemanticCandidates(database, spaceID, queryEmbedding)).toHaveLength(6)
    expect(
      findSemanticCandidates(database, spaceID, queryEmbedding, INDEX_UNIT_KIND.section),
    ).toHaveLength(2)
  } finally {
    database.close()
  }
})
