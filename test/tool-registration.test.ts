import { expect, test } from "bun:test"

import { createResourceActionRegistry, RESOURCE_ACTIONS } from "../src/exposure/action-registry.js"
import { createCodeResourceTools, createDirectResourceTool } from "../src/exposure/direct-tool.js"
import { storeResource } from "../src/tools/store.js"
import { getResourceRecord } from "../src/storage/repository.js"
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
    expect(stored.id).toBe("agent-resource:graph-node-python000")
    expect(getResourceRecord(database, "graph-node-python000")?.id).toBe("graph-node-python000")
    expect(getResourceRecord(database, stored.id)).toBeUndefined()
    expect(await tools["get"]!.execute({ id: stored.id }, context)).toBe("# Alpha\nold value\n")
    expect(JSON.parse(await tools["info"]!.execute({ id: stored.id }, context))).toMatchObject({ id: stored.id, version: 1 })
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
    )) as { readonly id: string; readonly version: number }
    expect(applied).toEqual({ id: stored.id, version: 2 })
    const diff = await tools["diff"]!.execute(
      { id: stored.id, from_version: 1, to_version: 2 },
      context,
    )
    expect(diff).toContain("+new value")
    expect(diff).toContain(`--- ${stored.id}`)
    expect(diff).toContain(`+++ ${stored.id}`)

    const second = JSON.parse(await tools["store"]!.execute(
      { scope: "child", child_id: "C", content: "# Beta\nnew value\n" },
      context,
    )) as { readonly id: string }
    expect(second.id).not.toBe(stored.id)

    const hits = JSON.parse(await tools["query"]!.execute(
      { scope: "self", query: "new value" },
      context,
    ))
    expect(hits).toHaveLength(1)
    expect(hits[0]).toMatchObject({ id: stored.id, version: 2 })
    const sections = JSON.parse(await tools["query"]!.execute({ id: stored.id, query: "new value" }, context)) as Record<string, unknown>[]
    expect(sections.length).toBeGreaterThan(0)
    expect(sections.every((hit) => !Object.hasOwn(hit, "id"))).toBe(true)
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


test("public URI round trips across both modes without changing legacy keys or user content", async () => {
  const database = openResourceDatabase(":memory:")
  try {
    const activeModel = model()
    const runtime = {
      database, countTokens, semanticIDs: new PotionSemanticBaseGenerator(activeModel),
      model: activeModel, ranking: { rrfRankConstant: 60 },
    }
    const body = '{"id":"graph-node-python000","uri":"houbridge:example"}'
    const legacy = await storeResource(database, "A", { scope: "self", content: body }, { ...runtime, topology })
    const id = `agent-resource:${legacy.id}`
    const registry = createResourceActionRegistry(createResourceToolRegistration({ topology }, runtime))
    const direct = createDirectResourceTool(registry)
    const code = createCodeResourceTools(registry)
    expect(await direct.execute({ action: "get", id }, context)).toBe(body)
    expect(await code["get"]!.execute({ id }, context)).toBe(body)
    expect(await code["get"]!.execute({ id, path: '.["id"]' }, context)).toBe(JSON.stringify("graph-node-python000"))
    expect(getResourceRecord(database, legacy.id)?.id).toBe(legacy.id)
    expect(getResourceRecord(database, id)).toBeUndefined()
    const other = { sessionID: "C" }
    await expect(Promise.resolve().then(() => direct.execute({ action: "get", id }, other))).rejects.toThrow()
    await expect(Promise.resolve().then(() => code["get"]!.execute({ id }, other))).rejects.toThrow()
    // Every id-bearing operation rejects the unqualified key in both modes.
    for (const action of RESOURCE_ACTIONS) {
      const example = registry[action].examples.find((args) => Object.hasOwn(args, "id"))
      if (example === undefined) continue
      const args = { ...example, id: legacy.id }
      expect(() => direct.execute({ action, ...args }, context)).toThrow("INVALID_ARGUMENT")
      expect(() => code[action]!.execute(args, context)).toThrow("agent-resource:")
    }
  } finally {
    database.close()
  }
})
