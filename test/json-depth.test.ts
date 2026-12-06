import { expect, test } from "bun:test"

import type { Model2VecModel } from "../src/resource/semantic-id/model2vec.js"
import { PotionSemanticBaseGenerator } from "../src/resource/semantic-id/tags.js"
import { openResourceDatabase } from "../src/storage/database.js"
import { getResourceContent } from "../src/tools/get.js"
import { searchResource } from "../src/tools/search.js"
import { storeResource } from "../src/tools/store.js"
import { searchJsonStructural, serializeJsonPathValue } from "../src/search/json.js"

const DEEP_DEPTH = 50_000
const countTokens = (source: string): number => source.length
const topology = { async get(sessionID: string) { return { id: sessionID } } }

function model(): Model2VecModel {
  return {
    modelID: "json-depth-test",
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

function dependencies(activeModel: Model2VecModel) {
  return {
    topology,
    countTokens,
    semanticIDs: new PotionSemanticBaseGenerator(activeModel),
    model: activeModel,
  }
}

test("public JSON search and get support deeply nested arrays and objects", async () => {
  const database = openResourceDatabase(":memory:")
  const activeModel = model()
  const deps = dependencies(activeModel)
  const arraySource = `${"[".repeat(DEEP_DEPTH)}"needle"${"]".repeat(DEEP_DEPTH)}`
  const nestedObject = `${'{"x":'.repeat(DEEP_DEPTH)}0${"}".repeat(DEEP_DEPTH)}`
  const objectSource = `{"needle":${nestedObject}}`

  try {
    const arrayResource = await storeResource(database, "A", {
      scope: "self",
      content: arraySource,
    }, deps)
    expect(await searchResource(
      database,
      "A",
      arrayResource.id,
      "absent",
      countTokens,
      topology,
    )).toEqual([])
    const arrayHits = await searchResource(
      database,
      "A",
      arrayResource.id,
      "needle",
      countTokens,
      topology,
    )
    const arrayPath = `.${"[0]".repeat(DEEP_DEPTH)}`
    expect(arrayHits).toEqual([{ path: arrayPath, tokens: countTokens('"needle"') }])
    expect(await getResourceContent(
      database,
      "A",
      { id: arrayResource.id, path: arrayPath },
      topology,
    )).toBe('"needle"')

    const objectResource = await storeResource(database, "A", {
      scope: "self",
      content: objectSource,
    }, deps)
    expect(await searchResource(
      database,
      "A",
      objectResource.id,
      "absent",
      countTokens,
      topology,
    )).toEqual([])
    const objectHits = await searchResource(
      database,
      "A",
      objectResource.id,
      "needle",
      countTokens,
      topology,
    )
    expect(objectHits).toEqual([{
      path: '.["needle"]',
      tokens: countTokens(nestedObject),
    }])
    const objectHit = objectHits[0]!
    if (!("path" in objectHit)) throw new Error("Expected a JSON structural hit")
    expect(await getResourceContent(
      database,
      "A",
      { id: objectResource.id, path: objectHit.path },
      topology,
    )).toBe(nestedObject)
  } finally {
    database.close()
  }
})

test("deep JSON path serialization and shallow search ordering match native JSON", () => {
  const nestedArray = `${"[".repeat(DEEP_DEPTH)}0${"]".repeat(DEEP_DEPTH)}`
  expect(serializeJsonPathValue(nestedArray, ".")).toBe(nestedArray)

  const shallowSource = '{"10":"needle","2":"needle","a":{"needle":"needle"},"arr":["needle"]}'
  const hits = searchJsonStructural(shallowSource, "needle", countTokens)
  expect(hits.map(({ path }) => path)).toEqual([
    '.["2"]',
    '.["10"]',
    '.["a"]["needle"]',
    '.["arr"][0]',
  ])
  expect(searchJsonStructural(shallowSource, "needle", countTokens, 2)).toEqual(hits.slice(0, 2))
  expect(serializeJsonPathValue(shallowSource, ".")).toBe(JSON.stringify(JSON.parse(shallowSource)))

  const escapingAndNumbers = '{"10":"quote \\\"\\\\ newline\\n café 🌱","2":1e400,"a":{"\\u0062":-0,"c":true}}'
  expect(serializeJsonPathValue(escapingAndNumbers, ".")).toBe(
    JSON.stringify(JSON.parse(escapingAndNumbers)),
  )
})

test("deep object traversal handles absent queries without recursion", () => {
  const source = `${'{"x":'.repeat(DEEP_DEPTH)}0${"}".repeat(DEEP_DEPTH)}`
  expect(searchJsonStructural(source, "absent", countTokens)).toEqual([])
})

test("matching a root key with a deep container value serializes stack-safely", () => {
  const nestedObject = `${'{"x":'.repeat(DEEP_DEPTH)}0${"}".repeat(DEEP_DEPTH)}`
  const source = `{"needle":${nestedObject}}`
  expect(searchJsonStructural(source, "needle", countTokens)).toEqual([{
    path: '.["needle"]',
    tokens: countTokens(nestedObject),
  }])
})
