import type { Database } from "bun:sqlite"

import { edgeSpace, selfSpace, type ResourceSpace } from "../auth/space.js"
import {
  RESOURCE_MIME,
  type ResourceMime,
  type ResourceRecord,
  type ResourceSectionRecord,
  type ResourceVersionMetadataRecord,
  type ResourceVersionRecord,
} from "../resource/model.js"

export interface NewResourceRecord {
  readonly id: string
  readonly spaceID: number
  readonly rootSessionID: string
  readonly createdAt: string
  readonly currentVersion: number
}

export interface NewResourceVersionRecord {
  readonly resourceID: string
  readonly version: number
  readonly body: string
  readonly mime: ResourceMime
  readonly versionCreatedAt: string
  readonly tokens: number
  readonly lines: number
}


export interface NewResourceSectionRecord {
  readonly resourceID: string
  readonly version: number
  readonly index: number
  readonly path: readonly string[]
  readonly startByte: number
  readonly endByte: number
  readonly lines: number
  readonly tokens: number
}

const UTF8_DECODER = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true })
const UTF8_ENCODER = new TextEncoder()

function exactUtf8Bytes(source: string): Uint8Array {
  const encoded = UTF8_ENCODER.encode(source)
  if (UTF8_DECODER.decode(encoded) !== source) {
    throw new TypeError("Resource body must be valid UTF-8 text")
  }
  return encoded
}

interface SpaceRow {
  readonly id: number
  readonly kind: string
  readonly self_session_id: string | null
  readonly parent_session_id: string | null
  readonly child_session_id: string | null
}

interface ResourceRow extends SpaceRow {
  readonly resource_id: string
  readonly root_session_id: string
  readonly created_at: string
  readonly current_version: number
}


interface SectionRow {
  readonly resource_id: string
  readonly version: number
  readonly section_index: number
  readonly path_json: string
  readonly start_byte: number
  readonly end_byte: number
  readonly lines: number
  readonly tokens: number
}

interface VersionMetadataRow {
  readonly resource_id: string
  readonly version: number
  readonly mime: string
  readonly version_created_at: string
  readonly tokens: number
  readonly lines: number
}

interface VersionRow extends VersionMetadataRow {
  readonly raw_body: Uint8Array
}

function validateNonNegativeInteger(value: number, label: string): number {
  if (!Number.isInteger(value) || value < 0) {
    throw new TypeError(`${label} must be a non-negative integer`)
  }
  return value
}

function validatePositiveInteger(value: number, label: string): number {
  if (!Number.isInteger(value) || value < 1) {
    throw new TypeError(`${label} must be a positive integer`)
  }
  return value
}

function rowSpace(row: SpaceRow): ResourceSpace {
  if (row.kind === "self" && row.self_session_id !== null) {
    return selfSpace(row.self_session_id)
  }
  if (
    row.kind === "edge" &&
    row.parent_session_id !== null &&
    row.child_session_id !== null
  ) {
    return edgeSpace(row.parent_session_id, row.child_session_id)
  }
  throw new Error(`Invalid persisted Resource space row ${row.id}`)
}

function mime(value: string): ResourceMime {
  if (value === RESOURCE_MIME.markdown || value === RESOURCE_MIME.json) return value
  throw new Error(`Invalid persisted Resource MIME: ${value}`)
}

function versionMetadataRecord(row: VersionMetadataRow): ResourceVersionMetadataRecord {
  return Object.freeze({
    resourceID: row.resource_id,
    version: validatePositiveInteger(row.version, "version"),
    mime: mime(row.mime),
    versionCreatedAt: row.version_created_at,
    tokens: validateNonNegativeInteger(row.tokens, "tokens"),
    lines: validateNonNegativeInteger(row.lines, "lines"),
  })
}

/** Resolve one canonical domain Space to one stable SQLite row. */
export function findResourceSpaceID(
  database: Database,
  space: ResourceSpace,
): number | undefined {
  if (space.kind === "self") {
    const row = database
      .query("SELECT id FROM spaces WHERE kind = 'self' AND self_session_id = ?")
      .get(space.sessionID) as { readonly id: number } | null
    return row === null ? undefined : validatePositiveInteger(row.id, "space id")
  }

  const row = database
    .query(
      "SELECT id FROM spaces WHERE kind = 'edge' AND parent_session_id = ? AND child_session_id = ?",
    )
    .get(space.parentSessionID, space.childSessionID) as { readonly id: number } | null
  return row === null ? undefined : validatePositiveInteger(row.id, "space id")
}

/** List only persisted child edge identities for one parent Session. */
export function listPersistedChildSessionIDs(
  database: Database,
  parentSessionID: string,
): readonly string[] {
  const rows = database
    .query(
      "SELECT child_session_id FROM spaces WHERE kind = 'edge' AND parent_session_id = ? ORDER BY child_session_id",
    )
    .all(parentSessionID) as readonly { readonly child_session_id: string | null }[]

  return Object.freeze(
    rows.map((row) => {
      const childSessionID = row.child_session_id
      if (typeof childSessionID !== "string" || childSessionID.trim() === "") {
        throw new Error("Persisted child Resource space has an invalid Session id")
      }
      return childSessionID
    }),
  )
}

export function ensureResourceSpace(database: Database, space: ResourceSpace): number {
  if (space.kind === "self") {
    database
      .query(
        "INSERT OR IGNORE INTO spaces(kind, self_session_id) VALUES ('self', ?)",
      )
      .run(space.sessionID)
    const row = database
      .query("SELECT id FROM spaces WHERE kind = 'self' AND self_session_id = ?")
      .get(space.sessionID) as { readonly id: number } | null
    if (row === null) throw new Error("Failed to resolve self Resource space")
    return row.id
  }

  database
    .query(
      "INSERT OR IGNORE INTO spaces(kind, parent_session_id, child_session_id) VALUES ('edge', ?, ?)",
    )
    .run(space.parentSessionID, space.childSessionID)
  const row = database
    .query(
      "SELECT id FROM spaces WHERE kind = 'edge' AND parent_session_id = ? AND child_session_id = ?",
    )
    .get(space.parentSessionID, space.childSessionID) as
    | { readonly id: number }
    | null
  if (row === null) throw new Error("Failed to resolve edge Resource space")
  return row.id
}

export function insertResourceRecord(
  database: Database,
  record: NewResourceRecord,
): void {
  validatePositiveInteger(record.spaceID, "spaceID")
  if (record.rootSessionID.trim() === "") {
    throw new TypeError("rootSessionID must be a non-empty Session id")
  }
  validatePositiveInteger(record.currentVersion, "currentVersion")
  database
    .query(
      "INSERT INTO resources(id, space_id, root_session_id, created_at, current_version) VALUES (?, ?, ?, ?, ?)",
    )
    .run(record.id, record.spaceID, record.rootSessionID, record.createdAt, record.currentVersion)
}

/** Persist the exact source as UTF-8 bytes; no JSON or Markdown normalization occurs. */
export function insertResourceVersionRecord(
  database: Database,
  record: NewResourceVersionRecord,
): void {
  validatePositiveInteger(record.version, "version")
  validateNonNegativeInteger(record.tokens, "tokens")
  validateNonNegativeInteger(record.lines, "lines")
  database
    .query(
      `INSERT INTO resource_versions(
        resource_id, version, raw_body, mime, version_created_at, tokens, lines
      ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      record.resourceID,
      record.version,
      exactUtf8Bytes(record.body),
      record.mime,
      record.versionCreatedAt,
      record.tokens,
      record.lines,
    )
}

/** Read Resource identity/scope without touching any version body. */
export function getResourceRecord(
  database: Database,
  resourceID: string,
): ResourceRecord | undefined {
  const row = database
    .query(
      `SELECT
        r.id AS resource_id,
        r.root_session_id,
        r.created_at,
        r.current_version,
        s.id,
        s.kind,
        s.self_session_id,
        s.parent_session_id,
        s.child_session_id
      FROM resources r
      JOIN spaces s ON s.id = r.space_id
      WHERE r.id = ?`,
    )
    .get(resourceID) as ResourceRow | null

  if (row === null) return undefined
  return Object.freeze({
    id: row.resource_id,
    space: rowSpace(row),
    rootSessionID: row.root_session_id,
    createdAt: row.created_at,
    currentVersion: validatePositiveInteger(row.current_version, "current_version"),
  })
}

export function getResourceVersionRecord(
  database: Database,
  resourceID: string,
  version: number,
): ResourceVersionRecord | undefined {
  validatePositiveInteger(version, "version")
  const row = database
    .query(
      `SELECT resource_id, version, raw_body, mime, version_created_at, tokens, lines
       FROM resource_versions
       WHERE resource_id = ? AND version = ?`,
    )
    .get(resourceID, version) as VersionRow | null

  if (row === null) return undefined
  const metadata = versionMetadataRecord(row)
  return Object.freeze({
    resourceID: metadata.resourceID,
    version: metadata.version,
    body: UTF8_DECODER.decode(row.raw_body),
    mime: metadata.mime,
    versionCreatedAt: metadata.versionCreatedAt,
    tokens: metadata.tokens,
    lines: metadata.lines,
  })
}

export function getResourceVersionMetadataRecord(
  database: Database,
  resourceID: string,
  version: number,
): ResourceVersionMetadataRecord | undefined {
  validatePositiveInteger(version, "version")
  const row = database
    .query(
      `SELECT resource_id, version, mime, version_created_at, tokens, lines
       FROM resource_versions
       WHERE resource_id = ? AND version = ?`,
    )
    .get(resourceID, version) as VersionMetadataRow | null
  return row === null ? undefined : versionMetadataRecord(row)
}

function sectionPath(value: string): readonly string[] {
  const parsed = JSON.parse(value) as unknown
  if (!Array.isArray(parsed) || parsed.some((part) => typeof part !== "string")) {
    throw new Error("Invalid persisted Markdown section path")
  }
  return Object.freeze([...parsed])
}

function sectionRecord(row: SectionRow): ResourceSectionRecord {
  const startByte = validateNonNegativeInteger(row.start_byte, "start_byte")
  const endByte = validateNonNegativeInteger(row.end_byte, "end_byte")
  if (endByte < startByte) throw new Error("Invalid persisted Markdown section byte range")
  return Object.freeze({
    resourceID: row.resource_id,
    version: validatePositiveInteger(row.version, "version"),
    index: validateNonNegativeInteger(row.section_index, "section_index"),
    path: sectionPath(row.path_json),
    startByte,
    endByte,
    lines: validateNonNegativeInteger(row.lines, "lines"),
    tokens: validateNonNegativeInteger(row.tokens, "tokens"),
  })
}

export function insertResourceSectionRecords(
  database: Database,
  records: readonly NewResourceSectionRecord[],
): void {
  const insert = database.query(
    `INSERT INTO sections(
      resource_id, version, section_index, path_json, start_byte, end_byte, lines, tokens
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  )

  for (const record of records) {
    validatePositiveInteger(record.version, "version")
    validateNonNegativeInteger(record.index, "section index")
    validateNonNegativeInteger(record.startByte, "startByte")
    validateNonNegativeInteger(record.endByte, "endByte")
    if (record.endByte < record.startByte) {
      throw new RangeError("Section endByte must be greater than or equal to startByte")
    }
    validateNonNegativeInteger(record.lines, "lines")
    validateNonNegativeInteger(record.tokens, "tokens")
    insert.run(
      record.resourceID,
      record.version,
      record.index,
      JSON.stringify(record.path),
      record.startByte,
      record.endByte,
      record.lines,
      record.tokens,
    )
  }
}

export function listResourceSectionRecords(
  database: Database,
  resourceID: string,
  version: number,
): readonly ResourceSectionRecord[] {
  validatePositiveInteger(version, "version")
  const rows = database
    .query(
      `SELECT resource_id, version, section_index, path_json, start_byte, end_byte, lines, tokens
       FROM sections
       WHERE resource_id = ? AND version = ?
       ORDER BY section_index`,
    )
    .all(resourceID, version) as readonly SectionRow[]
  return Object.freeze(rows.map(sectionRecord))
}

export function getResourceSectionRecord(
  database: Database,
  resourceID: string,
  version: number,
  index: number,
): ResourceSectionRecord | undefined {
  validatePositiveInteger(version, "version")
  validateNonNegativeInteger(index, "section index")
  const row = database
    .query(
      `SELECT resource_id, version, section_index, path_json, start_byte, end_byte, lines, tokens
       FROM sections
       WHERE resource_id = ? AND version = ? AND section_index = ?`,
    )
    .get(resourceID, version, index) as SectionRow | null
  return row === null ? undefined : sectionRecord(row)
}

export interface NewIndexUnitRecord {
  readonly unitKey: string
  readonly spaceID: number
  readonly resourceID: string
  readonly version: number
  readonly unitKind: "resource" | "section" | "fragment" | "json"
  readonly sectionIndex?: number
  readonly unitIndex: number
  readonly contentHash: string
  readonly tokens: number
}

export interface IndexUnitRecord extends NewIndexUnitRecord {
  readonly id: number
}

interface IndexUnitRow {
  readonly id: number
  readonly unit_key: string
  readonly space_id: number
  readonly resource_id: string
  readonly version: number
  readonly unit_kind: "resource" | "section" | "fragment" | "json"
  readonly section_index: number | null
  readonly unit_index: number
  readonly content_hash: string
  readonly tokens: number
}

function indexUnitRecord(row: IndexUnitRow): IndexUnitRecord {
  return Object.freeze({
    id: validatePositiveInteger(row.id, "index unit id"),
    unitKey: row.unit_key,
    spaceID: validatePositiveInteger(row.space_id, "space_id"),
    resourceID: row.resource_id,
    version: validatePositiveInteger(row.version, "version"),
    unitKind: row.unit_kind,
    ...(row.section_index === null
      ? {}
      : { sectionIndex: validateNonNegativeInteger(row.section_index, "section_index") }),
    unitIndex: validateNonNegativeInteger(row.unit_index, "unit_index"),
    contentHash: row.content_hash,
    tokens: validateNonNegativeInteger(row.tokens, "tokens"),
  })
}

export function getResourceSpaceID(
  database: Database,
  resourceID: string,
): number | undefined {
  const row = database
    .query("SELECT space_id FROM resources WHERE id = ?")
    .get(resourceID) as { readonly space_id: number } | null
  return row === null ? undefined : validatePositiveInteger(row.space_id, "space_id")
}

export function insertIndexUnitRecord(
  database: Database,
  record: NewIndexUnitRecord,
): number {
  validatePositiveInteger(record.spaceID, "spaceID")
  validatePositiveInteger(record.version, "version")
  validateNonNegativeInteger(record.unitIndex, "unitIndex")
  validateNonNegativeInteger(record.tokens, "tokens")
  if (record.sectionIndex !== undefined) {
    validateNonNegativeInteger(record.sectionIndex, "sectionIndex")
  }
  if (record.unitKey.length === 0) throw new TypeError("unitKey must not be empty")
  if (record.contentHash.length === 0) throw new TypeError("contentHash must not be empty")

  const row = database
    .query(
      `INSERT INTO index_units(
        unit_key, space_id, resource_id, version, unit_kind,
        section_index, unit_index, content_hash, tokens
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      RETURNING id`,
    )
    .get(
      record.unitKey,
      record.spaceID,
      record.resourceID,
      record.version,
      record.unitKind,
      record.sectionIndex ?? null,
      record.unitIndex,
      record.contentHash,
      record.tokens,
    ) as { readonly id: number } | null
  if (row === null) throw new Error("Failed to insert Resource index unit")
  return validatePositiveInteger(row.id, "index unit id")
}

export function listIndexUnitRecords(
  database: Database,
  resourceID: string,
): readonly IndexUnitRecord[] {
  const rows = database
    .query(
      `SELECT
        id, unit_key, space_id, resource_id, version, unit_kind,
        section_index, unit_index, content_hash, tokens
       FROM index_units
       WHERE resource_id = ?
       ORDER BY id`,
    )
    .all(resourceID) as readonly IndexUnitRow[]
  return Object.freeze(rows.map(indexUnitRecord))
}

/** Delete only durable index-unit metadata; FTS/vec membership must be removed first. */
export function deleteIndexUnitRecordsForResource(
  database: Database,
  resourceID: string,
): void {
  database.query("DELETE FROM index_units WHERE resource_id = ?").run(resourceID)
}

/** Compare-and-set the current immutable Version inside the caller's write transaction. */
export function updateResourceCurrentVersion(
  database: Database,
  resourceID: string,
  expectedVersion: number,
  nextVersion: number,
): void {
  validatePositiveInteger(expectedVersion, "expectedVersion")
  validatePositiveInteger(nextVersion, "nextVersion")
  if (nextVersion !== expectedVersion + 1) {
    throw new RangeError("nextVersion must be exactly expectedVersion + 1")
  }
  const result = database
    .query(
      `UPDATE resources
       SET current_version = ?
       WHERE id = ? AND current_version = ?`,
    )
    .run(nextVersion, resourceID, expectedVersion)
  if (result.changes !== 1) {
    throw new Error("Resource current version changed before apply committed")
  }
}
