import type { Database } from "bun:sqlite"

import { assertSpaceAccessible } from "../auth/authorize.js"
import {
  deleteIndexUnitRecordsForResource,
  getResourceRecord,
  getResourceSpaceID,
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
  getOrCreateCachedEmbedding,
  insertSemanticIndexRow,
} from "../search/semantic.js"
import type { Model2VecModel } from "./semantic-id/model2vec.js"
import type { ResourceRecord, ResourceVersionRecord } from "./model.js"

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

export interface AuthorizedResourceVersion {
  readonly resource: ResourceRecord
  readonly version: ResourceVersionRecord
}

/** Resolve scope authorization before reading an immutable version body. */
export function readAuthorizedResourceVersion(
  database: Database,
  callerSessionID: string,
  resourceID: string,
  version?: number,
): AuthorizedResourceVersion {
  const resource = getResourceRecord(database, resourceID)
  if (resource === undefined) throw new Error("Resource not found")

  assertSpaceAccessible(callerSessionID, resource.space)
  const targetVersion = selectedVersion(version, resource.currentVersion)
  const record = getResourceVersionRecord(database, resourceID, targetVersion)
  if (record === undefined) throw new Error("Resource version not found")

  return Object.freeze({ resource, version: record })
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

export interface CurrentVersionIndexOptions {
  readonly fragmenter?: MarkdownFragmenter
}

interface PreparedIndexUnit {
  readonly definition: SearchIndexUnitDefinition
  readonly embedding?: Float32Array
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

/**
 * Atomically replace searchable membership for one Resource with its current
 * immutable Version. Embeddings are resolved before the swap so an embedding
 * failure leaves the previous searchable index intact; cache rows are reusable
 * state and remain independent from index membership.
 */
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
  const units = buildVersionIndexUnits(version, sections, options.fragmenter)
  const prepared = prepareIndexUnits(database, model, units)

  withTransaction(database, () => {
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

    for (const item of prepared) {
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
        insertSemanticIndexRow(database, indexUnitID, spaceID, unit.kind, item.embedding)
      }
    }
  })
}
