import { parsePublicResourceID, RESOURCE_ID_DESCRIPTION, withPublicResourceID } from "../resource/public-id.js"
import type { Database } from "bun:sqlite"

import type { ResourceToolDefinition, ResourceToolExecutionContext } from "../adapter/opencode.js"

import { jsonResult, optionalString, requireString, runAbortable } from "./arguments.js"
import { resolveResourceToolDatabase, type ResourceToolDatabase } from "./database.js"

import {
  queryResources,
  type QueryDependencies,
  type QueryInput,
  type ResourceSectionQueryHit,
  type ScopedQueryHit,
} from "../search/query.js"

export type {
  QueryDependencies,
  QueryInput,
  ResourceSectionQueryHit,
  ScopedQueryHit,
} from "../search/query.js"

/** Thin Tool-domain boundary; OpenCode registration is added in Phase 10. */
export function queryResource(
  database: Database,
  callerSessionID: string,
  input: QueryInput,
  dependencies: QueryDependencies,
): Promise<readonly ScopedQueryHit[] | readonly ResourceSectionQueryHit[]> {
  return queryResources(database, callerSessionID, input, dependencies)
}


export function createQueryResourceTool(
  database: ResourceToolDatabase,
  dependencies: QueryDependencies,
): ResourceToolDefinition {
  return Object.freeze({
    description: "Rank Resources in one scope, or Sections of one Markdown Resource.",
    args: Object.freeze({
      query: Object.freeze({ type: "string" as const, minLength: 1 }),
      id: Object.freeze({ type: "string" as const, optional: true, minLength: 1, description: RESOURCE_ID_DESCRIPTION }),
      scope: Object.freeze({ type: "string" as const, optional: true, minLength: 1 }),
      child_id: Object.freeze({ type: "string" as const, optional: true, minLength: 1 }),
    }),
    async execute(args: Readonly<Record<string, unknown>>, context: ResourceToolExecutionContext) {
      const id = args["id"] === undefined ? undefined : parsePublicResourceID(args["id"])
      const scope = optionalString(args, "scope")
      const childID = optionalString(args, "child_id")
      const query = requireString(args, "query")
      if ((id === undefined) === (scope === undefined)) {
        throw new TypeError("query requires exactly one of id or scope")
      }

      let input: QueryInput
      if (id !== undefined) {
        if (childID !== undefined) {
          throw new TypeError("child_id is not valid for single-Resource query")
        }
        input = { id, query }
      } else {
        if (scope !== "self" && scope !== "parent" && scope !== "child") {
          throw new TypeError("scope must be self, parent, or child")
        }
        if (scope === "child") {
          if (childID === undefined) {
            throw new TypeError("child_id is required for child scope")
          }
          input = { scope, child_id: childID, query }
        } else {
          if (childID !== undefined) {
            throw new TypeError("child_id is valid only for child scope")
          }
          input = { scope, query }
        }
      }
      const result = await runAbortable(context, () =>
        queryResource(
          resolveResourceToolDatabase(database, context),
          context.sessionID,
          input,
          dependencies,
        ),
      )
      return jsonResult(result.map((hit) => "id" in hit ? withPublicResourceID(hit) : hit))
    },
  })
}
