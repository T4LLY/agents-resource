import type { Database } from "bun:sqlite"

import { assertSpaceAccessible } from "../auth/authorize.js"
import {
  getResourceRecord,
  getResourceVersionRecord,
} from "../storage/repository.js"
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
