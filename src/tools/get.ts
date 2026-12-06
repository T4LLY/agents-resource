import { parsePublicResourceID, RESOURCE_ID_DESCRIPTION } from "../resource/public-id.js"
import type { Database } from "bun:sqlite"

import type { ResourceToolDefinition, ResourceToolExecutionContext } from "../adapter/opencode.js"
import type { SessionTopology } from "../auth/authorize.js"
import { optionalInteger, optionalString, throwIfAborted } from "./arguments.js"
import { resolveResourceToolDatabase, type ResourceToolDatabase } from "./database.js"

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

export async function getResourceContent(
  database: Database,
  callerSessionID: string,
  input: GetResourceInput,
  topology: SessionTopology,
): Promise<string> {
  if (input.section !== undefined && input.path !== undefined) {
    throw new TypeError("section and path are mutually exclusive")
  }

  const selected = await readAuthorizedResourceVersion(
    database,
    callerSessionID,
    input.id,
    topology,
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

export function createGetResourceTool(
  database: ResourceToolDatabase,
  topology: SessionTopology,
): ResourceToolDefinition {
  return Object.freeze({
    description: "Read current or historical Resource content, Markdown Section, or JSON path.",
    args: Object.freeze({
      id: Object.freeze({ type: "string" as const, minLength: 1, description: RESOURCE_ID_DESCRIPTION }),
      version: Object.freeze({ type: "number" as const, optional: true, integer: true, minimum: 1 }),
      section: Object.freeze({ type: "number" as const, optional: true, integer: true, minimum: 0 }),
      path: Object.freeze({ type: "string" as const, optional: true, minLength: 1 }),
    }),
    async execute(args: Readonly<Record<string, unknown>>, context: ResourceToolExecutionContext) {
      throwIfAborted(context)
      const id = parsePublicResourceID(args["id"])
      const version = optionalInteger(args, "version", 1)
      const section = optionalInteger(args, "section", 0)
      const path = optionalString(args, "path")
      return getResourceContent(
        resolveResourceToolDatabase(database, context),
        context.sessionID,
        {
          id,
          ...(version === undefined ? {} : { version }),
          ...(section === undefined ? {} : { section }),
          ...(path === undefined ? {} : { path }),
        },
        topology,
      )
    },
  })
}
