import type { Database } from "bun:sqlite"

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
