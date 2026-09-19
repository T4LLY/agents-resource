import type { Database } from "bun:sqlite"

import {
  readAuthorizedResourceVersion,
  sliceUnicodeCharacters,
} from "../resource/version.js"

export function sliceResourceContent(
  database: Database,
  callerSessionID: string,
  id: string,
  offset: number,
  limit: number,
  version?: number,
): string {
  const selected = readAuthorizedResourceVersion(database, callerSessionID, id, version)
  return sliceUnicodeCharacters(selected.version.body, offset, limit)
}
