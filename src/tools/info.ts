import type { Database } from "bun:sqlite"

import type { ResourceMime } from "../resource/model.js"
import {
  formatPublicLocalTimestamp,
  readAuthorizedResourceVersion,
} from "../resource/version.js"

export interface ResourceInfoResult {
  readonly id: string
  readonly version: number
  readonly mime: ResourceMime
  readonly created_at: string
  readonly version_created_at: string
  readonly tokens: number
  readonly lines: number
}

export function getResourceInfo(
  database: Database,
  callerSessionID: string,
  id: string,
  version?: number,
): ResourceInfoResult {
  const selected = readAuthorizedResourceVersion(database, callerSessionID, id, version)
  return Object.freeze({
    id: selected.resource.id,
    version: selected.version.version,
    mime: selected.version.mime,
    created_at: formatPublicLocalTimestamp(selected.resource.createdAt),
    version_created_at: formatPublicLocalTimestamp(selected.version.versionCreatedAt),
    tokens: selected.version.tokens,
    lines: selected.version.lines,
  })
}
