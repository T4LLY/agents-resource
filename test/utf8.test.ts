import { expect, test } from "bun:test"

import { sliceUtf8ByteRange } from "../src/document/markdown.js"

test("UTF-8 byte slices retain U+FEFF when it starts the selected range", () => {
  const source = "A\uFEFFB"
  const bytes = new TextEncoder().encode(source)

  expect(sliceUtf8ByteRange(source, 1, bytes.length)).toBe("\uFEFFB")
})
