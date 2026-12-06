import { parsePublicResourceID, RESOURCE_ID_DESCRIPTION } from "../resource/public-id.js"
import type { Database } from "bun:sqlite"

import type { ResourceToolDefinition, ResourceToolExecutionContext } from "../adapter/opencode.js"
import type { SessionTopology } from "../auth/authorize.js"
import { optionalInteger, requireInteger, throwIfAborted } from "./arguments.js"
import { resolveResourceToolDatabase, type ResourceToolDatabase } from "./database.js"

import {
  readAuthorizedResourceVersion,
  sliceUnicodeCharacters,
} from "../resource/version.js"

export async function sliceResourceContent(
  database: Database,
  callerSessionID: string,
  id: string,
  offset: number,
  limit: number,
  topology: SessionTopology,
  version?: number,
): Promise<string> {
  const selected = await readAuthorizedResourceVersion(
    database,
    callerSessionID,
    id,
    topology,
    version,
  )
  return sliceUnicodeCharacters(selected.version.body, offset, limit)
}

export function createSliceResourceTool(
  database: ResourceToolDatabase,
  topology: SessionTopology,
): ResourceToolDefinition {
  return Object.freeze({
    description: "Read a Unicode-character slice from a Resource version.",
    args: Object.freeze({
      id: Object.freeze({ type: "string" as const, minLength: 1, description: RESOURCE_ID_DESCRIPTION }),
      offset: Object.freeze({ type: "number" as const, integer: true, minimum: 0 }),
      limit: Object.freeze({ type: "number" as const, integer: true, minimum: 1 }),
      version: Object.freeze({ type: "number" as const, optional: true, integer: true, minimum: 1 }),
    }),
    async execute(args: Readonly<Record<string, unknown>>, context: ResourceToolExecutionContext) {
      throwIfAborted(context)
      const id = parsePublicResourceID(args["id"])
      return sliceResourceContent(
        resolveResourceToolDatabase(database, context),
        context.sessionID,
        id,
        requireInteger(args, "offset", 0),
        requireInteger(args, "limit", 1),
        topology,
        optionalInteger(args, "version", 1),
      )
    },
  })
}
