import { expect, test } from "bun:test"

import type { Model2VecModel } from "../src/resource/semantic-id/model2vec.js"
import { readAuthorizedResourceVersion } from "../src/resource/version.js"
import { PotionSemanticBaseGenerator } from "../src/resource/semantic-id/tags.js"
import { getResourceRecord, getResourceVersionRecord } from "../src/storage/repository.js"
import { openResourceDatabase } from "../src/storage/database.js"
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
    effectiveVocabularyVector(_tokenID, target) {
      target.fill(0)
      target[0] = 1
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
