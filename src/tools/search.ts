import { parsePublicResourceID, RESOURCE_ID_DESCRIPTION } from "../resource/public-id.js"
import type { Database } from "bun:sqlite"

import type { ResourceToolDefinition, ResourceToolExecutionContext } from "../adapter/opencode.js"
import type { SessionTopology } from "../auth/authorize.js"
import { jsonResult, optionalInteger, requireString, throwIfAborted } from "./arguments.js"
import { resolveResourceToolDatabase, type ResourceToolDatabase } from "./database.js"

import { RESOURCE_MIME, type TokenCounter } from "../resource/model.js"
import { readAuthorizedResourceVersion } from "../resource/version.js"
import { searchJsonStructural, type JsonStructuralHit } from "../search/json.js"
import { searchMarkdownLiteral, type MarkdownLiteralHit } from "../search/literal.js"
import { listResourceSectionRecords } from "../storage/repository.js"

export type ResourceSearchHit = MarkdownLiteralHit | JsonStructuralHit

export async function searchResource(
  database: Database,
  callerSessionID: string,
  id: string,
  query: string,
  countTokens: TokenCounter,
  topology: SessionTopology,
  version?: number,
): Promise<readonly ResourceSearchHit[]> {
  if (query.length === 0) throw new TypeError("search query must be non-empty")
  const selected = await readAuthorizedResourceVersion(
    database,
    callerSessionID,
    id,
    topology,
    version,
  )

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
  database: ResourceToolDatabase,
  countTokens: TokenCounter,
  topology: SessionTopology,
): ResourceToolDefinition {
  return Object.freeze({
    description: "Search one authorized Resource using Markdown literal or JSON structural search.",
    args: Object.freeze({
      id: Object.freeze({ type: "string" as const, minLength: 1, description: RESOURCE_ID_DESCRIPTION }),
      query: Object.freeze({ type: "string" as const, minLength: 1 }),
      version: Object.freeze({ type: "number" as const, optional: true, integer: true, minimum: 1 }),
    }),
    async execute(args: Readonly<Record<string, unknown>>, context: ResourceToolExecutionContext) {
      throwIfAborted(context)
      const id = parsePublicResourceID(args["id"])
      return jsonResult(
        await searchResource(
          resolveResourceToolDatabase(database, context),
          context.sessionID,
          id,
          requireString(args, "query"),
          countTokens,
          topology,
          optionalInteger(args, "version", 1),
        ),
      )
    },
  })
}
