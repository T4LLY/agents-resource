import type { Database } from "bun:sqlite"

import type { ResourceToolExecutionContext } from "../adapter/opencode.js"

export type ResourceToolDatabase =
  | Database
  | ((context: ResourceToolExecutionContext) => Database)

/** Resolve the fixed test/runtime database or the workspace-local OpenCode database. */
export function resolveResourceToolDatabase(
  source: ResourceToolDatabase,
  context: ResourceToolExecutionContext,
): Database {
  return typeof source === "function" ? source(context) : source
}
