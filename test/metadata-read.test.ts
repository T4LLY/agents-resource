import { expect, test } from "bun:test"
import type { Database } from "bun:sqlite"

import { selfSpace } from "../src/auth/space.js"
import { extractMarkdownSections } from "../src/document/markdown.js"
import type { Model2VecModel } from "../src/resource/semantic-id/model2vec.js"
import { PotionSemanticBaseGenerator } from "../src/resource/semantic-id/tags.js"
import { formatPublicLocalTimestamp } from "../src/resource/version.js"
import { queryResources } from "../src/search/query.js"
import { openResourceDatabase } from "../src/storage/database.js"
import {
  ensureResourceSpace,
  insertResourceRecord,
  insertResourceSectionRecords,
  insertResourceVersionRecord,
  getResourceVersionMetadataRecord,
} from "../src/storage/repository.js"
import { getResourceInfo } from "../src/tools/info.js"
import { listResourceSections } from "../src/tools/sections.js"
import { storeResource } from "../src/tools/store.js"

const countTokens = (source: string): number => Array.from(source).length

const topology = {
  async get(sessionID: string) {
    return { id: sessionID }
  },
}

function observeQueries(database: Database): {
  readonly database: Database
  readonly statements: string[]
} {
  const statements: string[] = []
  const observed = new Proxy(database, {
    get(target, property) {
      const member = Reflect.get(target, property, target) as unknown
      if ((property === "query" || property === "prepare") && typeof member === "function") {
        return (sql: string, ...args: unknown[]) => {
          statements.push(sql)
          return Reflect.apply(member, target, [sql, ...args])
        }
      }
      return typeof member === "function" ? member.bind(target) : member
    },
  })
  return { database: observed, statements }
}

function model(): Model2VecModel {
  return {
    modelID: "metadata-read-test",
    embeddingFingerprint: "test-encoder-v1",
    dimensions: 256,
    tokens: ["node", "graph", "python", "resource"],
    encode() {
      const output = new Float64Array(256)
      output[0] = 1
      return output
    },
    effectiveVocabularyVector(tokenID, target) {
      target.fill(0)
      target[tokenID] = 1
    },
  }
}

async function measureDecodedBytes<T>(operation: () => Promise<T>): Promise<{
  readonly value: T
  readonly bytes: number
}> {
  const originalDecode = TextDecoder.prototype.decode
  let bytes = 0
  TextDecoder.prototype.decode = function (...args: Parameters<typeof originalDecode>): string {
    const [input] = args
    if (input !== undefined) bytes += input.byteLength
    return originalDecode.apply(this, args)
  }
  try {
    return { value: await operation(), bytes }
  } finally {
    TextDecoder.prototype.decode = originalDecode
  }
}

function createMetadataFixture(database: ReturnType<typeof openResourceDatabase>): string {
  const id = "metadata-resource000"
  const spaceID = ensureResourceSpace(database, selfSpace("A"))
  database
    .query("INSERT INTO resource_id_allocations(resource_id, prefix, ordinal) VALUES (?, ?, 0)")
    .run(id, "metadata-resource")
  insertResourceRecord(database, {
    id,
    spaceID,
    rootSessionID: "A",
    createdAt: "2026-09-19T08:00:00.000Z",
    currentVersion: 2,
  })

  const oldBody = `# Old One\n${"a".repeat(1024)}\n# Old Two\nend\n`
  const oldSections = extractMarkdownSections(oldBody, countTokens)
  const currentBody = `{"payload":"${"x".repeat(1_000_000)}"}`
  for (const record of [
    {
      resourceID: id,
      version: 1,
      body: oldBody,
      mime: "text/markdown" as const,
      versionCreatedAt: "2026-09-19T08:01:00.000Z",
      tokens: countTokens(oldBody),
      lines: 5,
    },
    {
      resourceID: id,
      version: 2,
      body: currentBody,
      mime: "application/json" as const,
      versionCreatedAt: "2026-09-20T08:01:00.000Z",
      tokens: countTokens(currentBody),
      lines: 1,
    },
  ]) {
    insertResourceVersionRecord(database, record)
  }
  insertResourceSectionRecords(
    database,
    oldSections.map((section) => ({ resourceID: id, version: 1, ...section })),
  )
  return id
}

test("info and sections select current or historical metadata without decoding bodies", async () => {
  const database = openResourceDatabase(":memory:")
  try {
    const id = createMetadataFixture(database)
    const observed = observeQueries(database)
    const measured = await measureDecodedBytes(async () => ({
      currentInfo: await getResourceInfo(observed.database, "A", id, topology),
      oldInfo: await getResourceInfo(observed.database, "A", id, topology, 1),
      currentSections: await listResourceSections(observed.database, "A", id, topology),
      oldSections: await listResourceSections(observed.database, "A", id, topology, 1),
    }))

    expect(measured.bytes).toBe(0)
    const versionQueries = observed.statements.filter((sql) => /FROM resource_versions/u.test(sql))
    expect(versionQueries).toHaveLength(4)
    expect(versionQueries.every((sql) => !/\braw_body\b/u.test(sql))).toBe(true)
    expect(measured.value.currentInfo).toMatchObject({ id, version: 2, mime: "application/json" })
    expect(measured.value.oldInfo).toMatchObject({ id, version: 1, mime: "text/markdown" })
    expect(measured.value.currentSections).toEqual({ section_count: 0, sections: [] })
    expect(measured.value.oldSections.sections.map(({ index, path }) => ({ index, path }))).toEqual([
      { index: 0, path: ["Old One"] },
      { index: 1, path: ["Old Two"] },
    ])
    expect(getResourceVersionMetadataRecord(database, id, 2)).toEqual({
      resourceID: id,
      version: 2,
      mime: "application/json",
      versionCreatedAt: "2026-09-20T08:01:00.000Z",
      tokens: countTokens(`{"payload":"${"x".repeat(1_000_000)}"}`),
      lines: 1,
    })
    expect(measured.value.currentInfo.created_at).toBe(
      formatPublicLocalTimestamp("2026-09-19T08:00:00.000Z"),
    )
  } finally {
    database.close()
  }
})

test("denied metadata access does not decode the Resource body", async () => {
  const database = openResourceDatabase(":memory:")
  try {
    const id = createMetadataFixture(database)
    const measured = await measureDecodedBytes(async () => {
      await expect(getResourceInfo(database, "B", id, topology)).rejects.toThrow()
      await expect(listResourceSections(database, "B", id, topology)).rejects.toThrow()
    })
    expect(measured.bytes).toBe(0)
  } finally {
    database.close()
  }
})

test("single-Resource query retrieves current indexed sections without decoding its body", async () => {
  const database = openResourceDatabase(":memory:")
  const activeModel = model()
  const dependencies = {
    topology,
    countTokens,
    semanticIDs: new PotionSemanticBaseGenerator(activeModel),
    model: activeModel,
    ranking: { rrfRankConstant: 60 },
  }
  try {
    const stored = await storeResource(database, "A", {
      scope: "self",
      content: `# Needle\nneedle ${"x".repeat(1_000_000)}\n# Other\nbody\n`,
    }, dependencies)
    const observed = observeQueries(database)
    const measured = await measureDecodedBytes(() => queryResources(
      observed.database,
      "A",
      { id: stored.id, query: "needle" },
      dependencies,
    ))

    expect(measured.bytes).toBe(0)
    const versionQueries = observed.statements.filter((sql) => /FROM resource_versions/u.test(sql))
    expect(versionQueries).toHaveLength(1)
    expect(versionQueries.every((sql) => !/\braw_body\b/u.test(sql))).toBe(true)
    expect(measured.value).toEqual(
      expect.arrayContaining([expect.objectContaining({ section: 0 })]),
    )
  } finally {
    database.close()
  }
})
