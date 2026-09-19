import type { Database } from "bun:sqlite"

import { sliceUtf8ByteRange } from "../document/markdown.js"
import { RESOURCE_MIME } from "../resource/model.js"
import { readAuthorizedResourceVersion } from "../resource/version.js"
import { serializeJsonPathValue } from "../search/json.js"
import { getResourceSectionRecord } from "../storage/repository.js"

export interface GetResourceInput {
  readonly id: string
  readonly version?: number
  readonly section?: number
  readonly path?: string
}

export function getResourceContent(
  database: Database,
  callerSessionID: string,
  input: GetResourceInput,
): string {
  if (input.section !== undefined && input.path !== undefined) {
    throw new TypeError("section and path are mutually exclusive")
  }

  const selected = readAuthorizedResourceVersion(
    database,
    callerSessionID,
    input.id,
    input.version,
  )

  if (input.section !== undefined) {
    if (selected.version.mime !== RESOURCE_MIME.markdown) {
      throw new TypeError("section is valid only for Markdown Resources")
    }
    const section = getResourceSectionRecord(
      database,
      selected.resource.id,
      selected.version.version,
      input.section,
    )
    if (section === undefined) throw new RangeError("Markdown section does not exist")
    return sliceUtf8ByteRange(
      selected.version.body,
      section.startByte,
      section.endByte,
    )
  }

  if (input.path !== undefined) {
    if (selected.version.mime !== RESOURCE_MIME.json) {
      throw new TypeError("path is valid only for JSON Resources")
    }
    return serializeJsonPathValue(selected.version.body, input.path)
  }

  return selected.version.body
}
