import { createHash } from "node:crypto"

import { sliceUtf8ByteRangeFromBytes } from "../document/markdown.js"
import {
  RESOURCE_MIME,
  type ResourceSectionRecord,
  type ResourceVersionRecord,
} from "../resource/model.js"

export const INDEX_UNIT_KIND = Object.freeze({
  resource: "resource",
  section: "section",
  fragment: "fragment",
  json: "json",
} as const)

export type IndexUnitKind = (typeof INDEX_UNIT_KIND)[keyof typeof INDEX_UNIT_KIND]

export interface MarkdownFragmentSlice {
  /** UTF-8 byte offset relative to the start of the containing Section. */
  readonly startByte: number
  /** UTF-8 byte offset relative to the start of the containing Section. */
  readonly endByte: number
  readonly tokens: number
}

export type MarkdownFragmenter = (
  sectionText: string,
  section: ResourceSectionRecord,
) => readonly MarkdownFragmentSlice[]

export interface SearchIndexUnitDefinition {
  readonly unitKey: string
  readonly resourceID: string
  readonly version: number
  readonly kind: IndexUnitKind
  readonly sectionIndex?: number
  readonly unitIndex: number
  readonly text: string
  readonly contentHash: string
  readonly tokens: number
  readonly lexical: boolean
  readonly semantic: boolean
}

function nonNegativeInteger(value: number, label: string): number {
  if (!Number.isInteger(value) || value < 0) {
    throw new RangeError(`${label} must be a non-negative integer`)
  }
  return value
}

function positiveVersion(value: number): number {
  if (!Number.isInteger(value) || value < 1) {
    throw new RangeError("version must be a positive integer")
  }
  return value
}

function contentHash(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex")
}

function unitKey(input: {
  readonly resourceID: string
  readonly version: number
  readonly kind: IndexUnitKind
  readonly sectionIndex?: number
  readonly unitIndex: number
}): string {
  return JSON.stringify([
    input.resourceID,
    input.version,
    input.kind,
    input.sectionIndex ?? null,
    input.unitIndex,
  ])
}

function definition(input: {
  readonly resourceID: string
  readonly version: number
  readonly kind: IndexUnitKind
  readonly sectionIndex?: number
  readonly unitIndex: number
  readonly text: string
  readonly tokens: number
  readonly lexical: boolean
  readonly semantic: boolean
}): SearchIndexUnitDefinition {
  positiveVersion(input.version)
  nonNegativeInteger(input.unitIndex, "unitIndex")
  nonNegativeInteger(input.tokens, "tokens")
  if (input.sectionIndex !== undefined) {
    nonNegativeInteger(input.sectionIndex, "sectionIndex")
  }

  const keyInput = {
    resourceID: input.resourceID,
    version: input.version,
    kind: input.kind,
    ...(input.sectionIndex === undefined ? {} : { sectionIndex: input.sectionIndex }),
    unitIndex: input.unitIndex,
  }
  return Object.freeze({
    ...keyInput,
    text: input.text,
    contentHash: contentHash(input.text),
    tokens: input.tokens,
    lexical: input.lexical,
    semantic: input.semantic,
    unitKey: unitKey(keyInput),
  })
}

function assertSectionBelongsToVersion(
  section: ResourceSectionRecord,
  version: ResourceVersionRecord,
): void {
  if (section.resourceID !== version.resourceID || section.version !== version.version) {
    throw new Error("Persisted Markdown Section does not belong to the indexed Resource Version")
  }
}

function sectionFragmentDefinitions(
  version: ResourceVersionRecord,
  section: ResourceSectionRecord,
  sectionText: string,
  fragmenter: MarkdownFragmenter,
): readonly SearchIndexUnitDefinition[] {
  const sectionBytes = new TextEncoder().encode(sectionText)
  const byteLength = sectionBytes.length
  return Object.freeze(
    fragmenter(sectionText, section).map((fragment, unitIndex) => {
      const startByte = nonNegativeInteger(fragment.startByte, "fragment startByte")
      const endByte = nonNegativeInteger(fragment.endByte, "fragment endByte")
      const tokens = nonNegativeInteger(fragment.tokens, "fragment tokens")
      if (endByte <= startByte || endByte > byteLength) {
        throw new RangeError("Markdown Fragment must be a non-empty range inside its Section")
      }
      const text = sliceUtf8ByteRangeFromBytes(sectionBytes, startByte, endByte)
      return definition({
        resourceID: version.resourceID,
        version: version.version,
        kind: INDEX_UNIT_KIND.fragment,
        sectionIndex: section.index,
        unitIndex,
        text,
        tokens,
        lexical: false,
        semantic: true,
      })
    }),
  )
}

/**
 * Build deterministic current-Version index units from persisted Version and
 * Section metadata. Markdown is never reparsed here.
 *
 * Fragment target/splitting policy is deliberately injected because v1 OpenSpec
 * does not define a concrete fragment size. A supplied Fragmenter may emit one
 * or many ranges, but every range is validated against its containing Section.
 */
export function buildVersionIndexUnits(
  version: ResourceVersionRecord,
  sections: readonly ResourceSectionRecord[],
  fragmenter?: MarkdownFragmenter,
): readonly SearchIndexUnitDefinition[] {
  positiveVersion(version.version)

  if (version.mime === RESOURCE_MIME.json) {
    if (sections.length !== 0) {
      throw new Error("JSON Resource Versions must not have Markdown Sections")
    }
    return Object.freeze([
      definition({
        resourceID: version.resourceID,
        version: version.version,
        kind: INDEX_UNIT_KIND.json,
        unitIndex: 0,
        text: version.body,
        tokens: version.tokens,
        lexical: true,
        semantic: false,
      }),
    ])
  }

  const units: SearchIndexUnitDefinition[] = [
    definition({
      resourceID: version.resourceID,
      version: version.version,
      kind: INDEX_UNIT_KIND.resource,
      unitIndex: 0,
      text: version.body,
      tokens: version.tokens,
      lexical: sections.length === 0,
      semantic: true,
    }),
  ]

  let bodyBytes: Uint8Array | undefined
  for (const section of sections) {
    assertSectionBelongsToVersion(section, version)
    bodyBytes ??= new TextEncoder().encode(version.body)
    const sectionText = sliceUtf8ByteRangeFromBytes(
      bodyBytes,
      section.startByte,
      section.endByte,
    )
    units.push(
      definition({
        resourceID: version.resourceID,
        version: version.version,
        kind: INDEX_UNIT_KIND.section,
        sectionIndex: section.index,
        unitIndex: section.index,
        text: sectionText,
        tokens: section.tokens,
        lexical: true,
        semantic: true,
      }),
    )
    if (fragmenter !== undefined) {
      units.push(...sectionFragmentDefinitions(version, section, sectionText, fragmenter))
    }
  }

  return Object.freeze(units)
}
