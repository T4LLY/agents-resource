import type { Database } from "bun:sqlite"

import { edgeSpace, selfSpace, type ResourceSpace } from "../auth/space.js"
import {
  RESOURCE_MIME,
  type ResourceMime,
  type ResourceRecord,
  type ResourceVersionRecord,
} from "../resource/model.js"

export interface NewResourceRecord {
  readonly id: string
  readonly spaceID: number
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

const UTF8_DECODER = new TextDecoder("utf-8", { fatal: true })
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
  readonly created_at: string
  readonly current_version: number
}

interface VersionRow {
  readonly resource_id: string
  readonly version: number
  readonly raw_body: Uint8Array
  readonly mime: string
  readonly version_created_at: string
  readonly tokens: number
  readonly lines: number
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

/** Resolve one canonical domain Space to one stable SQLite row. */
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
  validatePositiveInteger(record.currentVersion, "currentVersion")
  database
    .query(
      "INSERT INTO resources(id, space_id, created_at, current_version) VALUES (?, ?, ?, ?)",
    )
    .run(record.id, record.spaceID, record.createdAt, record.currentVersion)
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
  return Object.freeze({
    resourceID: row.resource_id,
    version: validatePositiveInteger(row.version, "version"),
    body: UTF8_DECODER.decode(row.raw_body),
    mime: mime(row.mime),
    versionCreatedAt: row.version_created_at,
    tokens: validateNonNegativeInteger(row.tokens, "tokens"),
    lines: validateNonNegativeInteger(row.lines, "lines"),
  })
}
