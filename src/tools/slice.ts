import type { Database } from "bun:sqlite"

import type { ResourceToolDefinition, ResourceToolExecutionContext } from "../adapter/opencode.js"
import { optionalInteger, requireInteger, requireString, throwIfAborted } from "./arguments.js"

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


export function createSliceResourceTool(database: Database): ResourceToolDefinition {
  return Object.freeze({
    description: "Read a Unicode-character slice from a Resource version.",
    args: Object.freeze({
      id: Object.freeze({ type: "string" as const, minLength: 1 }),
      offset: Object.freeze({ type: "number" as const, integer: true, minimum: 0 }),
      limit: Object.freeze({ type: "number" as const, integer: true, minimum: 1 }),
      version: Object.freeze({ type: "number" as const, optional: true, integer: true, minimum: 1 }),
    }),
    execute(args: Readonly<Record<string, unknown>>, context: ResourceToolExecutionContext) {
      throwIfAborted(context)
      return sliceResourceContent(
        database,
        context.sessionID,
        requireString(args, "id"),
        requireInteger(args, "offset", 0),
        requireInteger(args, "limit", 1),
        optionalInteger(args, "version", 1),
      )
    },
  })
}
