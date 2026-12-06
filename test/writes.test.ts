import { expect, test } from "bun:test"
import { mkdtempSync, writeFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createResourceActionRegistry, RESOURCE_ACTIONS } from "../src/exposure/action-registry.js"
import { createDirectResourceTool } from "../src/exposure/direct-tool.js"
import { createResourceToolRegistration } from "../src/index.js"

import type { Model2VecModel } from "../src/resource/semantic-id/model2vec.js"
import { withAllocatedResourceID } from "../src/resource/semantic-id/ordinal.js"
import { PotionSemanticBaseGenerator } from "../src/resource/semantic-id/tags.js"
import { listIndexUnitRecords, getResourceRecord, getResourceVersionRecord } from "../src/storage/repository.js"
import { openResourceDatabase } from "../src/storage/database.js"
import { applyResourceDiff } from "../src/tools/apply.js"
import { diffResourceVersions } from "../src/tools/diff.js"
import { storeResource } from "../src/tools/store.js"

const countTokens = (source: string): number => Array.from(source).length

function model(options: {
  readonly modelID?: string
  readonly onEncode?: () => void
} = {}): Model2VecModel {
  const tokens = ["node", "graph", "python", "resource"] as const
  return {
    modelID: options.modelID ?? "write-test-model",
    embeddingFingerprint: "test-encoder-v1",
    dimensions: 256,
    tokens,
    encode(text) {
      options.onEncode?.()
      const output = new Float64Array(256)
      output[0] = text.length >= 0 ? 1 : 0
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

function writeDependencies(activeModel: Model2VecModel = model()) {
  return {
    topology,
    countTokens,
    semanticIDs: new PotionSemanticBaseGenerator(activeModel),
    model: activeModel,
    now: () => new Date("2026-09-19T12:00:00.000Z"),
  }
}

test("store creates Resource, Version 1, Sections, semantic allocation, and current index atomically", async () => {
  const database = openResourceDatabase(":memory:")
  try {
    const result = await storeResource(
      database,
      "A",
      { scope: "child", child_id: "C", content: "# Alpha\nbody\n" },
      writeDependencies(),
    )

    expect(result.version).toBe(1)
    expect(result.id).toMatch(/^graph-node-python000$/u)
    expect(getResourceRecord(database, result.id)?.currentVersion).toBe(1)
    expect(getResourceRecord(database, result.id)?.rootSessionID).toBe("P")
    expect(getResourceVersionRecord(database, result.id, 1)?.body).toBe("# Alpha\nbody\n")
    expect(listIndexUnitRecords(database, result.id).map(({ version }) => version)).toEqual([1, 1])

    const allocation = database
      .query("SELECT prefix, ordinal FROM resource_id_allocations WHERE resource_id = ?")
      .get(result.id) as { readonly prefix: string; readonly ordinal: number }
    expect(allocation).toEqual({ prefix: "graph-node-python", ordinal: 0 })
  } finally {
    database.close()
  }
})

test("legacy ids and allocations stay unchanged when new stores use sorted tags", async () => {
  const database = openResourceDatabase(":memory:")
  try {
    const dependencies = writeDependencies()
    const content = "# Alpha\nold value\n"
    const legacy = await storeResource(database, "A", { scope: "self", content }, {
      ...dependencies,
      semanticIDs: { generate: () => ({
        prefix: "node-graph-python",
        tags: ["node", "graph", "python"],
        usedFallback: false,
      }) },
    })
    const current = await storeResource(database, "A", { scope: "self", content }, dependencies)
    const next = await storeResource(database, "A", { scope: "self", content }, dependencies)
    expect(legacy.id).toBe("node-graph-python000")
    expect(current.id).toBe("graph-node-python000")
    expect(next.id).toBe("graph-node-python001")
    expect(await applyResourceDiff(database, "A", {
      id: legacy.id,
      diff: "@@ -1,2 +1,2 @@\n # Alpha\n-old value\n+new value\n",
    }, dependencies)).toEqual({ id: legacy.id, version: 2 })
    expect(getResourceVersionRecord(database, legacy.id, 1)?.body).toBe(content)
    expect(getResourceVersionRecord(database, legacy.id, 2)?.body).toBe("# Alpha\nnew value\n")
    const row = database.query(
      "SELECT prefix, ordinal, tag_1, tag_2, tag_3 FROM resource_id_allocations WHERE resource_id = ?",
    ).get(legacy.id)
    expect(row).toEqual({ prefix: "node-graph-python", ordinal: 0,
      tag_1: "node", tag_2: "graph", tag_3: "python" })
  } finally {
    database.close()
  }
})

test("store computes semantic index embeddings before the Resource write begins", async () => {
  const database = openResourceDatabase(":memory:")
  try {
    let encodeCalls = 0
    const expectedID = "graph-node-python000"
    const activeModel = model({
      modelID: "write-store-precompute",
      onEncode() {
        encodeCalls += 1
        expect(getResourceRecord(database, expectedID)).toBeUndefined()
      },
    })

    const stored = await storeResource(
      database,
      "A",
      { scope: "self", content: "# Alpha\nprecomputed body\n" },
      writeDependencies(activeModel),
    )

    expect(stored.id).toBe(expectedID)
    expect(encodeCalls).toBeGreaterThan(1)
  } finally {
    database.close()
  }
})

test("store retries when its precomputed Resource id preview is consumed", async () => {
  const database = openResourceDatabase(":memory:")
  try {
    let encodeCalls = 0
    const base = Object.freeze({
      prefix: "graph-node-python",
      tags: Object.freeze(["graph", "node", "python"]),
      usedFallback: false,
    })
    const activeModel = model({
      modelID: "write-store-allocation-race",
      onEncode() {
        encodeCalls += 1
        if (encodeCalls === 2) {
          withAllocatedResourceID(database, base, () => undefined)
        }
      },
    })

    const stored = await storeResource(
      database,
      "A",
      { scope: "self", content: "# Alpha\nallocation race\n" },
      writeDependencies(activeModel),
    )

    expect(stored.id).toBe("graph-node-python001")
    expect(getResourceRecord(database, stored.id)?.currentVersion).toBe(1)
  } finally {
    database.close()
  }
})

test("apply computes semantic index embeddings before Version insertion", async () => {
  const database = openResourceDatabase(":memory:")
  try {
    const stored = await storeResource(
      database,
      "A",
      { scope: "self", content: "# Alpha\nold value\n" },
      writeDependencies(),
    )
    let encodeCalls = 0
    const activeModel = model({
      modelID: "write-apply-precompute",
      onEncode() {
        encodeCalls += 1
        expect(getResourceVersionRecord(database, stored.id, 2)).toBeUndefined()
      },
    })

    await applyResourceDiff(
      database,
      "A",
      {
        id: stored.id,
        diff: "@@ -1,2 +1,2 @@\n # Alpha\n-old value\n+new precomputed value\n",
      },
      writeDependencies(activeModel),
    )

    expect(encodeCalls).toBeGreaterThan(0)
    expect(getResourceVersionRecord(database, stored.id, 2)?.body).toContain("new precomputed value")
  } finally {
    database.close()
  }
})

test("apply appends one immutable Version, reclassifies content, and replaces current index", async () => {
  const database = openResourceDatabase(":memory:")
  try {
    const dependencies = writeDependencies()
    const stored = await storeResource(
      database,
      "A",
      { scope: "self", content: "# Alpha\nold value\n" },
      dependencies,
    )

    const applied = await applyResourceDiff(
      database,
      "A",
      {
        id: stored.id,
        diff: "@@ -1,2 +1,2 @@\n # Alpha\n-old value\n+new value\n",
      },
      dependencies,
    )

    expect(applied).toEqual({ id: stored.id, version: 2 })
    expect(getResourceRecord(database, stored.id)?.currentVersion).toBe(2)
    expect(getResourceRecord(database, stored.id)?.rootSessionID).toBe("P")
    expect(getResourceVersionRecord(database, stored.id, 1)?.body).toBe("# Alpha\nold value\n")
    expect(getResourceVersionRecord(database, stored.id, 2)?.body).toBe("# Alpha\nnew value\n")
    expect(new Set(listIndexUnitRecords(database, stored.id).map(({ version }) => version))).toEqual(new Set([2]))
  } finally {
    database.close()
  }
})

test("apply rejects empty, non-patch, and no-op diffs without creating a Version", async () => {
  const database = openResourceDatabase(":memory:")
  try {
    const dependencies = writeDependencies()
    const stored = await storeResource(
      database,
      "A",
      { scope: "self", content: "# Alpha\noriginal\n" },
      dependencies,
    )

    for (const diff of [
      "",
      "please change original to changed",
      "@@ -1,1 +1,1 @@\n # Alpha\n",
    ]) {
      await expect(
        applyResourceDiff(database, "A", { id: stored.id, diff }, dependencies),
      ).rejects.toThrow()
      expect(getResourceRecord(database, stored.id)?.currentVersion).toBe(1)
      expect(getResourceVersionRecord(database, stored.id, 2)).toBeUndefined()
    }
  } finally {
    database.close()
  }
})

test("apply failure leaves current Version, allocation, and searchable membership unchanged", async () => {
  const database = openResourceDatabase(":memory:")
  try {
    const dependencies = writeDependencies()
    const stored = await storeResource(
      database,
      "A",
      { scope: "self", content: "# Alpha\noriginal\n" },
      dependencies,
    )
    const beforeUnits = listIndexUnitRecords(database, stored.id).map(({ unitKey }) => unitKey)

    await expect(
      applyResourceDiff(
        database,
        "A",
        {
          id: stored.id,
          diff: "@@ -1,2 +1,2 @@\n # Alpha\n-not present\n+changed\n",
        },
        dependencies,
      ),
    ).rejects.toThrow("does not apply cleanly")

    expect(getResourceRecord(database, stored.id)?.currentVersion).toBe(1)
    expect(getResourceVersionRecord(database, stored.id, 2)).toBeUndefined()
    expect(listIndexUnitRecords(database, stored.id).map(({ unitKey }) => unitKey)).toEqual(beforeUnits)
  } finally {
    database.close()
  }
})

test("index failure during apply rolls the entire new Version transaction back", async () => {
  const database = openResourceDatabase(":memory:")
  try {
    const dependencies = writeDependencies()
    const stored = await storeResource(
      database,
      "A",
      { scope: "self", content: "# Alpha\noriginal\n" },
      dependencies,
    )
    const beforeUnits = listIndexUnitRecords(database, stored.id).map(({ unitKey }) => unitKey)

    await expect(
      applyResourceDiff(
        database,
        "A",
        {
          id: stored.id,
          diff: "@@ -1,2 +1,2 @@\n # Alpha\n-original\n+changed\n",
        },
        {
          ...dependencies,
          fragmenter(sectionText, section) {
            return [{
              startByte: 0,
              endByte: new TextEncoder().encode(sectionText).length + 1,
              tokens: section.tokens,
            }]
          },
        },
      ),
    ).rejects.toThrow("inside its Section")

    expect(getResourceRecord(database, stored.id)?.currentVersion).toBe(1)
    expect(getResourceVersionRecord(database, stored.id, 2)).toBeUndefined()
    expect(listIndexUnitRecords(database, stored.id).map(({ unitKey }) => unitKey)).toEqual(beforeUnits)
  } finally {
    database.close()
  }
})

test("diff compares explicit immutable Versions of the same Resource", async () => {
  const database = openResourceDatabase(":memory:")
  try {
    const dependencies = writeDependencies()
    const stored = await storeResource(
      database,
      "A",
      { scope: "self", content: "# Alpha\none\n" },
      dependencies,
    )
    await applyResourceDiff(
      database,
      "A",
      {
        id: stored.id,
        diff: "@@ -1,2 +1,2 @@\n # Alpha\n-one\n+two\n",
      },
      dependencies,
    )

    const output = await diffResourceVersions(database, "A", {
      id: stored.id,
      from_version: 1,
      to_version: 2,
    }, topology)
    expect(output).toContain("-one")
    expect(output).toContain("+two")
  } finally {
    database.close()
  }
})


test("documented action examples execute against real handlers with fixture IDs and files", async () => {
  const directory = mkdtempSync(join(tmpdir(), "resource-help-examples-"))
  const database = openResourceDatabase(":memory:")
  try {
    writeFileSync(join(directory, "notes.md"), "# File notes\n")
    writeFileSync(join(directory, "update.diff"), "@@ -1 +1 @@\n-new\n+final\n")
    const registry = createResourceActionRegistry(createResourceToolRegistration({ topology }, {
      database, ...writeDependencies(), ranking: { rrfRankConstant: 60 },
    }))
    const direct = createDirectResourceTool(registry)
    const context = { sessionID: "A", directory }
    const call = async (args: Readonly<Record<string, unknown>>) => await direct.execute(args, context)
    const markdown = JSON.parse(await call({ action: "store", scope: "self", content: "old\n# A\nSQLite transaction\n# B\nSQLite\n# C\nOther\n" })) as { id: string }
    const json = JSON.parse(await call({ action: "store", scope: "self", content: '{"items":[{"name":"SQLite"}]}' })) as { id: string }
    for (const action of RESOURCE_ACTIONS) {
      for (const example of registry[action].examples) {
        const args = { ...example } as Record<string, unknown>
        if (args["id"] === "agent-resource:example-markdown-notes000") args["id"] = markdown.id
        if (args["id"] === "agent-resource:example-json-data000") args["id"] = json.id
        if (args["child_id"] === "child-session-id") args["child_id"] = "C"
        const result = await call({ action, ...args })
        expect(typeof result).toBe("string")
      }
    }
    expect((await call({ action: "get", id: markdown.id, version: 1 })).startsWith("old\n")).toBe(true)
    expect((await call({ action: "get", id: markdown.id })).startsWith("final\n")).toBe(true)
    const hits = JSON.parse(await call({ action: "search", id: json.id, query: "SQLite", version: 1 })) as { path: string }[]
    expect(hits[0]?.path).toBe('.["items"][0]["name"]')
    expect(await call({ action: "get", id: json.id, path: hits[0]!.path, version: 1 })).toBe('"SQLite"')
    const coordinates = JSON.parse(await call({ action: "store", scope: "self", content: "A\nB😀\nC" })) as { id: string }
    expect(await call({ action: "lines", id: coordinates.id, offset: 1, limit: 1 })).toBe("B😀\n")
    expect(await call({ action: "slice", id: coordinates.id, offset: 2, limit: 2 })).toBe("B😀")
    expect(await call({ action: "lines", id: coordinates.id, offset: 3, limit: 1 })).toBe("")
    expect(await call({ action: "slice", id: coordinates.id, offset: 6, limit: 1 })).toBe("")
  } finally {
    database.close()
    rmSync(directory, { recursive: true, force: true })
  }
})
