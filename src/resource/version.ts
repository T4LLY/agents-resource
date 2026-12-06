import type { Database } from "bun:sqlite"

import { assertSpaceAccessible, type SessionTopology } from "../auth/authorize.js"
import { sameResourceSpace } from "../auth/space.js"
import { extractMarkdownSections, type ExtractedMarkdownSection } from "../document/markdown.js"
import {
  deleteIndexUnitRecordsForResource,
  getResourceRecord,
  getResourceSpaceID,
  getResourceVersionMetadataRecord,
  getResourceVersionRecord,
  insertIndexUnitRecord,
  listIndexUnitRecords,
  listResourceSectionRecords,
} from "../storage/repository.js"
import { withTransaction } from "../storage/database.js"
import {
  buildVersionIndexUnits,
  type MarkdownFragmenter,
  type SearchIndexUnitDefinition,
} from "../search/fragment.js"
import {
  deleteLexicalIndexRows,
  insertLexicalIndexRow,
} from "../search/lexical.js"
import {
  deleteSemanticIndexRows,
  embeddingProfile,
  getOrCreateCachedEmbedding,
  insertSemanticIndexRow,
} from "../search/semantic.js"
import { classifyResourceContent } from "./classify.js"
import {
  RESOURCE_MIME,
  type ResourceMime,
  type ResourceRecord,
  type ResourceSectionRecord,
  type ResourceVersionMetadataRecord,
  type ResourceVersionRecord,
  type TokenCounter,
} from "./model.js"
import type { Model2VecModel } from "./semantic-id/model2vec.js"

const LOCAL_TIMESTAMP_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/

function validDate(value: Date): Date {
  if (!Number.isFinite(value.getTime())) {
    throw new TypeError("Timestamp must represent a valid instant")
  }
  return value
}

function pad2(value: number): string {
  return String(value).padStart(2, "0")
}

function selectedVersion(value: number | undefined, currentVersion: number): number {
  const version = value ?? currentVersion
  if (!Number.isInteger(version) || version < 1) {
    throw new RangeError("version must be a positive integer")
  }
  return version
}

function tokenCount(countTokens: TokenCounter, source: string): number {
  const value = countTokens(source)
  if (!Number.isInteger(value) || value < 0) {
    throw new TypeError("TokenCounter must return a non-negative integer")
  }
  return value
}

export interface AuthorizedResourceVersion {
  readonly resource: ResourceRecord
  readonly version: ResourceVersionRecord
}

export interface AuthorizedResourceVersionMetadata {
  readonly resource: ResourceRecord
  readonly version: ResourceVersionMetadataRecord
}

/** Resolve scope authorization before reading an immutable version body. */
export async function readAuthorizedResourceVersion(
  database: Database,
  callerSessionID: string,
  resourceID: string,
  topology: SessionTopology,
  version?: number,
): Promise<AuthorizedResourceVersion> {
  const resource = getResourceRecord(database, resourceID)
  if (resource === undefined) throw new Error("Resource not found")

  await assertSpaceAccessible(callerSessionID, resource.space, topology)
  return withTransaction(database, () => {
    // Authorization may suspend while another connection commits an apply.
    // Read identity and version from the same post-authorization snapshot.
    const current = getResourceRecord(database, resourceID)
    if (current === undefined || !sameResourceSpace(resource.space, current.space)) {
      throw new Error("Resource no longer exists in the authorized space")
    }
    const targetVersion = selectedVersion(version, current.currentVersion)
    const record = getResourceVersionRecord(database, resourceID, targetVersion)
    if (record === undefined) throw new Error("Resource version not found")
    return Object.freeze({ resource: current, version: record })
  })
}

/** Resolve authorized Resource/version metadata without loading its body. */
export async function readAuthorizedResourceVersionMetadata(
  database: Database,
  callerSessionID: string,
  resourceID: string,
  topology: SessionTopology,
  version?: number,
): Promise<AuthorizedResourceVersionMetadata> {
  const resource = getResourceRecord(database, resourceID)
  if (resource === undefined) throw new Error("Resource not found")

  await assertSpaceAccessible(callerSessionID, resource.space, topology)
  return withTransaction(database, () => {
    // Authorization may suspend while another connection commits an apply.
    // Read identity and version from the same post-authorization snapshot.
    const current = getResourceRecord(database, resourceID)
    if (current === undefined || !sameResourceSpace(resource.space, current.space)) {
      throw new Error("Resource no longer exists in the authorized space")
    }
    const targetVersion = selectedVersion(version, current.currentVersion)
    const record = getResourceVersionMetadataRecord(database, resourceID, targetVersion)
    if (record === undefined) throw new Error("Resource version not found")
    return Object.freeze({ resource: current, version: record })
  })
}

export function sliceUnicodeCharacters(
  source: string,
  offset: number,
  limit: number,
): string {
  if (!Number.isInteger(offset) || offset < 0) {
    throw new RangeError("offset must be a non-negative integer")
  }
  if (!Number.isInteger(limit) || limit < 1) {
    throw new RangeError("limit must be a positive integer")
  }
  return Array.from(source).slice(offset, offset + limit).join("")
}

function logicalLineChunks(source: string): readonly string[] {
  if (source.length === 0) return []

  const chunks: string[] = []
  let start = 0
  let index = 0
  while (index < source.length) {
    const character = source[index]
    if (character === "\r") {
      const end = index + (source[index + 1] === "\n" ? 2 : 1)
      chunks.push(source.slice(start, end))
      start = end
      index = end
      continue
    }
    if (character === "\n") {
      const end = index + 1
      chunks.push(source.slice(start, end))
      start = end
    }
    index += 1
  }

  if (start < source.length) chunks.push(source.slice(start))
  return chunks
}

export function logicalLineCount(source: string): number {
  return logicalLineChunks(source).length
}

export function sliceLogicalLines(
  source: string,
  offset: number,
  limit: number,
): string {
  if (!Number.isInteger(offset) || offset < 0) {
    throw new RangeError("offset must be a non-negative integer")
  }
  if (!Number.isInteger(limit) || limit < 1) {
    throw new RangeError("limit must be a positive integer")
  }
  return logicalLineChunks(source).slice(offset, offset + limit).join("")
}

/** Serialize an internal timestamp as a canonical UTC instant. */
export function toPersistedUtcTimestamp(value: Date = new Date()): string {
  return validDate(value).toISOString()
}

/** Convert a persisted UTC instant to the required local second-precision display. */
export function formatPublicLocalTimestamp(value: string | Date): string {
  const date = validDate(typeof value === "string" ? new Date(value) : value)
  return [
    String(date.getFullYear()).padStart(4, "0"),
    "-",
    pad2(date.getMonth() + 1),
    "-",
    pad2(date.getDate()),
    "T",
    pad2(date.getHours()),
    ":",
    pad2(date.getMinutes()),
    ":",
    pad2(date.getSeconds()),
  ].join("")
}

export function isPublicLocalTimestamp(value: string): boolean {
  return LOCAL_TIMESTAMP_PATTERN.test(value)
}

export interface PreparedResourceVersionContent {
  readonly body: string
  readonly mime: ResourceMime
  readonly tokens: number
  readonly lines: number
  readonly sections: readonly ExtractedMarkdownSection[]
}

/** Classify and derive immutable metadata once, before a Version transaction begins. */
export function prepareResourceVersionContent(
  body: string,
  countTokens: TokenCounter,
): PreparedResourceVersionContent {
  const mime = classifyResourceContent(body)
  const sections = mime === RESOURCE_MIME.markdown
    ? extractMarkdownSections(body, countTokens)
    : Object.freeze([])
  return Object.freeze({
    body,
    mime,
    tokens: tokenCount(countTokens, body),
    lines: logicalLineCount(body),
    sections,
  })
}

export interface CurrentVersionIndexOptions {
  readonly fragmenter?: MarkdownFragmenter
}

interface PreparedIndexUnit {
  readonly definition: SearchIndexUnitDefinition
  readonly embedding?: Float32Array
}

export interface PreparedResourceVersionIndex {
  readonly resourceID: string
  readonly version: number
  readonly profile: string | undefined
  readonly units: readonly PreparedIndexUnit[]
}

function prepareIndexUnits(
  database: Database,
  model: Model2VecModel,
  units: readonly SearchIndexUnitDefinition[],
): readonly PreparedIndexUnit[] {
  const resolved = new Map<string, Float32Array>()
  return Object.freeze(
    units.map((definition) => {
      if (!definition.semantic) return Object.freeze({ definition })
      let embedding = resolved.get(definition.contentHash)
      if (embedding === undefined) {
        embedding = getOrCreateCachedEmbedding(
          database,
          model,
          definition.contentHash,
          definition.text,
        )
        resolved.set(definition.contentHash, embedding)
      }
      return Object.freeze({ definition, embedding })
    }),
  )
}

/** Prepare deterministic index units and embeddings before taking a Version write lock. */
export function prepareResourceVersionIndex(
  database: Database,
  version: ResourceVersionRecord,
  sections: readonly ResourceSectionRecord[],
  model: Model2VecModel,
  options: CurrentVersionIndexOptions = {},
): PreparedResourceVersionIndex {
  const units = buildVersionIndexUnits(version, sections, options.fragmenter)
  return Object.freeze({
    resourceID: version.resourceID,
    version: version.version,
    profile: units.some((unit) => unit.semantic) ? embeddingProfile(model) : undefined,
    units: prepareIndexUnits(database, model, units),
  })
}

/**
 * Replace searchable membership for a Version that is already current using
 * index data prepared before the caller's write transaction began.
 */
export function replaceResourceVersionIndex(
  database: Database,
  resourceID: string,
  version: ResourceVersionRecord,
  prepared: PreparedResourceVersionIndex,
): void {
  if (prepared.resourceID !== resourceID || prepared.version !== version.version) {
    throw new Error("Prepared Resource index does not match the committed Version")
  }
  const current = getResourceRecord(database, resourceID)
  if (current === undefined) throw new Error("Resource disappeared during indexing")
  if (current.currentVersion !== version.version) {
    throw new Error("Resource current version changed during indexing")
  }
  const spaceID = getResourceSpaceID(database, resourceID)
  if (spaceID === undefined) throw new Error("Resource storage space not found")

  const existingIndexUnitIDs = listIndexUnitRecords(database, resourceID).map(({ id }) => id)
  deleteLexicalIndexRows(database, existingIndexUnitIDs)
  deleteSemanticIndexRows(database, existingIndexUnitIDs)
  deleteIndexUnitRecordsForResource(database, resourceID)

  for (const item of prepared.units) {
    const unit = item.definition
    const indexUnitID = insertIndexUnitRecord(database, {
      unitKey: unit.unitKey,
      spaceID,
      resourceID: unit.resourceID,
      version: unit.version,
      unitKind: unit.kind,
      ...(unit.sectionIndex === undefined ? {} : { sectionIndex: unit.sectionIndex }),
      unitIndex: unit.unitIndex,
      contentHash: unit.contentHash,
      tokens: unit.tokens,
    })
    if (unit.lexical) {
      insertLexicalIndexRow(database, indexUnitID, spaceID, unit.text)
    }
    if (unit.semantic) {
      if (item.embedding === undefined) {
        throw new Error("Prepared semantic index unit is missing its embedding")
      }
      if (prepared.profile === undefined) throw new Error("Prepared semantic index profile is missing")
      insertSemanticIndexRow(database, indexUnitID, spaceID, unit.kind, item.embedding, prepared.profile)
    }
  }
}

/** Atomically rebuild searchable membership for the current immutable Version. */
export function indexCurrentResourceVersion(
  database: Database,
  resourceID: string,
  model: Model2VecModel,
  options: CurrentVersionIndexOptions = {},
): void {
  const resource = getResourceRecord(database, resourceID)
  if (resource === undefined) throw new Error("Resource not found")
  const version = getResourceVersionRecord(database, resourceID, resource.currentVersion)
  if (version === undefined) throw new Error("Current Resource version not found")
  const sections = listResourceSectionRecords(database, resourceID, resource.currentVersion)

  const prepared = prepareResourceVersionIndex(database, version, sections, model, options)
  withTransaction(database, () => {
    replaceResourceVersionIndex(database, resourceID, version, prepared)
  })
}
