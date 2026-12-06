import type { ResourceSectionRecord } from "../resource/model.js"

export interface MarkdownLiteralHit {
  readonly offset: number
  readonly line: number
  readonly section?: number
}

interface FoldedSource {
  readonly text: string
  readonly startBoundaryToCharacter: ReadonlyMap<number, number>
  readonly endBoundaryToCharacter: ReadonlyMap<number, number>
}

function foldText(source: string): FoldedSource {
  let text = ""
  let characterOffset = 0
  const startBoundaryToCharacter = new Map<number, number>([[0, 0]])
  const endBoundaryToCharacter = new Map<number, number>()

  for (const character of source) {
    const folded = character.toLowerCase()
    const foldedStart = text.length
    text += folded
    characterOffset += 1
    startBoundaryToCharacter.set(text.length, characterOffset)
    for (let boundary = foldedStart + 1; boundary <= text.length; boundary += 1) {
      endBoundaryToCharacter.set(boundary, characterOffset)
    }
  }

  return { text, startBoundaryToCharacter, endBoundaryToCharacter }
}

function foldQuery(query: string): string {
  return Array.from(query, (character) => character.toLowerCase()).join("")
}

export function containsLiteralCaseInsensitive(source: string, query: string): boolean {
  if (query.length === 0) return false
  // Boolean JSON matching does not need Markdown source-offset maps.
  return foldQuery(source).includes(foldQuery(query))
}

function utf8ByteOffset(source: string, characterOffset: number): number {
  return new TextEncoder().encode(Array.from(source).slice(0, characterOffset).join("")).length
}

function lineAtCharacterOffset(source: string, characterOffset: number): number {
  const characters = Array.from(source)
  let line = 1

  for (let index = 0; index < characterOffset; index += 1) {
    const character = characters[index]
    if (character === "\r") {
      line += 1
      if (characters[index + 1] === "\n") index += 1
    } else if (character === "\n") {
      line += 1
    }
  }
  return line
}

function sectionAtByteOffset(
  sections: readonly ResourceSectionRecord[],
  byteOffset: number,
): number | undefined {
  return sections.find(
    (section) => byteOffset >= section.startByte && byteOffset < section.endByte,
  )?.index
}

/** Case-insensitive, overlapping Markdown literal search with Unicode offsets. */
export function searchMarkdownLiteral(
  source: string,
  query: string,
  sections: readonly ResourceSectionRecord[],
  maxHits = 10,
): readonly MarkdownLiteralHit[] {
  if (query.length === 0) throw new TypeError("search query must be non-empty")
  if (!Number.isInteger(maxHits) || maxHits < 1) throw new RangeError("maxHits must be positive")

  const folded = foldText(source)
  const needle = foldQuery(query)
  const hits: MarkdownLiteralHit[] = []
  let cursor = 0

  while (hits.length < maxHits) {
    const match = folded.text.indexOf(needle, cursor)
    if (match < 0) break

    const startCharacter = folded.startBoundaryToCharacter.get(match)
    const endCharacter = folded.endBoundaryToCharacter.get(match + needle.length)
    if (startCharacter !== undefined && endCharacter !== undefined) {
      const byteOffset = utf8ByteOffset(source, startCharacter)
      const section = sectionAtByteOffset(sections, byteOffset)
      hits.push(
        Object.freeze({
          offset: startCharacter,
          line: lineAtCharacterOffset(source, startCharacter),
          ...(section === undefined ? {} : { section }),
        }),
      )
    }

    cursor = match + 1
  }

  return Object.freeze(hits)
}
