import { parsePublicResourceID, RESOURCE_ID_DESCRIPTION, withPublicResourceID } from "../resource/public-id.js"
import type { Database } from "bun:sqlite"

import type { ResourceToolDefinition, ResourceToolExecutionContext } from "../adapter/opencode.js"
import type { SessionTopology } from "../auth/authorize.js"
import { jsonResult, optionalInteger, throwIfAborted } from "./arguments.js"
import { resolveResourceToolDatabase, type ResourceToolDatabase } from "./database.js"

import type { ResourceMime } from "../resource/model.js"
import {
  formatPublicLocalTimestamp,
  readAuthorizedResourceVersionMetadata,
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

export async function getResourceInfo(
  database: Database,
  callerSessionID: string,
  id: string,
  topology: SessionTopology,
  version?: number,
): Promise<ResourceInfoResult> {
  const selected = await readAuthorizedResourceVersionMetadata(
    database,
    callerSessionID,
    id,
    topology,
    version,
  )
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

export function createInfoResourceTool(
  database: ResourceToolDatabase,
  topology: SessionTopology,
): ResourceToolDefinition {
  return Object.freeze({
    description: "Inspect current or historical Resource metadata.",
    args: Object.freeze({
      id: Object.freeze({ type: "string" as const, minLength: 1, description: RESOURCE_ID_DESCRIPTION }),
      version: Object.freeze({ type: "number" as const, optional: true, integer: true, minimum: 1 }),
    }),
    async execute(args: Readonly<Record<string, unknown>>, context: ResourceToolExecutionContext) {
      throwIfAborted(context)
      const id = parsePublicResourceID(args["id"])
      const result = await getResourceInfo(
        resolveResourceToolDatabase(database, context),
        context.sessionID,
        id,
        topology,
        optionalInteger(args, "version", 1),
      )
      return jsonResult(withPublicResourceID(result))
    },
  })
}
