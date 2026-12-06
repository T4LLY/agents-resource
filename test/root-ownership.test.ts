import { expect, test } from "bun:test"

import { resolveRootSessionID, type SessionTopology } from "../src/auth/authorize.js"
import type { Model2VecModel } from "../src/resource/semantic-id/model2vec.js"
import { PotionSemanticBaseGenerator } from "../src/resource/semantic-id/tags.js"
import { openResourceDatabase } from "../src/storage/database.js"
import { getResourceRecord } from "../src/storage/repository.js"
import { applyResourceDiff } from "../src/tools/apply.js"
import { storeResource } from "../src/tools/store.js"

const sessions = new Map([
  ["R", { id: "R" }],
  ["P", { id: "P", parentID: "R" }],
  ["A", { id: "A", parentID: "P" }],
  ["B", { id: "B", parentID: "A" }],
])

const topology: SessionTopology = {
  async get(sessionID) {
    const session = sessions.get(sessionID)
    if (session === undefined) throw new Error(`Session not found: ${sessionID}`)
    return session
  },
}

function model(): Model2VecModel {
  return {
    modelID: "root-ownership-test",
    embeddingFingerprint: "test-encoder-v1",
    dimensions: 256,
    tokens: ["node", "graph", "python", "resource"],
    encode() {
      const result = new Float64Array(256)
      result[0] = 1
      return result
    },
    effectiveVocabularyVector(tokenID, target) {
      target.fill(0)
      target[tokenID] = 1
    },
  }
}

function deps(sessionTopology: SessionTopology = topology) {
  const activeModel = model()
  return {
    topology: sessionTopology,
    countTokens: (text: string) => Array.from(text).length,
    semanticIDs: new PotionSemanticBaseGenerator(activeModel),
    model: activeModel,
  }
}

test("store persists the ultimate root for self, parent, and child scopes", async () => {
  const database = openResourceDatabase(":memory:")
  try {
    const dependencies = deps()
    const first = await storeResource(database, "B", {
      scope: "self", content: "# Original\ncontent\n",
    }, dependencies)
    const second = await storeResource(database, "B", {
      scope: "parent", content: "# Parent\nshared\n",
    }, dependencies)
    const third = await storeResource(database, "A", {
      scope: "child", child_id: "B", content: "# Child\nshared\n",
    }, dependencies)

    for (const resourceID of [first.id, second.id, third.id]) {
      expect(getResourceRecord(database, resourceID)?.rootSessionID).toBe("R")
    }
    const roots = database.query(
      "SELECT DISTINCT root_session_id FROM resources ORDER BY root_session_id",
    ).all() as { root_session_id: string }[]
    expect(roots).toEqual([{ root_session_id: "R" }])

    await applyResourceDiff(database, "B", {
      id: first.id,
      diff: "@@ -1,2 +1,2 @@\n # Original\n-content\n+changed\n",
    }, dependencies)
    expect(getResourceRecord(database, first.id)).toMatchObject({
      rootSessionID: "R",
      currentVersion: 2,
    })
  } finally {
    database.close()
  }
})

test("root lookup rejects cycles, unexpected identity and missing ancestors", async () => {
  const cyclic: SessionTopology = {
    async get(id) {
      return id === "A" ? { id: "A", parentID: "B" } : { id: "B", parentID: "A" }
    },
  }
  await expect(resolveRootSessionID("A", cyclic)).rejects.toThrow("Cyclic")
  await expect(resolveRootSessionID("A", {
    async get() { return { id: "different" } },
  })).rejects.toThrow("Unexpected Session identity")
  await expect(resolveRootSessionID("A", {
    async get() { return { id: "A", parentID: " " } },
  })).rejects.toThrow("Invalid parent Session id")
  await expect(resolveRootSessionID("B", {
    async get(sessionID) {
      if (sessionID === "B") return { id: "B", parentID: "missing" }
      throw new Error("transport unavailable")
    },
  })).rejects.toThrow("transport unavailable")
})

test("failed root resolution creates no Resource, Version, or allocation", async () => {
  const database = openResourceDatabase(":memory:")
  try {
    const missingRoot: SessionTopology = {
      async get(sessionID) {
        if (sessionID === "B") return { id: "B", parentID: "deleted" }
        throw new Error("Root session was deleted")
      },
    }
    await expect(storeResource(database, "B", {
      scope: "self", content: "# Uncommitted\ncontent\n",
    }, deps(missingRoot))).rejects.toThrow("Root session was deleted")

    for (const table of ["resources", "resource_versions", "resource_id_allocations", "spaces"]) {
      const row = database.query(`SELECT count(*) AS count FROM ${table}`).get() as { count: number }
      expect(row.count).toBe(0)
    }
  } finally {
    database.close()
  }
})


test("store rejects a child reparented after initial scope authorization", async () => {
  const database = openResourceDatabase(":memory:")
  try {
    for (const newParent of ["other-root", "P"]) {
      let childReads = 0
      const changing: SessionTopology = {
        async get(id) {
          if (id === "B") {
            childReads += 1
            return { id, parentID: childReads === 1 ? "A" : newParent }
          }
          if (id === "other-root") return { id }
          return topology.get(id)
        },
      }
      await expect(storeResource(database, "A", {
        scope: "child", child_id: "B", content: "# Must not persist\n",
      }, deps(changing))).rejects.toThrow()
      for (const table of ["resources", "resource_versions", "resource_id_allocations", "spaces", "embedding_cache"]) {
        expect(database.query(`SELECT count(*) AS count FROM ${table}`).get()).toEqual({ count: 0 })
      }
    }
  } finally {
    database.close()
  }
})
