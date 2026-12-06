import { expect, test } from "bun:test"

import { openResourceDatabase } from "../src/storage/database.js"
import type { Model2VecModel } from "../src/resource/semantic-id/model2vec.js"
import {
  previewResourceIDAllocation,
  ResourceIDAllocationConflict,
  withAllocatedResourceID,
} from "../src/resource/semantic-id/ordinal.js"
import {
  PotionSemanticBaseGenerator,
  SemanticIDGenerationError,
  isUsableSemanticToken,
  normalizedTokenText,
  resourceSemanticText,
} from "../src/resource/semantic-id/tags.js"

function syntheticModel(input: {
  readonly tokens: readonly string[]
  readonly vectors: readonly (readonly number[])[]
  readonly query: readonly number[]
  readonly unknownTokenID?: number
}): Model2VecModel {
  const dimensions = input.query.length
  return {
    modelID: "synthetic-houbridge-golden",
    embeddingFingerprint: "test-encoder-v1",
    dimensions,
    tokens: input.tokens,
    ...(input.unknownTokenID === undefined ? {} : { unknownTokenID: input.unknownTokenID }),
    encode() {
      return Float64Array.from(input.query)
    },
    effectiveVocabularyVector(tokenID, target) {
      target.set(input.vectors[tokenID]!)
    },
  }
}

test("Houbridge token normalization and quality golden cases match", () => {
  expect(normalizedTokenText("▁ĠGraph")).toEqual({ value: "Graph", continuation: false })
  expect(normalizedTokenText("##node")).toEqual({ value: "node", continuation: true })

  for (const token of ["", "##node", "123", "0xdead", "café", "_", "\x01node", "\x7fnode", "a1f"]) {
    expect(isUsableSemanticToken(token)).toBe(false)
  }
  for (const token of ["node", "graph_2", "python", "shader pass"]) {
    expect(isUsableSemanticToken(token)).toBe(true)
  }
})

test("Houbridge selects distinct semantic neighborhoods and sorts the tags", () => {
  const model = syntheticModel({
    tokens: ["node", "nodes", "graph", "python", "123", "unknown"],
    query: [3, 2, 1],
    vectors: [[1, 0, 0], [0.99, -0.01, 0], [0, 1, 0], [0, 0, 1], [3, 2, 1], [3, 2, 1]],
    unknownTokenID: 5,
  })
  expect(new PotionSemanticBaseGenerator(model).generate("node graph python", "caller-fallback")).toEqual({
    prefix: "graph-node-python",
    tags: ["graph", "node", "python"],
    usedFallback: false,
  })
})

test("ties use vocabulary order and the sorted prefix is independent of ranking order", () => {
  const tokens = ["zulu", "alpha", "beta", "delta"]
  const vectors = [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]]
  for (const query of [[1, 1, 1, 1], [1, 3, 2, 0]]) {
    const model = syntheticModel({ tokens, vectors, query })
    expect(new PotionSemanticBaseGenerator(model).generate("anything", "fallback").tags)
      .toEqual(["alpha", "beta", "zulu"])
  }
})

test("a duplicate normalized representative still suppresses its own neighborhood", () => {
  const model = syntheticModel({
    tokens: ["Node", "node!", "alias", "graph", "python"],
    query: [4, 3, 2, 1],
    vectors: [[1, 0, 0, 0], [0, 1, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]],
  })
  expect(new PotionSemanticBaseGenerator(model).generate("anything", "fallback").tags)
    .toEqual(["graph", "node", "python"])
})

test("cosine equal to the threshold is suppressed", () => {
  const model = syntheticModel({
    tokens: ["node", "alias", "graph", "python"],
    query: [1, 0, 0, 0],
    vectors: [[1, 0, 0, 0], [1, 1, 1, 1], [0, 1, 0, 0], [0, 0, 1, 0]],
  })
  expect(new PotionSemanticBaseGenerator(model, { aliasThreshold: 0.5 }).generate("anything", "fallback").tags)
    .toEqual(["graph", "node", "python"])
})

test("zero embedding alone selects the caller fallback and insufficient neighborhoods fail", () => {
  const zero = syntheticModel({
    tokens: ["node", "graph", "python"],
    query: [0, 0],
    vectors: [[1, 0], [0, 1], [1, 1]],
  })
  expect(new PotionSemanticBaseGenerator(zero).generate("anything", "resource-unknown-content")).toEqual({
    prefix: "resource-unknown-content",
    tags: [],
    usedFallback: true,
  })

  const sparse = syntheticModel({
    tokens: ["node", "graph", "python"],
    query: [1, 0],
    vectors: [[1, 0], [0.99, 0.01], [0.95, 0.05]],
  })
  expect(() => new PotionSemanticBaseGenerator(sparse).generate(
    "anything",
    "resource-unknown-content",
  )).toThrow(SemanticIDGenerationError)
})

test("blank Resource semantic text uses the classified MIME only", () => {
  expect(resourceSemanticText("\n \t", "text/markdown")).toBe("text/markdown")
  expect(resourceSemanticText(" {\"x\":1} ", "application/json")).toBe(" {\"x\":1} ")
})

test("prefix-local allocation starts at 000 expands past 999 and rolls back atomically", () => {
  const database = openResourceDatabase(":memory:")
  try {
    const base = Object.freeze({
      prefix: "node-graph-python",
      tags: Object.freeze(["node", "graph", "python"]),
      usedFallback: false,
    })
    const first = withAllocatedResourceID(database, base, (allocation) => allocation)
    expect(first.resourceID).toBe("node-graph-python000")

    database.query(
      `INSERT INTO resource_id_allocations(resource_id, prefix, ordinal, tag_1, tag_2, tag_3)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run("node-graph-python999", base.prefix, 999, "node", "graph", "python")
    const thousand = withAllocatedResourceID(database, base, (allocation) => allocation)
    expect(thousand.resourceID).toBe("node-graph-python1000")

    expect(() => withAllocatedResourceID(database, base, () => {
      throw new Error("rollback")
    })).toThrow("rollback")
    const afterRollback = withAllocatedResourceID(database, base, (allocation) => allocation)
    expect(afterRollback.resourceID).toBe("node-graph-python1001")
  } finally {
    database.close()
  }
})

test("stale allocation preview fails without consuming another ordinal", () => {
  const database = openResourceDatabase(":memory:")
  try {
    const base = Object.freeze({
      prefix: "node-graph-python",
      tags: Object.freeze(["node", "graph", "python"]),
      usedFallback: false,
    })
    const preview = previewResourceIDAllocation(database, base)
    expect(preview.resourceID).toBe("node-graph-python000")

    withAllocatedResourceID(database, base, () => undefined)
    expect(() =>
      withAllocatedResourceID(database, base, () => undefined, preview.resourceID),
    ).toThrow(ResourceIDAllocationConflict)

    const next = previewResourceIDAllocation(database, base)
    expect(next.resourceID).toBe("node-graph-python001")
  } finally {
    database.close()
  }
})

test("fallback allocation persists no fabricated semantic tags", () => {
  const database = openResourceDatabase(":memory:")
  try {
    const allocation = withAllocatedResourceID(database, {
      prefix: "resource-unknown-content",
      tags: [],
      usedFallback: true,
    }, (value) => value)
    expect(allocation.resourceID).toBe("resource-unknown-content000")
    const row = database.query(
      "SELECT tag_1, tag_2, tag_3 FROM resource_id_allocations WHERE resource_id = ?",
    ).get(allocation.resourceID) as { tag_1: string | null; tag_2: string | null; tag_3: string | null }
    expect(row).toEqual({ tag_1: null, tag_2: null, tag_3: null })
  } finally {
    database.close()
  }
})
