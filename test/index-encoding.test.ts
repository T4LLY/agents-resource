import { expect, test } from "bun:test"

import type { ResourceSectionRecord, ResourceVersionRecord } from "../src/resource/model.js"
import { INDEX_UNIT_KIND, buildVersionIndexUnits } from "../src/search/fragment.js"

test("index construction encodes the body once and each fragmentable section once", () => {
  const resourceID = "encoding-resource000"
  const sectionTexts = Array.from({ length: 48 }, (_, index) =>
    index === 0
      ? `\uFEFF# First\n${"x".repeat(8192)} café🌱\n`
      : `# Section ${index}\nbody-${index} café🌱\n`,
  )
  const body = sectionTexts.join("")
  const encoder = new TextEncoder()
  const sections: ResourceSectionRecord[] = []
  const fragmentSlices = new Map<
    number,
    readonly { startByte: number; endByte: number; tokens: number }[]
  >()
  let byteOffset = 0

  sectionTexts.forEach((sectionText, index) => {
    const sectionBytes = encoder.encode(sectionText)
    const startByte = byteOffset
    byteOffset += sectionBytes.length
    sections.push({
      resourceID,
      version: 1,
      index,
      path: [`Section ${index}`],
      startByte,
      endByte: byteOffset,
      lines: 2,
      tokens: sectionText.length,
    })

    if (index === 0) {
      const splitText = `\uFEFF# First\n${"x".repeat(4096)}`
      const splitByte = encoder.encode(splitText).length
      fragmentSlices.set(index, [
        { startByte: 0, endByte: splitByte, tokens: splitText.length },
        {
          startByte: splitByte,
          endByte: sectionBytes.length,
          tokens: sectionText.length - splitText.length,
        },
      ])
    } else {
      fragmentSlices.set(index, [
        { startByte: 0, endByte: sectionBytes.length, tokens: sectionText.length },
      ])
    }
  })

  const version: ResourceVersionRecord = {
    resourceID,
    version: 1,
    body,
    mime: "text/markdown",
    versionCreatedAt: "2026-01-01T00:00:00.000Z",
    tokens: body.length,
    lines: 96,
  }
  const fragments = (_sectionText: string, section: ResourceSectionRecord) =>
    fragmentSlices.get(section.index)!

  const originalEncode = TextEncoder.prototype.encode
  const encodedInputs: string[] = []
  TextEncoder.prototype.encode = function (
    input?: string,
  ): ReturnType<TextEncoder["encode"]> {
    if (typeof input === "string") encodedInputs.push(input)
    return originalEncode.call(this, input) as ReturnType<TextEncoder["encode"]>
  }

  let units: ReturnType<typeof buildVersionIndexUnits>
  try {
    units = buildVersionIndexUnits(version, sections, fragments)
  } finally {
    TextEncoder.prototype.encode = originalEncode
  }

  expect(encodedInputs).toHaveLength(1 + sections.length)
  expect(encodedInputs.filter((text) => text === body)).toHaveLength(1)
  for (const sectionText of sectionTexts) {
    expect(encodedInputs.filter((text) => text === sectionText)).toHaveLength(1)
  }

  expect(units).toHaveLength(1 + sections.length + sections.length + 1)
  expect(units[1]!.kind).toBe(INDEX_UNIT_KIND.section)
  expect(units[1]!.text).toBe(sectionTexts[0]!)
  expect(units[2]!.kind).toBe(INDEX_UNIT_KIND.fragment)
  expect(units[2]!.text).toBe(`\uFEFF# First\n${"x".repeat(4096)}`)
  expect(units[3]!.text).toBe(`${"x".repeat(4096)} café🌱\n`)
  expect(units.at(-1)!.text).toBe(sectionTexts.at(-1)!)
})
