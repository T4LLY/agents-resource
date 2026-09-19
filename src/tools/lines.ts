import type { Database } from "bun:sqlite"

import type { ResourceToolDefinition, ResourceToolExecutionContext } from "../adapter/opencode.js"
import { optionalInteger, requireInteger, requireString, throwIfAborted } from "./arguments.js"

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


export function createLinesResourceTool(database: Database): ResourceToolDefinition {
  return Object.freeze({
    description: "Read logical lines from a Resource version without synthetic line numbers.",
    args: Object.freeze({
      id: Object.freeze({ type: "string" as const, minLength: 1 }),
      offset: Object.freeze({ type: "number" as const, integer: true, minimum: 0 }),
      limit: Object.freeze({ type: "number" as const, integer: true, minimum: 1 }),
      version: Object.freeze({ type: "number" as const, optional: true, integer: true, minimum: 1 }),
    }),
    execute(args: Readonly<Record<string, unknown>>, context: ResourceToolExecutionContext) {
      throwIfAborted(context)
      return readResourceLines(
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
