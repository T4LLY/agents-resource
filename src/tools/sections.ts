import type { Database } from "bun:sqlite"

import type { ResourceToolDefinition, ResourceToolExecutionContext } from "../adapter/opencode.js"
import { jsonResult, optionalInteger, requireString, throwIfAborted } from "./arguments.js"

import { RESOURCE_MIME } from "../resource/model.js"
import { readAuthorizedResourceVersion } from "../resource/version.js"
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

export function listResourceSections(
  database: Database,
  callerSessionID: string,
  id: string,
  version?: number,
): ResourceSectionsResult {
  const selected = readAuthorizedResourceVersion(database, callerSessionID, id, version)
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


export function createSectionsResourceTool(database: Database): ResourceToolDefinition {
  return Object.freeze({
    description: "List persisted Markdown Sections for a Resource version.",
    args: Object.freeze({
      id: Object.freeze({ type: "string" as const, minLength: 1 }),
      version: Object.freeze({ type: "number" as const, optional: true, integer: true, minimum: 1 }),
    }),
    execute(args: Readonly<Record<string, unknown>>, context: ResourceToolExecutionContext) {
      throwIfAborted(context)
      return jsonResult(
        listResourceSections(
          database,
          context.sessionID,
          requireString(args, "id"),
          optionalInteger(args, "version", 1),
        ),
      )
    },
  })
}
