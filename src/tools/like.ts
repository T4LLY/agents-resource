import type { Database } from "bun:sqlite"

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
