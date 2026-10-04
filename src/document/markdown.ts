import { fromMarkdown } from "mdast-util-from-markdown"
import { toString } from "mdast-util-to-string"

import type { TokenCounter } from "../resource/model.js"

export interface ExtractedMarkdownSection {
  readonly index: number
  readonly path: readonly string[]
  readonly startByte: number
  readonly endByte: number
  readonly lines: number
  readonly tokens: number
}

interface PositionPoint {
  readonly line?: number
  readonly offset?: number
}

interface PositionedNode {
  readonly type?: string
  readonly depth?: number
  readonly children?: readonly unknown[]
  readonly position?: {
    readonly start?: PositionPoint
    readonly end?: PositionPoint
  }
}

interface HeadingSource {
  readonly depth: number
  readonly title: string
  readonly startOffset: number
  readonly startLine: number
}

function requireTokenCount(value: number): number {
  if (!Number.isInteger(value) || value < 0) {
    throw new TypeError("TokenCounter must return a non-negative integer")
  }
  return value
}

function rootChildren(root: unknown): readonly unknown[] {
  if (root === null || typeof root !== "object") return []
  const children = Reflect.get(root, "children")
  return Array.isArray(children) ? children : []
}

function headingSource(node: unknown): HeadingSource | undefined {
  if (node === null || typeof node !== "object") return undefined
  const value = node as PositionedNode
  if (value.type !== "heading") return undefined

  const depth = value.depth
  const startOffset = value.position?.start?.offset
  const startLine = value.position?.start?.line
  if (
    typeof depth !== "number" ||
    !Number.isInteger(depth) ||
    depth < 1 ||
    depth > 6 ||
    typeof startOffset !== "number" ||
    !Number.isInteger(startOffset) ||
    startOffset < 0 ||
    typeof startLine !== "number" ||
    !Number.isInteger(startLine) ||
    startLine < 1
  ) {
    throw new Error("Markdown heading is missing a stable source position")
  }

  return {
    depth,
    title: toString(node as Parameters<typeof toString>[0]),
    startOffset,
    startLine,
  }
}

function utf8ByteOffsets(source: string, offsets: readonly number[]): ReadonlyMap<number, number> {
  const wanted = new Set(offsets)
  wanted.add(source.length)
  const result = new Map<number, number>()
  const encoder = new TextEncoder()

  let codeUnitOffset = 0
  let byteOffset = 0
  if (wanted.has(0)) result.set(0, 0)

  for (const character of source) {
    codeUnitOffset += character.length
    byteOffset += encoder.encode(character).length
    if (wanted.has(codeUnitOffset)) result.set(codeUnitOffset, byteOffset)
  }

  for (const offset of wanted) {
    if (!result.has(offset)) {
      throw new RangeError(`Markdown source offset ${offset} is not a Unicode boundary`)
    }
  }
  return result
}

function logicalLinesInRange(source: string): number {
  if (source.length === 0) return 0

  let count = 0
  let index = 0
  while (index < source.length) {
    const character = source[index]
    if (character === "\r") {
      count += 1
      index += source[index + 1] === "\n" ? 2 : 1
      continue
    }
    if (character === "\n") count += 1
    index += 1
  }

  const last = source[source.length - 1]
  return last === "\n" || last === "\r" ? count : count + 1
}

/**
 * Parse heading-derived Markdown sections once at version creation time.
 * Every section owns only the source from its heading up to the next heading,
 * so parent/child section source ranges never overlap.
 */
export function extractMarkdownSections(
  source: string,
  countTokens: TokenCounter,
): readonly ExtractedMarkdownSection[] {
  const tree = fromMarkdown(source)
  const headings = rootChildren(tree)
    .map(headingSource)
    .filter((heading): heading is HeadingSource => heading !== undefined)

  if (headings.length === 0) return []

  const byteOffsets = utf8ByteOffsets(
    source,
    headings.map(({ startOffset }) => startOffset),
  )
  const hierarchy: { readonly depth: number; readonly title: string }[] = []

  return Object.freeze(
    headings.map((heading, index) => {
      while (
        hierarchy.length > 0 &&
        hierarchy[hierarchy.length - 1]!.depth >= heading.depth
      ) {
        hierarchy.pop()
      }

      hierarchy.push({ depth: heading.depth, title: heading.title })
      const path = Object.freeze(hierarchy.map(({ title }) => title))
      const endOffset = headings[index + 1]?.startOffset ?? source.length
      const body = source.slice(heading.startOffset, endOffset)

      return Object.freeze({
        index,
        path,
        startByte: byteOffsets.get(heading.startOffset)!,
        endByte: byteOffsets.get(endOffset) ?? new TextEncoder().encode(source).length,
        lines: logicalLinesInRange(body),
        tokens: requireTokenCount(countTokens(body)),
      })
    }),
  )
}

/** Read one immutable UTF-8 source range without normalizing it. */
export function sliceUtf8ByteRangeFromBytes(
  sourceBytes: Uint8Array,
  startByte: number,
  endByte: number,
): string {
  if (
    !Number.isInteger(startByte) ||
    !Number.isInteger(endByte) ||
    startByte < 0 ||
    endByte < startByte
  ) {
    throw new RangeError("UTF-8 byte range is invalid")
  }

  if (endByte > sourceBytes.length) throw new RangeError("UTF-8 byte range exceeds source")
  return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
    sourceBytes.subarray(startByte, endByte),
  )
}

/** Read one immutable UTF-8 source range without normalizing it. */
export function sliceUtf8ByteRange(
  source: string,
  startByte: number,
  endByte: number,
): string {
  return sliceUtf8ByteRangeFromBytes(
    new TextEncoder().encode(source),
    startByte,
    endByte,
  )
}
