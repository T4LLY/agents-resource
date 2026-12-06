import { expect, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import type { Model2VecModel } from "../src/resource/semantic-id/model2vec.js"
import {
  prepareResourceVersionContent,
  prepareResourceVersionIndex,
  readAuthorizedResourceVersion,
  readAuthorizedResourceVersionMetadata,
  replaceResourceVersionIndex,
} from "../src/resource/version.js"
import { PotionSemanticBaseGenerator } from "../src/resource/semantic-id/tags.js"
import {
  getResourceRecord,
  getResourceVersionRecord,
  insertResourceSectionRecords,
  insertResourceVersionRecord,
  updateResourceCurrentVersion,
} from "../src/storage/repository.js"
import { openResourceDatabase, withImmediateTransaction } from "../src/storage/database.js"
import { applyResourceDiff } from "../src/tools/apply.js"
import { storeResource } from "../src/tools/store.js"
import { queryResources } from "../src/search/query.js"
import type { SessionTopology } from "../src/auth/authorize.js"

const countTokens = (source: string): number => Array.from(source).length

function model(): Model2VecModel {
  const tokens = ["node", "graph", "python", "resource"] as const
  return {
    modelID: "query-concurrency-test",
    embeddingFingerprint: "test-encoder-v1",
    dimensions: 256,
    tokens,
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

function resourceTopology(parentID = "A"): SessionTopology {
  return {
    async get(sessionID) {
      return sessionID === "C" ? { id: "C", parentID } : { id: sessionID }
    },
  }
}

function dependencies(topology: SessionTopology, activeModel: Model2VecModel) {
  return {
    topology,
    countTokens,
    semanticIDs: new PotionSemanticBaseGenerator(activeModel),
    model: activeModel,
    ranking: { rrfRankConstant: 60 },
  }
}

test("single-Resource query returns current sections when apply overlaps child authorization", async () => {
  const database = openResourceDatabase(":memory:")
  const activeModel = model()
  const stored = await storeResource(database, "A", {
    scope: "child",
    child_id: "C",
    content: "# Existing\nold marker\n",
  }, dependencies(resourceTopology(), activeModel))

  let releaseAuthorization!: () => void
  const authorizationGate = new Promise<void>((resolve) => {
    releaseAuthorization = resolve
  })
  let childAuthorizationCalls = 0
  const gatedTopology: SessionTopology = {
    async get(sessionID) {
      if (sessionID !== "C") return { id: sessionID }
      childAuthorizationCalls += 1
      if (childAuthorizationCalls === 1) await authorizationGate
      return { id: "C", parentID: "A" }
    },
  }

  try {
    const queryDependencies = dependencies(gatedTopology, activeModel)
    const pendingQuery = queryResources(
      database,
      "A",
      { id: stored.id, query: "needle" },
      queryDependencies,
    )

    expect(childAuthorizationCalls).toBe(1)
    await applyResourceDiff(database, "A", {
      id: stored.id,
      diff: "@@ -1,2 +1,2 @@\n # Existing\n-old marker\n+needle current\n",
    }, queryDependencies)
    releaseAuthorization()

    const hits = await pendingQuery
    expect(hits).toMatchObject([{ section: 0 }])
    expect(getResourceRecord(database, stored.id)?.currentVersion).toBe(2)
    expect(getResourceVersionRecord(database, stored.id, 2)?.body).toBe(
      "# Existing\nneedle current\n",
    )

    const historical = await readAuthorizedResourceVersion(
      database,
      "A",
      stored.id,
      resourceTopology(),
      1,
    )
    expect(historical.version.body).toBe("# Existing\nold marker\n")
  } finally {
    releaseAuthorization()
    database.close()
  }
})

test("single-Resource query rejects a child edge that is no longer authorized", async () => {
  const database = openResourceDatabase(":memory:")
  const activeModel = model()
  try {
    const stored = await storeResource(database, "A", {
      scope: "child",
      child_id: "C",
      content: "# Existing\nneedle\n",
    }, dependencies(resourceTopology(), activeModel))

    await expect(queryResources(
      database,
      "A",
      { id: stored.id, query: "needle" },
      dependencies(resourceTopology("S"), activeModel),
    )).rejects.toThrow("direct child edge")
  } finally {
    database.close()
  }
})

test("current body and metadata are reselected after suspended authorization", async () => {
  const database = openResourceDatabase(":memory:")
  const activeModel = model()
  const deps = dependencies(resourceTopology(), activeModel)
  let release!: () => void
  const gate = new Promise<void>((resolve) => { release = resolve })
  try {
    const stored = await storeResource(database, "A", {
      scope: "child", child_id: "C", content: "# Existing\nold marker\n",
    }, deps)
    const gated: SessionTopology = {
      async get(id) {
        if (id === "C") await gate
        return resourceTopology().get(id)
      },
    }
    const body = readAuthorizedResourceVersion(database, "A", stored.id, gated)
    const metadata = readAuthorizedResourceVersionMetadata(database, "A", stored.id, gated)
    const historical = readAuthorizedResourceVersion(database, "A", stored.id, gated, 1)
    await applyResourceDiff(database, "A", {
      id: stored.id,
      diff: "@@ -1,2 +1,2 @@\n # Existing\n-old marker\n+new marker\n",
    }, deps)
    release()
    expect((await body).version.body).toBe("# Existing\nnew marker\n")
    expect((await metadata).version.version).toBe(2)
    expect((await historical).version.version).toBe(1)
  } finally {
    release()
    database.close()
  }
})

test("apply rejects an edge revoked after initial authorization", async () => {
  const database = openResourceDatabase(":memory:")
  const activeModel = model()
  try {
    const stored = await storeResource(database, "A", {
      scope: "child", child_id: "C", content: "# Existing\nold marker\n",
    }, dependencies(resourceTopology(), activeModel))
    let inspections = 0
    const revoked: SessionTopology = {
      async get(id) {
        if (id !== "C") return { id }
        return { id, parentID: ++inspections === 1 ? "A" : "B" }
      },
    }
    await expect(applyResourceDiff(database, "A", {
      id: stored.id,
      diff: "@@ -1,2 +1,2 @@\n # Existing\n-old marker\n+new marker\n",
    }, dependencies(revoked, activeModel))).rejects.toThrow("direct child edge")
    expect(getResourceRecord(database, stored.id)?.currentVersion).toBe(1)
    expect(getResourceVersionRecord(database, stored.id, 2)).toBeUndefined()
  } finally {
    database.close()
  }
})


test("single-Resource query selects the version after a second connection commits before its snapshot", async () => {
  const root = mkdtempSync(join(tmpdir(), "resource-query-snapshot-"))
  const path = join(root, "resources.db")
  const database = openResourceDatabase(path)
  const writer = openResourceDatabase(path)
  const activeModel = model()
  try {
    const deps = dependencies(resourceTopology(), activeModel)
    const stored = await storeResource(database, "A", {
      scope: "self", content: "# Old\nold marker\n",
    }, deps)
    const content = prepareResourceVersionContent("# New\nneedle current\n", countTokens)
    const version = {
      resourceID: stored.id, version: 2, body: content.body, mime: content.mime,
      versionCreatedAt: "2026-10-08T00:00:00Z", tokens: content.tokens, lines: content.lines,
    }
    const sections = content.sections.map((section) => ({ ...section, resourceID: stored.id, version: 2 }))
    const prepared = prepareResourceVersionIndex(writer, version, sections, activeModel)
    let committed = false
    const interleavedModel: Model2VecModel = {
      ...activeModel,
      get embeddingFingerprint() {
        // Profile construction is before the retrieval transaction. Commit at
        // that exact boundary through the independent writer connection.
        if (!committed) {
          withImmediateTransaction(writer, () => {
            insertResourceVersionRecord(writer, version)
            insertResourceSectionRecords(writer, sections)
            updateResourceCurrentVersion(writer, stored.id, 1, 2)
            replaceResourceVersionIndex(writer, stored.id, version, prepared)
          })
          committed = true
        }
        return activeModel.embeddingFingerprint
      },
    }
    const hits = await queryResources(database, "A", { id: stored.id, query: "needle" }, {
      ...deps, model: interleavedModel,
    })
    expect(committed).toBe(true)
    expect(hits).toMatchObject([{ section: 0 }])
  } finally {
    try {
      writer.close(true)
    } finally {
      database.close(true)
    }
    rmSync(root, { recursive: true, force: true })
  }
})
