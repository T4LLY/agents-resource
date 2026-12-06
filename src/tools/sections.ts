import { parsePublicResourceID, RESOURCE_ID_DESCRIPTION } from "../resource/public-id.js"
import type { Database } from "bun:sqlite"

import type { ResourceToolDefinition, ResourceToolExecutionContext } from "../adapter/opencode.js"
import type { SessionTopology } from "../auth/authorize.js"
import { jsonResult, optionalInteger, throwIfAborted } from "./arguments.js"
import { resolveResourceToolDatabase, type ResourceToolDatabase } from "./database.js"

import { RESOURCE_MIME } from "../resource/model.js"
import { readAuthorizedResourceVersionMetadata } from "../resource/version.js"
import { listResourceSectionRecords } from "../storage/repository.js"

export interface PublicResourceSection {
  readonly index: number
  readonly path: readonly string[]
  readonly tokens: number
  readonly lines: number
}

export interface ResourceSectionsResult {
  readonly section_count: number
  readonly sections: readonly PublicResourceSection[]
}

export async function listResourceSections(
  database: Database,
  callerSessionID: string,
  id: string,
  topology: SessionTopology,
  version?: number,
): Promise<ResourceSectionsResult> {
  const selected = await readAuthorizedResourceVersionMetadata(
    database,
    callerSessionID,
    id,
    topology,
    version,
  )
  if (selected.version.mime === RESOURCE_MIME.json) {
    return Object.freeze({ section_count: 0, sections: Object.freeze([]) })
  }

  const sections = listResourceSectionRecords(
    database,
    selected.resource.id,
    selected.version.version,
  ).map((section) =>
    Object.freeze({
      index: section.index,
      path: section.path,
      tokens: section.tokens,
      lines: section.lines,
    }),
  )

  return Object.freeze({
    section_count: sections.length,
    sections: Object.freeze(sections),
  })
}

export function createSectionsResourceTool(
  database: ResourceToolDatabase,
  topology: SessionTopology,
): ResourceToolDefinition {
  return Object.freeze({
    description: "List persisted Markdown Sections for a Resource version.",
    args: Object.freeze({
      id: Object.freeze({ type: "string" as const, minLength: 1, description: RESOURCE_ID_DESCRIPTION }),
      version: Object.freeze({ type: "number" as const, optional: true, integer: true, minimum: 1 }),
    }),
    async execute(args: Readonly<Record<string, unknown>>, context: ResourceToolExecutionContext) {
      throwIfAborted(context)
      const id = parsePublicResourceID(args["id"])
      return jsonResult(
        await listResourceSections(
          resolveResourceToolDatabase(database, context),
          context.sessionID,
          id,
          topology,
          optionalInteger(args, "version", 1),
        ),
      )
    },
  })
}
