import { parsePublicResourceID, RESOURCE_ID_DESCRIPTION, withPublicResourceID } from "../resource/public-id.js"
import type { Database } from "bun:sqlite"

import type { ResourceToolDefinition, ResourceToolExecutionContext } from "../adapter/opencode.js"

import { jsonResult, optionalInteger, runAbortable } from "./arguments.js"
import { resolveResourceToolDatabase, type ResourceToolDatabase } from "./database.js"

import {
  findSimilarResources,
  type LikeDependencies,
  type LikeHit,
  type LikeInput,
} from "../search/like.js"

export type { LikeDependencies, LikeHit, LikeInput } from "../search/like.js"

/** Thin Tool-domain boundary; OpenCode registration is added in Phase 10. */
export function likeResource(
  database: Database,
  callerSessionID: string,
  input: LikeInput,
  dependencies: LikeDependencies,
): Promise<readonly LikeHit[]> {
  return findSimilarResources(database, callerSessionID, input, dependencies)
}


export function createLikeResourceTool(
  database: ResourceToolDatabase,
  dependencies: LikeDependencies,
): ResourceToolDefinition {
  return Object.freeze({
    description: "Find semantically similar accessible Markdown Resources.",
    args: Object.freeze({
      id: Object.freeze({ type: "string" as const, minLength: 1, description: RESOURCE_ID_DESCRIPTION }),
      section: Object.freeze({ type: "number" as const, optional: true, integer: true, minimum: 0 }),
      offset: Object.freeze({ type: "number" as const, optional: true, integer: true, minimum: 0 }),
    }),
    async execute(args: Readonly<Record<string, unknown>>, context: ResourceToolExecutionContext) {
      const section = optionalInteger(args, "section", 0)
      const id = parsePublicResourceID(args["id"])
      const offset = optionalInteger(args, "offset", 0)
      const result = await runAbortable(context, () =>
        likeResource(
          resolveResourceToolDatabase(database, context),
          context.sessionID,
          {
            id,
            ...(section === undefined ? {} : { section }),
            ...(offset === undefined ? {} : { offset }),
          },
          dependencies,
        ),
      )
      return jsonResult(result.map(withPublicResourceID))
    },
  })
}
