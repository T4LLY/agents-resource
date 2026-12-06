import { expect, test } from "bun:test"

import { ResourceSessionNotFoundError } from "../src/auth/authorize.js"
import { edgeSpace, selfSpace } from "../src/auth/space.js"
import { extractMarkdownSections } from "../src/document/markdown.js"
import type { Model2VecModel } from "../src/resource/semantic-id/model2vec.js"
import { indexCurrentResourceVersion } from "../src/resource/version.js"
import { findLexicalCandidates } from "../src/search/lexical.js"
import { findSimilarResources } from "../src/search/like.js"
import { queryResources } from "../src/search/query.js"
import { embeddingProfile } from "../src/search/semantic.js"
import { reciprocalRankFusion } from "../src/search/rank.js"
import { openResourceDatabase } from "../src/storage/database.js"
import {
  ensureResourceSpace,
  insertResourceRecord,
  insertResourceSectionRecords,
  insertResourceVersionRecord,
} from "../src/storage/repository.js"

const countTokens = (source: string): number => Array.from(source).length

function normalized(values: readonly number[]): Float64Array {
  const output = new Float64Array(256)
  for (let index = 0; index < values.length; index += 1) output[index] = values[index]!
  let squared = 0
  for (const value of output) squared += value * value
  const norm = Math.sqrt(squared)
  if (norm === 0) return output
  for (let index = 0; index < output.length; index += 1) {
    const value = output[index]
    if (value === undefined) throw new Error(`Missing normalized value at index ${index}`)
    output[index] = value / norm
  }
  return output
}

function model(): Model2VecModel {
  return {
    modelID: "ranking-test-model",
    embeddingFingerprint: "test-encoder-v1",
    dimensions: 256,
    tokens: [],
    encode(text) {
      const lower = text.toLowerCase()
      return normalized([
        lower.includes("alpha") ? 1 : 0,
        lower.includes("beta") ? 1 : 0,
        lower.includes("gamma") ? 1 : 0,
        0.01,
      ])
    },
    effectiveVocabularyVector() {
      throw new Error("not used by ranking tests")
    },
  }
}

function allocateID(
  database: ReturnType<typeof openResourceDatabase>,
  id: string,
): void {
  database
    .query(
      `INSERT INTO resource_id_allocations(resource_id, prefix, ordinal)
       VALUES (?, ?, 0)`,
    )
    .run(id, id)
}

function storeMarkdown(
  database: ReturnType<typeof openResourceDatabase>,
  id: string,
  space: ReturnType<typeof selfSpace> | ReturnType<typeof edgeSpace>,
  body: string,
): void {
  allocateID(database, id)
  const spaceID = ensureResourceSpace(database, space)
  insertResourceRecord(database, {
    id,
    spaceID,
    rootSessionID: "A",
    createdAt: "2026-09-19T00:00:00.000Z",
    currentVersion: 1,
  })
  insertResourceVersionRecord(database, {
    resourceID: id,
    version: 1,
    body,
    mime: "text/markdown",
    versionCreatedAt: "2026-09-19T00:00:01.000Z",
    tokens: countTokens(body),
    lines: body.split(/\r\n|\r|\n/u).length,
  })
  const sections = extractMarkdownSections(body, countTokens)
  insertResourceSectionRecords(
    database,
    sections.map((section) => ({ resourceID: id, version: 1, ...section })),
  )
  indexCurrentResourceVersion(database, id, model())
}

function storeJson(
  database: ReturnType<typeof openResourceDatabase>,
  id: string,
  space: ReturnType<typeof selfSpace> | ReturnType<typeof edgeSpace>,
  body: string,
): void {
  allocateID(database, id)
  const spaceID = ensureResourceSpace(database, space)
  insertResourceRecord(database, {
    id,
    spaceID,
    rootSessionID: "A",
    createdAt: "2026-09-19T00:00:00.000Z",
    currentVersion: 1,
  })
  insertResourceVersionRecord(database, {
    resourceID: id,
    version: 1,
    body,
    mime: "application/json",
    versionCreatedAt: "2026-09-19T00:00:01.000Z",
    tokens: countTokens(body),
    lines: 1,
  })
  indexCurrentResourceVersion(database, id, model())
}

const topology = {
  async get(sessionID: string) {
    if (sessionID === "A") return { id: "A", parentID: "P" }
    if (sessionID === "C") return { id: "C", parentID: "A" }
    if (sessionID === "D") return { id: "D", parentID: "A" }
    if (sessionID === "S") return { id: "S", parentID: "P" }
    return { id: sessionID }
  },
}

const dependencies = {
  topology,
  model: model(),
  ranking: { rrfRankConstant: 60 },
}

test("RRF combines duplicate logical candidates without inventing a fixed constant", () => {
  const fused = reciprocalRankFusion(
    [
      [
        { key: "a", value: "a" },
        { key: "b", value: "b" },
      ],
      [
        { key: "b", value: "b" },
        { key: "a", value: "a" },
      ],
    ],
    60,
  )
  expect(fused.map(({ key }) => key)).toEqual(["a", "b"])
  expect(fused[0]!.score).toBe(fused[1]!.score)
})

test("scoped query searches only the authorized selected Space and keeps JSON lexical-only", async () => {
  const database = openResourceDatabase(":memory:")
  try {
    storeMarkdown(database, "child-alpha000", edgeSpace("A", "C"), "# Alpha\nalpha design\n")
    storeJson(database, "child-json000", edgeSpace("A", "C"), '{"label":"alpha json"}')
    storeMarkdown(database, "self-alpha000", selfSpace("A"), "# Alpha\nalpha self\n")
    storeMarkdown(database, "sibling-alpha000", edgeSpace("P", "S"), "# Alpha\nalpha sibling\n")

    const hits = await queryResources(
      database,
      "A",
      { scope: "child", child_id: "C", query: "alpha" },
      dependencies,
    )

    expect(new Set(hits.map((hit) => "id" in hit ? hit.id : ""))).toEqual(
      new Set(["child-alpha000", "child-json000"]),
    )
    expect(hits.every((hit) => !("id" in hit) || hit.id !== "self-alpha000")).toBe(true)
    expect(hits.every((hit) => !("id" in hit) || hit.id !== "sibling-alpha000")).toBe(true)
  } finally {
    database.close()
  }
})

test("query treats user text as literal input rather than FTS5 syntax", async () => {
  const database = openResourceDatabase(":memory:")
  try {
    storeMarkdown(
      database,
      "literal-fts-query000",
      selfSpace("A"),
      "# Error\nerror: something AND (quoted)\n",
    )

    const spaceID = ensureResourceSpace(database, selfSpace("A"))
    for (const query of [
      "error: something",
      "error AND",
      "(quoted)",
      '"error',
      "error^",
    ]) {
      expect(findLexicalCandidates(database, spaceID, query).length).toBeGreaterThan(0)
    }
    expect(findLexicalCandidates(database, spaceID, "   ")).toEqual([])
  } finally {
    database.close()
  }
})

test("single-Resource query returns Section references and rejects JSON", async () => {
  const database = openResourceDatabase(":memory:")
  try {
    storeMarkdown(
      database,
      "section-query000",
      selfSpace("A"),
      "# Alpha\nalpha authorization\n# Beta\nbeta rendering\n",
    )
    storeJson(database, "section-json000", selfSpace("A"), '{"alpha":true}')

    const hits = await queryResources(
      database,
      "A",
      { id: "section-query000", query: "alpha" },
      dependencies,
    )
    expect(hits[0]).toMatchObject({ section: 0 })
    expect(hits.every((hit) => !("id" in hit))).toBe(true)

    await expect(
      queryResources(
        database,
        "A",
        { id: "section-json000", query: "alpha" },
        dependencies,
      ),
    ).rejects.toThrow("Markdown")
  } finally {
    database.close()
  }
})

test("like searches self plus direct parent/children, excludes seed and sibling edge", async () => {
  const database = openResourceDatabase(":memory:")
  try {
    storeMarkdown(database, "seed-alpha000", selfSpace("A"), "# Seed\nalpha core\n")
    storeMarkdown(database, "parent-alpha000", edgeSpace("P", "A"), "# Parent\nalpha parent\n")
    storeMarkdown(database, "child-alpha000", edgeSpace("A", "C"), "# Child\nalpha child\n")
    storeMarkdown(database, "child-beta000", edgeSpace("A", "D"), "# Child\nbeta child\n")
    storeMarkdown(database, "sibling-alpha000", edgeSpace("P", "S"), "# Sibling\nalpha sibling\n")

    const hits = await findSimilarResources(
      database,
      "A",
      { id: "seed-alpha000" },
      dependencies,
    )
    const ids = hits.map(({ id }) => id)
    expect(ids).not.toContain("seed-alpha000")
    expect(ids).not.toContain("sibling-alpha000")
    expect(ids).toContain("parent-alpha000")
    expect(ids).toContain("child-alpha000")
    expect(ids).toContain("child-beta000")
    expect(hits[0]!.similarity).toBeGreaterThanOrEqual(hits.at(-1)!.similarity)
  } finally {
    database.close()
  }
})

test("like excludes only confirmed deleted child edges and retains other search spaces", async () => {
  const database = openResourceDatabase(":memory:")
  try {
    storeMarkdown(database, "seed-missing-child", selfSpace("A"), "# Seed\nalpha seed\n")
    storeMarkdown(database, "self-live-child", selfSpace("A"), "# Self\nalpha self\n")
    storeMarkdown(database, "parent-live-child", edgeSpace("P", "A"), "# Parent\nalpha parent\n")
    storeMarkdown(database, "child-live-child", edgeSpace("A", "C"), "# Child\nalpha child\n")
    storeMarkdown(database, "child-deleted", edgeSpace("A", "D"), "# Deleted\nalpha deleted\n")
    storeMarkdown(database, "child-reparented", edgeSpace("A", "R"), "# Reparented\nalpha moved\n")

    const checked: string[] = []
    const checkedTopology = {
      async get(sessionID: string) {
        checked.push(sessionID)
        if (sessionID === "D") throw new ResourceSessionNotFoundError("D")
        if (sessionID === "A") return { id: "A", parentID: "P" }
        if (sessionID === "C") return { id: "C", parentID: "A" }
        if (sessionID === "R") return { id: "R", parentID: "someone-else" }
        return { id: sessionID }
      },
    }
    const hits = await findSimilarResources(database, "A", { id: "seed-missing-child" }, {
      model: model(), topology: checkedTopology,
    })
    const ids = hits.map(({ id }) => id)
    expect(checked).toContain("D")
    expect(checked).toContain("C")
    expect(ids).toContain("self-live-child")
    expect(ids).toContain("parent-live-child")
    expect(ids).toContain("child-live-child")
    expect(ids).not.toContain("child-deleted")
    expect(ids).not.toContain("child-reparented")
  } finally {
    database.close()
  }
})

test("like fails closed on unconfirmed child errors and missing caller", async () => {
  const database = openResourceDatabase(":memory:")
  try {
    storeMarkdown(database, "seed-failure-child", selfSpace("A"), "# Seed\nalpha seed\n")
    storeMarkdown(database, "self-failure-child", selfSpace("A"), "# Self\nalpha self\n")
    storeMarkdown(database, "child-failure-child", edgeSpace("A", "D"), "# Child\nalpha child\n")
    const transient = new Error("transport unavailable")
    await expect(findSimilarResources(database, "A", { id: "seed-failure-child" }, {
      model: model(),
      topology: {
        async get(sessionID) {
          if (sessionID === "D") throw transient
          return { id: sessionID }
        },
      },
    })).rejects.toBe(transient)

    await expect(findSimilarResources(database, "A", { id: "seed-failure-child" }, {
      model: model(),
      topology: {
        async get(sessionID) {
          if (sessionID === "A") throw new ResourceSessionNotFoundError("A")
          return { id: sessionID, parentID: "A" }
        },
      },
    })).rejects.toBeInstanceOf(ResourceSessionNotFoundError)

    await expect(findSimilarResources(database, "A", { id: "seed-failure-child" }, {
      model: model(),
      topology: {
        async get(sessionID) {
          if (sessionID === "D") throw new ResourceSessionNotFoundError("different-id")
          return { id: sessionID }
        },
      },
    })).rejects.toBeInstanceOf(ResourceSessionNotFoundError)
  } finally {
    database.close()
  }
})

test("like returns fixed pages of 10 after ranking and Resource deduplication", async () => {
  const database = openResourceDatabase(":memory:")
  try {
    storeMarkdown(database, "page-seed000", selfSpace("A"), "# Seed\nalpha seed\n")
    for (let index = 0; index < 12; index += 1) {
      storeMarkdown(
        database,
        `page-candidate${String(index).padStart(2, "0")}`,
        selfSpace("A"),
        `# Candidate ${index}\nalpha candidate\n`,
      )
    }

    const first = await findSimilarResources(
      database,
      "A",
      { id: "page-seed000" },
      dependencies,
    )
    const second = await findSimilarResources(
      database,
      "A",
      { id: "page-seed000", offset: 10 },
      dependencies,
    )
    const shifted = await findSimilarResources(
      database,
      "A",
      { id: "page-seed000", offset: 1 },
      dependencies,
    )

    expect(first).toHaveLength(10)
    expect(second).toHaveLength(2)
    expect(shifted).toHaveLength(10)
    expect(shifted[0]!.id).toBe(first[1]!.id)
    expect(new Set([...first, ...second].map(({ id }) => id)).size).toBe(12)
    expect(first.every(({ id }) => second.every((hit) => hit.id !== id))).toBe(true)
    expect(await findSimilarResources(
      database,
      "A",
      { id: "page-seed000", offset: 12 },
      dependencies,
    )).toEqual([])
    await expect(findSimilarResources(
      database,
      "A",
      { id: "page-seed000", offset: -1 },
      dependencies,
    )).rejects.toThrow("offset")
  } finally {
    database.close()
  }
})

test("section like compares Section embeddings and returns the best Section per Resource", async () => {
  const database = openResourceDatabase(":memory:")
  try {
    storeMarkdown(
      database,
      "seed-sections000",
      selfSpace("A"),
      "# Alpha\nalpha seed\n# Beta\nbeta seed\n",
    )
    storeMarkdown(
      database,
      "candidate-sections000",
      edgeSpace("A", "C"),
      "# Alpha\nalpha candidate\n# Beta\nbeta candidate\n",
    )

    const hits = await findSimilarResources(
      database,
      "A",
      { id: "seed-sections000", section: 0 },
      dependencies,
    )
    expect(hits[0]).toMatchObject({ id: "candidate-sections000", section: 0 })
    expect(hits.filter(({ id }) => id === "candidate-sections000")).toHaveLength(1)
  } finally {
    database.close()
  }
})

test("query and like refresh only currently authorized spaces for a changed embedding profile", async () => {
  const database = openResourceDatabase(":memory:")
  try {
    storeMarkdown(database, "refresh-seed", selfSpace("A"), "# alpha\nseed")
    storeMarkdown(database, "refresh-peer", edgeSpace("A", "C"), "# alpha\npeer")
    storeMarkdown(database, "refresh-private", selfSpace("S"), "# alpha\nprivate")
    const active = { ...model(), embeddingFingerprint: "test-encoder-v2" }
    const next = { ...dependencies, model: active }
    const profiles = (id: string) => database.query("SELECT DISTINCT embedding_profile FROM index_units WHERE resource_id = ?").all(id)
    await queryResources(database, "A", { scope: "self", query: "alpha" }, next)
    expect(profiles("refresh-seed")).toEqual([{ embedding_profile: embeddingProfile(active) }])
    expect(profiles("refresh-peer")).toEqual([{ embedding_profile: embeddingProfile(model()) }])
    const hits = await findSimilarResources(database, "A", { id: "refresh-seed" }, next)
    expect(hits.map(({ id }) => id)).toEqual(["refresh-peer"])
    expect(profiles("refresh-peer")).toEqual([{ embedding_profile: embeddingProfile(active) }])
    expect(profiles("refresh-private")).toEqual([{ embedding_profile: embeddingProfile(model()) }])
  } finally {
    database.close()
  }
})

test("like ranks by direction rather than embedding magnitude", async () => {
  const database = openResourceDatabase(":memory:")
  try {
    storeMarkdown(database, "seed", selfSpace("A"), "seed")
    storeMarkdown(database, "parallel", selfSpace("A"), "parallel")
    storeMarkdown(database, "angled", selfSpace("A"), "angled")
    const scaled: Model2VecModel = {
      ...model(), embeddingFingerprint: "non-unit-encoder",
      encode(text) {
        const vector = new Float64Array(256)
        vector[0] = text === "parallel" ? 100 : 1
        if (text === "angled") vector[1] = 1
        return vector
      },
    }
    const hits = await findSimilarResources(database, "A", { id: "seed" }, { topology, model: scaled })
    expect(hits.map(({ id }) => id)).toEqual(["parallel", "angled"])
    expect(hits[0]!.similarity).toBeCloseTo(1)
    expect(hits[1]!.similarity).toBeCloseTo(Math.SQRT1_2)
  } finally { database.close() }
})
