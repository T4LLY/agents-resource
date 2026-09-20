import { expect, test } from "bun:test"

import { selfSpace } from "../src/auth/space.js"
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

test("Markdown get sections, slices, lines, info, and literal search use persisted metadata", () => {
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

    expect(getResourceContent(database, "A", { id, section: 1 })).toBe(
      "## 日本語\r\nalpha alpha\r\n",
    )
    expect(listResourceSections(database, "A", id)).toEqual({
      section_count: 3,
      sections: sections.map(({ index, path, tokens, lines }) => ({
        index,
        path,
        tokens,
        lines,
      })),
    })

    const hits = searchResource(database, "A", id, "alpha", countTokens)
    expect(hits).toEqual([
      { offset: 2, line: 1, section: 0 },
      { offset: 15, line: 2, section: 0 },
      { offset: 31, line: 4, section: 1 },
      { offset: 37, line: 4, section: 1 },
    ])

    expect(sliceResourceContent(database, "A", id, 0, 7)).toBe("# Alpha")
    expect(readResourceLines(database, "A", id, 1, 2)).toBe(
      "Intro ALPHA.\r\n## 日本語\r\n",
    )

    expect(getResourceInfo(database, "A", id)).toEqual({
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

test("Markdown literal search preserves offsets across lowercase expansion", () => {
  const database = openResourceDatabase(":memory:")
  try {
    const id = "test-resource-id004"
    storeFixture(database, id, "İstanbul", "text/markdown")
    expect(searchResource(database, "A", id, "i", countTokens)).toEqual([
      { offset: 0, line: 1 },
    ])
  } finally {
    database.close()
  }
})

test("Unicode slice counts characters rather than UTF-8 bytes", () => {
  const database = openResourceDatabase(":memory:")
  try {
    const id = "test-resource-id001"
    storeFixture(database, id, "A😀日本B", "text/markdown")
    expect(sliceResourceContent(database, "A", id, 1, 3)).toBe("😀日本")
  } finally {
    database.close()
  }
})

test("JSON structural search returns paths accepted directly by get", () => {
  const database = openResourceDatabase(":memory:")
  try {
    const id = "test-resource-id002"
    const source = '{\n  "User Name": {"roles": ["Admin", "author"], "active": true},\n  "count": 12\n}\n'
    storeFixture(database, id, source, "application/json")

    expect(listResourceSections(database, "A", id)).toEqual({
      section_count: 0,
      sections: [],
    })

    expect(searchResource(database, "A", id, "admin", countTokens)).toEqual([
      { path: '.["User Name"]["roles"][0]', tokens: countTokens('"Admin"') },
    ])
    expect(
      getResourceContent(database, "A", {
        id,
        path: '.["User Name"]["roles"][0]',
      }),
    ).toBe('"Admin"')

    const keyHit = searchResource(database, "A", id, "user name", countTokens)
    expect(keyHit).toHaveLength(1)
    expect(keyHit[0]).toEqual({
      path: '.["User Name"]',
      tokens: countTokens('{"roles":["Admin","author"],"active":true}'),
    })
  } finally {
    database.close()
  }
})

test("search is capped at ten hits and authorization precedes retrieval", () => {
  const database = openResourceDatabase(":memory:")
  try {
    const id = "test-resource-id003"
    const source = JSON.stringify(Array.from({ length: 12 }, () => "match"))
    storeFixture(database, id, source, "application/json")

    expect(searchResource(database, "A", id, "match", countTokens)).toHaveLength(10)
    expect(() => getResourceContent(database, "B", { id })).toThrow()
    expect(() => searchResource(database, "B", id, "match", countTokens)).toThrow()
  } finally {
    database.close()
  }
})
