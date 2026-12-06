import { formatPublicResourceID } from "../src/resource/public-id.js"
import { expect, test } from "bun:test"

import type { Model2VecModel } from "../src/resource/semantic-id/model2vec.js"
import { PotionSemanticBaseGenerator } from "../src/resource/semantic-id/tags.js"
import {
  getResourceRecord,
  getResourceVersionRecord,
  listIndexUnitRecords,
} from "../src/storage/repository.js"
import { openResourceDatabase } from "../src/storage/database.js"
import { applyResourceDiff, createApplyResourceTool } from "../src/tools/apply.js"
import { createStoreResourceTool, storeResource } from "../src/tools/store.js"

const countTokens = (source: string): number => Array.from(source).length

function model(onEncode: () => void = () => {}): Model2VecModel {
  const tokens = ["node", "graph", "python", "resource"] as const
  return {
    modelID: "write-cancellation-test-model",
    embeddingFingerprint: "test-encoder-v1",
    dimensions: 256,
    tokens,
    encode() {
      onEncode()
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

function gatedTopology() {
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  return {
    topology: {
      async get(sessionID: string) {
        if (sessionID === "C") await gate
        return sessionID === "C"
          ? { id: "C", parentID: "A" }
          : { id: sessionID, ...(sessionID === "A" ? { parentID: "P" } : {}) }
      },
      async children() {
        return [{ id: "C", parentID: "A" }]
      },
    },
    release() {
      release()
    },
  }
}

function dependencies(topology: ReturnType<typeof gatedTopology>["topology"], activeModel: Model2VecModel) {
  return {
    topology,
    countTokens,
    semanticIDs: new PotionSemanticBaseGenerator(activeModel),
    model: activeModel,
  }
}

function mutationSnapshot(database: ReturnType<typeof openResourceDatabase>) {
  const tables = [
    "spaces",
    "resources",
    "resource_versions",
    "sections",
    "resource_id_allocations",
    "index_units",
    "search_fts",
    "search_vec",
    "embedding_cache",
  ] as const
  return Object.fromEntries(tables.map((table) => {
    const row = database.query(`SELECT COUNT(*) AS count FROM ${table}`).get() as { readonly count: number }
    return [table, row.count]
  }))
}

async function seedChildResource(
  database: ReturnType<typeof openResourceDatabase>,
  activeModel: Model2VecModel,
) {
  const topology = {
    async get(sessionID: string) {
      return sessionID === "C"
        ? { id: "C", parentID: "A" }
        : { id: sessionID, ...(sessionID === "A" ? { parentID: "P" } : {}) }
    },
    async children() {
      return [{ id: "C", parentID: "A" }]
    },
  }
  return storeResource(database, "A", {
    scope: "child",
    child_id: "C",
    content: "# Original\nversion one\n",
  }, {
    topology,
    countTokens,
    semanticIDs: new PotionSemanticBaseGenerator(activeModel),
    model: activeModel,
  })
}

test("store tool cancellation during child authorization leaves no persisted writes", async () => {
  const database = openResourceDatabase(":memory:")
  let encodeCalls = 0
  const activeModel = model(() => {
    encodeCalls += 1
  })
  const gate = gatedTopology()
  const baseDependencies = dependencies(gate.topology, activeModel)
  const tool = createStoreResourceTool(database, baseDependencies)
  const before = mutationSnapshot(database)
  const controller = new AbortController()
  const reason = new Error("cancelled store authorization")

  try {
    const pending = tool.execute(
      { scope: "child", child_id: "C", content: "# Never stored\n" },
      { sessionID: "A", abort: controller.signal },
    )
    controller.abort(reason)
    gate.release()

    await expect(pending).rejects.toBe(reason)
    expect(mutationSnapshot(database)).toEqual(before)
    expect(encodeCalls).toBe(0)
  } finally {
    database.close()
  }
})

test("apply tool cancellation during child authorization preserves current version and all indexes", async () => {
  const database = openResourceDatabase(":memory:")
  const activeModel = model()
  const stored = await seedChildResource(database, activeModel)
  const beforeSnapshot = mutationSnapshot(database)
  const beforeUnits = listIndexUnitRecords(database, stored.id)
  const beforeBody = getResourceVersionRecord(database, stored.id, 1)?.body
  const gate = gatedTopology()
  const baseDependencies = dependencies(gate.topology, activeModel)
  const tool = createApplyResourceTool(database, baseDependencies)
  const controller = new AbortController()
  const reason = new Error("cancelled apply authorization")

  try {
    const pending = tool.execute(
      {
        id: formatPublicResourceID(stored.id),
        diff: "@@ -1,2 +1,2 @@\n # Original\n-version one\n+version two\n",
      },
      { sessionID: "A", abort: controller.signal },
    )
    controller.abort(reason)
    gate.release()

    await expect(pending).rejects.toBe(reason)
    expect(getResourceRecord(database, stored.id)?.currentVersion).toBe(1)
    expect(getResourceVersionRecord(database, stored.id, 1)?.body).toBe(beforeBody)
    expect(getResourceVersionRecord(database, stored.id, 2)).toBeUndefined()
    expect(listIndexUnitRecords(database, stored.id)).toEqual(beforeUnits)
    expect(mutationSnapshot(database)).toEqual(beforeSnapshot)
  } finally {
    database.close()
  }
})

test("pre-aborted direct store and apply calls perform no writes", async () => {
  const database = openResourceDatabase(":memory:")
  const activeModel = model()
  const directTopology = {
    async get(sessionID: string) {
      return sessionID === "C"
        ? { id: "C", parentID: "A" }
        : { id: sessionID, ...(sessionID === "A" ? { parentID: "P" } : {}) }
    },
    async children() {
      return [{ id: "C", parentID: "A" }]
    },
  }
  const controller = new AbortController()
  const reason = new Error("already cancelled")
  controller.abort(reason)

  try {
    const baseDependencies = {
      topology: directTopology,
      countTokens,
      semanticIDs: new PotionSemanticBaseGenerator(activeModel),
      model: activeModel,
    }
    const beforeStore = mutationSnapshot(database)
    await expect(storeResource(database, "A", {
      scope: "child",
      child_id: "C",
      content: "# Direct store cancelled\n",
    }, { ...baseDependencies, abort: controller.signal })).rejects.toBe(reason)
    expect(mutationSnapshot(database)).toEqual(beforeStore)

    const seed = await seedChildResource(database, activeModel)
    const beforeApply = mutationSnapshot(database)
    const beforeUnits = listIndexUnitRecords(database, seed.id)
    await expect(applyResourceDiff(database, "A", {
        id: seed.id,
        diff: "@@ -1,2 +1,2 @@\n # Original\n-version one\n+version two\n",
      }, { ...baseDependencies, abort: controller.signal })).rejects.toBe(reason)
    expect(getResourceRecord(database, seed.id)?.currentVersion).toBe(1)
    expect(getResourceVersionRecord(database, seed.id, 2)).toBeUndefined()
    expect(listIndexUnitRecords(database, seed.id)).toEqual(beforeUnits)
    expect(mutationSnapshot(database)).toEqual(beforeApply)
  } finally {
    database.close()
  }
})
