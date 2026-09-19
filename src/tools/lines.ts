import type { Database } from "bun:sqlite"

import {
  readAuthorizedResourceVersion,
  sliceLogicalLines,
} from "../resource/version.js"

export function readResourceLines(
  database: Database,
  callerSessionID: string,
  id: string,
  offset: number,
  limit: number,
  version?: number,
): string {
  const selected = readAuthorizedResourceVersion(database, callerSessionID, id, version)
  return sliceLogicalLines(selected.version.body, offset, limit)
}
