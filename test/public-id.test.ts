import { expect, test } from "bun:test"
import { formatPublicResourceID, parsePublicResourceID, withPublicResourceID } from "../src/resource/public-id.js"

test("public IDs preserve old tag order, fallback, underscores and expanded ordinals", () => {
  for (const id of ["graph-node-python000", "node-graph-python1000", "resource-unknown-content000", "a_b-c1-d2000"]) {
    expect(parsePublicResourceID(formatPublicResourceID(id))).toBe(id)
  }
})

test("only tool-owned id fields are formatted, without mutating the input", () => {
  const record = { id: "graph-node-python000", body: { id: "graph-node-python000" } }
  expect(withPublicResourceID(record)).toEqual({ id: "agent-resource:graph-node-python000", body: record.body })
  expect(record.id).toBe("graph-node-python000")
})
