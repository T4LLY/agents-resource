import { expect, test } from "bun:test"

import { edgeSpace, selfSpace } from "../src/auth/space.js"
import { extractMarkdownSections } from "../src/document/markdown.js"
import { formatPublicLocalTimestamp } from "../src/resource/version.js"
import { openResourceDatabase } from "../src/storage/database.js"
import {
  ensureResourceSpace,
  insertResourceRecord,
  insertResourceSectionRecords,
  insertResourceVersionRecord,
} from "../src/storage/repository.js"
import { getResourceContent } from "../src/tools/get.js"
import { getResourceInfo } from "../src/tools/info.js"
import { readResourceLines } from "../src/tools/lines.js"
import { searchResource } from "../src/tools/search.js"
import { listResourceSections } from "../src/tools/sections.js"
import { sliceResourceContent } from "../src/tools/slice.js"

const countTokens = (source: string): number => Array.from(source).length

const topology = {
  async get(sessionID: string) {
    return { id: sessionID }
  },
  async children() {
    return []
  },
}

function allocateID(database: ReturnType<typeof openResourceDatabase>, id: string): void {
  database
    .query(
      `INSERT INTO resource_id_allocations(
        resource_id, prefix, ordinal, tag_1, tag_2, tag_3
      ) VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(id, "test-resource-id", Number(id.slice(-3)), "test", "resource", "id")
}

function storeFixture(
  database: ReturnType<typeof openResourceDatabase>,
  id: string,
  body: string,
  mime: "text/markdown" | "application/json",
): void {
  allocateID(database, id)
  const spaceID = ensureResourceSpace(database, selfSpace("A"))
  insertResourceRecord(database, {
    id,
    spaceID,
    rootSessionID: "A",
    createdAt: "2026-09-19T08:00:00.000Z",
    currentVersion: 1,
  })
  insertResourceVersionRecord(database, {
    resourceID: id,
    version: 1,
    body,
    mime,
    versionCreatedAt: "2026-09-19T08:01:02.000Z",
    tokens: countTokens(body),
    lines: body.length === 0 ? 0 : body.split(/\r\n|\r|\n/u).length,
  })
}

test("Markdown sections persist non-overlapping heading ranges", () => {
  const source = "# Alpha\r\nintro\r\n## 日本語\r\n本文\r\n# End\r\ntail"
  const sections = extractMarkdownSections(source, countTokens)

  expect(sections.map(({ index, path }) => ({ index, path }))).toEqual([
    { index: 0, path: ["Alpha"] },
    { index: 1, path: ["Alpha", "日本語"] },
    { index: 2, path: ["End"] },
  ])
  expect(sections[0]!.endByte).toBe(sections[1]!.startByte)
  expect(sections[1]!.endByte).toBe(sections[2]!.startByte)
})

test("Markdown get sections, slices, lines, info, and literal search use persisted metadata", async () => {
  const database = openResourceDatabase(":memory:")
  try {
    const id = "test-resource-id000"
    const source = "# Alpha\r\nIntro ALPHA.\r\n## 日本語\r\nalpha alpha\r\n# End\r\ntail"
    storeFixture(database, id, source, "text/markdown")
    const sections = extractMarkdownSections(source, countTokens)
    insertResourceSectionRecords(
      database,
      sections.map((section) => ({ resourceID: id, version: 1, ...section })),
    )

    expect(await getResourceContent(database, "A", { id, section: 1 }, topology)).toBe(
      "## 日本語\r\nalpha alpha\r\n",
    )
    expect(await listResourceSections(database, "A", id, topology)).toEqual({
      section_count: 3,
      sections: sections.map(({ index, path, tokens, lines }) => ({
        index,
        path,
        tokens,
        lines,
      })),
    })

    const hits = await searchResource(database, "A", id, "alpha", countTokens, topology)
    expect(hits).toEqual([
      { offset: 2, line: 1, section: 0 },
      { offset: 15, line: 2, section: 0 },
      { offset: 31, line: 4, section: 1 },
      { offset: 37, line: 4, section: 1 },
    ])

    expect(await sliceResourceContent(database, "A", id, 0, 7, topology)).toBe("# Alpha")
    expect(await readResourceLines(database, "A", id, 1, 2, topology)).toBe(
      "Intro ALPHA.\r\n## 日本語\r\n",
    )

    expect(await getResourceInfo(database, "A", id, topology)).toEqual({
      id,
      version: 1,
      mime: "text/markdown",
      created_at: formatPublicLocalTimestamp("2026-09-19T08:00:00.000Z"),
      version_created_at: formatPublicLocalTimestamp("2026-09-19T08:01:02.000Z"),
      tokens: countTokens(source),
      lines: source.split(/\r\n|\r|\n/u).length,
    })
  } finally {
    database.close()
  }
})

test("Markdown literal search preserves offsets across lowercase expansion", async () => {
  const database = openResourceDatabase(":memory:")
  try {
    const id = "test-resource-id004"
    storeFixture(database, id, "İstanbul", "text/markdown")
    expect(await searchResource(database, "A", id, "i", countTokens, topology)).toEqual([
      { offset: 0, line: 1 },
    ])
  } finally {
    database.close()
  }
})

test("Unicode slice counts characters rather than UTF-8 bytes", async () => {
  const database = openResourceDatabase(":memory:")
  try {
    const id = "test-resource-id001"
    storeFixture(database, id, "A😀日本B", "text/markdown")
    expect(await sliceResourceContent(database, "A", id, 1, 3, topology)).toBe("😀日本")
  } finally {
    database.close()
  }
})

test("JSON structural search returns paths accepted directly by get", async () => {
  const database = openResourceDatabase(":memory:")
  try {
    const id = "test-resource-id002"
    const source = '{\n  "User Name": {"roles": ["Admin", "author"], "active": true},\n  "count": 12\n}\n'
    storeFixture(database, id, source, "application/json")

    expect(await listResourceSections(database, "A", id, topology)).toEqual({
      section_count: 0,
      sections: [],
    })

    expect(await searchResource(database, "A", id, "admin", countTokens, topology)).toEqual([
      { path: '.["User Name"]["roles"][0]', tokens: countTokens('"Admin"') },
    ])
    expect(
      await getResourceContent(database, "A", {
        id,
        path: '.["User Name"]["roles"][0]',
      }, topology),
    ).toBe('"Admin"')

    const keyHit = await searchResource(database, "A", id, "user name", countTokens, topology)
    expect(keyHit).toHaveLength(1)
    expect(keyHit[0]).toEqual({
      path: '.["User Name"]',
      tokens: countTokens('{"roles":["Admin","author"],"active":true}'),
    })
  } finally {
    database.close()
  }
})

test("search is capped at ten hits and authorization precedes retrieval", async () => {
  const database = openResourceDatabase(":memory:")
  try {
    const id = "test-resource-id003"
    const source = JSON.stringify(Array.from({ length: 12 }, () => "match"))
    storeFixture(database, id, source, "application/json")

    expect(await searchResource(database, "A", id, "match", countTokens, topology)).toHaveLength(10)
    await expect(getResourceContent(database, "B", { id }, topology)).rejects.toThrow()
    await expect(searchResource(database, "B", id, "match", countTokens, topology)).rejects.toThrow()
  } finally {
    database.close()
  }
})


test("persisted edge Resources require the same current parent-child topology", async () => {
  const database = openResourceDatabase(":memory:")
  try {
    const id = "test-resource-id005"
    allocateID(database, id)
    const spaceID = ensureResourceSpace(database, edgeSpace("A", "B"))
    insertResourceRecord(database, {
      id,
      spaceID,
      rootSessionID: "A",
      createdAt: "2026-09-19T08:00:00.000Z",
      currentVersion: 1,
    })
    insertResourceVersionRecord(database, {
      resourceID: id,
      version: 1,
      body: "# Shared\nedge memory\n",
      mime: "text/markdown",
      versionCreatedAt: "2026-09-19T08:01:02.000Z",
      tokens: 20,
      lines: 2,
    })

    let parentID = "A"
    const mutableTopology = {
      async get(sessionID: string) {
        return sessionID === "B" ? { id: "B", parentID } : { id: sessionID }
      },
      async children(sessionID: string) {
        return sessionID === parentID ? [{ id: "B", parentID }] : []
      },
    }

    expect(await getResourceContent(database, "B", { id }, mutableTopology)).toContain("edge memory")
    parentID = "C"
    await expect(getResourceContent(database, "B", { id }, mutableTopology)).rejects.toThrow()
    parentID = "A"
    expect(await getResourceContent(database, "B", { id }, mutableTopology)).toContain("edge memory")
  } finally {
    database.close()
  }
})
