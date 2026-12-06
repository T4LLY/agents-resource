import { expect, test } from "bun:test"

import { createResourceToolRegistration } from "../src/index.js"
import type { Model2VecModel } from "../src/resource/semantic-id/model2vec.js"
import { PotionSemanticBaseGenerator } from "../src/resource/semantic-id/tags.js"
import { openResourceDatabase } from "../src/storage/database.js"

const countTokens = (source: string): number => Array.from(source).length

function model(): Model2VecModel {
  const tokens = ["node", "graph", "python", "resource"] as const
  return {
    modelID: "tool-registration-test-model",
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

const topology = {
  async get(sessionID: string) {
    if (sessionID === "A") return { id: "A", parentID: "P" }
    if (sessionID === "C") return { id: "C", parentID: "A" }
    return { id: sessionID }
  },
  async children(sessionID: string) {
    return sessionID === "A" ? [{ id: "C", parentID: "A" }] : []
  },
}

const context = Object.freeze({ sessionID: "A" })

test("complete Resource Tool surface delegates JSON and raw results through one registration", async () => {
  const database = openResourceDatabase(":memory:")
  try {
    const activeModel = model()
    const tools = createResourceToolRegistration(
      { topology },
      {
        database,
        countTokens,
        semanticIDs: new PotionSemanticBaseGenerator(activeModel),
        model: activeModel,
        ranking: { rrfRankConstant: 60 },
        now: () => new Date("2026-09-19T12:00:00.000Z"),
      },
    )

    expect(Object.keys(tools)).toEqual([
      "store",
      "apply",
      "diff",
      "get",
      "info",
      "sections",
      "slice",
      "lines",
      "search",
      "query",
      "like",
    ])

    const stored = JSON.parse(await tools["store"]!.execute(
      { scope: "self", content: "# Alpha\nold value\n" },
      context,
    )) as { readonly id: string; readonly version: number }
    expect(stored.version).toBe(1)
    expect(await tools["get"]!.execute({ id: stored.id }, context)).toBe("# Alpha\nold value\n")
    expect(JSON.parse(await tools["info"]!.execute({ id: stored.id }, context)).version).toBe(1)
    expect(JSON.parse(await tools["sections"]!.execute({ id: stored.id }, context)).section_count).toBe(1)
    expect(await tools["slice"]!.execute({ id: stored.id, offset: 0, limit: 7 }, context)).toBe("# Alpha")
    expect(await tools["lines"]!.execute({ id: stored.id, offset: 1, limit: 1 }, context)).toBe("old value\n")
    expect(JSON.parse(await tools["search"]!.execute({ id: stored.id, query: "old" }, context))).toHaveLength(1)

    const applied = JSON.parse(await tools["apply"]!.execute(
      {
        id: stored.id,
        diff: "@@ -1,2 +1,2 @@\n # Alpha\n-old value\n+new value\n",
      },
      context,
    )) as { readonly version: number }
    expect(applied.version).toBe(2)
    expect(await tools["diff"]!.execute(
      { id: stored.id, from_version: 1, to_version: 2 },
      context,
    )).toContain("+new value")

    const second = JSON.parse(await tools["store"]!.execute(
      { scope: "child", child_id: "C", content: "# Beta\nnew value\n" },
      context,
    )) as { readonly id: string }
    expect(second.id).not.toBe(stored.id)

    expect(JSON.parse(await tools["query"]!.execute(
      { scope: "self", query: "new value" },
      context,
    ))).toHaveLength(1)
    const similar = JSON.parse(await tools["like"]!.execute({ id: stored.id }, context)) as readonly { readonly id: string }[]
    expect(similar.some((hit) => hit.id === second.id)).toBe(true)
    expect(JSON.parse(await tools["like"]!.execute(
      { id: stored.id, offset: 1 },
      context,
    ))).toEqual([])
  } finally {
    database.close()
  }
})

test("Tool handlers honor the host AbortSignal before entering Resource work", async () => {
  const database = openResourceDatabase(":memory:")
  try {
    const activeModel = model()
    const tools = createResourceToolRegistration(
      { topology },
      {
        database,
        countTokens,
        semanticIDs: new PotionSemanticBaseGenerator(activeModel),
        model: activeModel,
        ranking: { rrfRankConstant: 60 },
      },
    )
    const controller = new AbortController()
    controller.abort(new Error("cancelled"))

    expect(() => tools["info"]!.execute(
      { id: "not-read" },
      { sessionID: "A", abort: controller.signal },
    )).toThrow("cancelled")
  } finally {
    database.close()
  }
})
