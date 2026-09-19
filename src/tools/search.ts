import type { Database } from "bun:sqlite"

import type { ResourceToolDefinition, ResourceToolExecutionContext } from "../adapter/opencode.js"

import { jsonResult, optionalInteger, requireString, throwIfAborted } from "./arguments.js"

import { RESOURCE_MIME, type TokenCounter } from "../resource/model.js"
import { readAuthorizedResourceVersion } from "../resource/version.js"
import { searchJsonStructural, type JsonStructuralHit } from "../search/json.js"
import { searchMarkdownLiteral, type MarkdownLiteralHit } from "../search/literal.js"
import { listResourceSectionRecords } from "../storage/repository.js"

export type ResourceSearchHit = MarkdownLiteralHit | JsonStructuralHit

export function searchResource(
  database: Database,
  callerSessionID: string,
  id: string,
  query: string,
  countTokens: TokenCounter,
  version?: number,
): readonly ResourceSearchHit[] {
  if (query.length === 0) throw new TypeError("search query must be non-empty")
  const selected = readAuthorizedResourceVersion(database, callerSessionID, id, version)

  if (selected.version.mime === RESOURCE_MIME.json) {
    return searchJsonStructural(selected.version.body, query, countTokens, 10)
  }

  const sections = listResourceSectionRecords(
    database,
    selected.resource.id,
    selected.version.version,
  )
  return searchMarkdownLiteral(selected.version.body, query, sections, 10)
}


export function createSearchResourceTool(
  database: Database,
  countTokens: TokenCounter,
): ResourceToolDefinition {
  return Object.freeze({
    description: "Search one authorized Resource using Markdown literal or JSON structural search.",
    args: Object.freeze({
      id: Object.freeze({ type: "string" as const, minLength: 1 }),
      query: Object.freeze({ type: "string" as const, minLength: 1 }),
      version: Object.freeze({ type: "number" as const, optional: true, integer: true, minimum: 1 }),
    }),
    async execute(args: Readonly<Record<string, unknown>>, context: ResourceToolExecutionContext) {
      throwIfAborted(context)
      return jsonResult(
        searchResource(
          database,
          context.sessionID,
          requireString(args, "id"),
          requireString(args, "query"),
          countTokens,
          optionalInteger(args, "version", 1),
        ),
      )
    },
  })
}
