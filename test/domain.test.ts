import { expect, test } from "bun:test"

import {
  ResourceAuthorizationError,
  assertSpaceAccessible,
  authorizeScope,
  type SessionInfo,
  type SessionTopology,
} from "../src/auth/authorize.js"
import {
  edgeSpace,
  parseResourceScopeSelector,
  selfSpace,
} from "../src/auth/space.js"
import { classifyResourceContent } from "../src/resource/classify.js"
import {
  formatPublicLocalTimestamp,
  toPersistedUtcTimestamp,
} from "../src/resource/version.js"

function fakeTopology(sessions: readonly SessionInfo[]): SessionTopology {
  const byID = new Map(sessions.map((session) => [session.id, session]))
  return {
    async get(sessionID) {
      const session = byID.get(sessionID)
      if (session === undefined) throw new Error(`unknown Session ${sessionID}`)
      return session
    },
    async children(sessionID) {
      return sessions.filter((session) => session.parentID === sessionID)
    },
  }
}

const topology = fakeTopology([
  { id: "A" },
  { id: "B", parentID: "A" },
  { id: "C", parentID: "A" },
  { id: "D", parentID: "B" },
])

test("public scope selector enforces child_id shape", () => {
  expect(parseResourceScopeSelector("self")).toEqual({ scope: "self" })
  expect(parseResourceScopeSelector("parent")).toEqual({ scope: "parent" })
  expect(parseResourceScopeSelector("child", "B")).toEqual({
    scope: "child",
    child_id: "B",
  })
  expect(() => parseResourceScopeSelector("self", "B")).toThrow()
  expect(() => parseResourceScopeSelector("parent", "B")).toThrow()
  expect(() => parseResourceScopeSelector("child")).toThrow()
  expect(() => parseResourceScopeSelector("all")).toThrow()
})

test("relative parent and child scopes resolve to one canonical edge", async () => {
  expect(await authorizeScope("A", { scope: "child", child_id: "B" }, topology)).toEqual(
    edgeSpace("A", "B"),
  )
  expect(await authorizeScope("B", { scope: "parent" }, topology)).toEqual(
    edgeSpace("A", "B"),
  )
})

test("parent scope fails closed for a root Session", async () => {
  await expect(authorizeScope("A", { scope: "parent" }, topology)).rejects.toBeInstanceOf(
    ResourceAuthorizationError,
  )
})

test("scope authorization rejects siblings and non-direct descendants", async () => {
  await expect(
    authorizeScope("B", { scope: "child", child_id: "C" }, topology),
  ).rejects.toBeInstanceOf(ResourceAuthorizationError)
  await expect(
    authorizeScope("A", { scope: "child", child_id: "D" }, topology),
  ).rejects.toBeInstanceOf(ResourceAuthorizationError)
})

test("known canonical spaces do not bypass caller authorization", async () => {
  await expect(assertSpaceAccessible("A", selfSpace("B"), topology)).rejects.toBeInstanceOf(
    ResourceAuthorizationError,
  )
  await expect(assertSpaceAccessible("C", edgeSpace("A", "B"), topology)).rejects.toBeInstanceOf(
    ResourceAuthorizationError,
  )
  await expect(assertSpaceAccessible("A", edgeSpace("A", "B"), topology)).resolves.toBeUndefined()
  await expect(assertSpaceAccessible("B", edgeSpace("A", "B"), topology)).resolves.toBeUndefined()
})

test("Session id reuse preserves self identity while edge reuse requires current topology", async () => {
  let parentID: string | undefined = "A"
  const reusedTopology: SessionTopology = {
    async get(sessionID) {
      return sessionID === "B" && parentID !== undefined
        ? { id: "B", parentID }
        : { id: sessionID }
    },
    async children(sessionID) {
      return sessionID === parentID
        ? [{ id: "B", parentID: sessionID }]
        : []
    },
  }

  await expect(assertSpaceAccessible("B", selfSpace("B"), reusedTopology)).resolves.toBeUndefined()
  await expect(assertSpaceAccessible("B", edgeSpace("A", "B"), reusedTopology)).resolves.toBeUndefined()

  parentID = "C"
  await expect(assertSpaceAccessible("B", selfSpace("B"), reusedTopology)).resolves.toBeUndefined()
  await expect(assertSpaceAccessible("B", edgeSpace("A", "B"), reusedTopology)).rejects.toBeInstanceOf(
    ResourceAuthorizationError,
  )

  parentID = "A"
  await expect(assertSpaceAccessible("B", edgeSpace("A", "B"), reusedTopology)).resolves.toBeUndefined()
})

test("classification preserves JSON object-array versus Markdown scalar rule", () => {
  expect(classifyResourceContent('{\n  "a": 1\n}')).toBe("application/json")
  expect(classifyResourceContent("[1, 2]")).toBe("application/json")
  expect(classifyResourceContent('"hello"')).toBe("text/markdown")
  expect(classifyResourceContent("123")).toBe("text/markdown")
  expect(classifyResourceContent("true")).toBe("text/markdown")
  expect(classifyResourceContent("null")).toBe("text/markdown")
  expect(classifyResourceContent("# title")).toBe("text/markdown")
})

test("timestamps persist UTC and display local time at second precision", () => {
  const instant = new Date("2026-09-19T08:09:10.987Z")
  expect(toPersistedUtcTimestamp(instant)).toBe("2026-09-19T08:09:10.987Z")

  const local = formatPublicLocalTimestamp(instant)
  const expected = [
    String(instant.getFullYear()).padStart(4, "0"),
    String(instant.getMonth() + 1).padStart(2, "0"),
    String(instant.getDate()).padStart(2, "0"),
  ].join("-") +
    "T" +
    [instant.getHours(), instant.getMinutes(), instant.getSeconds()]
      .map((value) => String(value).padStart(2, "0"))
      .join(":")

  expect(local).toBe(expected)
  expect(local).not.toContain("Z")
  expect(local).not.toContain(".")
})
