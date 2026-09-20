import { expect, test } from "bun:test"

import type { Model2VecModel } from "../src/resource/semantic-id/model2vec.js"
import { PotionSemanticBaseGenerator } from "../src/resource/semantic-id/tags.js"
import { listIndexUnitRecords, getResourceRecord, getResourceVersionRecord } from "../src/storage/repository.js"
import { openResourceDatabase } from "../src/storage/database.js"
import { applyResourceDiff } from "../src/tools/apply.js"
import { diffResourceVersions } from "../src/tools/diff.js"
import { storeResource } from "../src/tools/store.js"

const countTokens = (source: string): number => Array.from(source).length

function model(): Model2VecModel {
  const tokens = ["node", "graph", "python", "resource"] as const
  return {
    modelID: "write-test-model",
    dimensions: 256,
    tokens,
    encode(text) {
      const output = new Float64Array(256)
      output[0] = text.length >= 0 ? 1 : 0
      return output
    },
    effectiveVocabularyVector(tokenID, target) {
      target.fill(0)
      target[0] = tokenID >= 0 ? 1 : 0
    },
  }
}

const topology = {
  async get(sessionID: string) {
    if (sessionID === "A") return { id: "A", parentID: "P" }
    return { id: sessionID }
  },
  async children(sessionID: string) {
    return sessionID === "A" ? [{ id: "C", parentID: "A" }] : []
  },
}

function writeDependencies() {
  const activeModel = model()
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
    expect(result.id).toMatch(/^node-graph-python000$/u)
    expect(getResourceRecord(database, result.id)?.currentVersion).toBe(1)
    expect(getResourceVersionRecord(database, result.id, 1)?.body).toBe("# Alpha\nbody\n")
    expect(listIndexUnitRecords(database, result.id).map(({ version }) => version)).toEqual([1, 1])

    const allocation = database
      .query("SELECT prefix, ordinal FROM resource_id_allocations WHERE resource_id = ?")
      .get(result.id) as { readonly prefix: string; readonly ordinal: number }
    expect(allocation).toEqual({ prefix: "node-graph-python", ordinal: 0 })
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
