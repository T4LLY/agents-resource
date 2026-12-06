import { parsePublicResourceID, RESOURCE_ID_DESCRIPTION, formatPublicResourceID } from "../resource/public-id.js"
import type { Database } from "bun:sqlite"
import { createPatch } from "diff"

import type { ResourceToolDefinition, ResourceToolExecutionContext } from "../adapter/opencode.js"
import type { SessionTopology } from "../auth/authorize.js"
import { requireInteger, throwIfAborted } from "./arguments.js"
import { resolveResourceToolDatabase, type ResourceToolDatabase } from "./database.js"

import { readAuthorizedResourceVersion } from "../resource/version.js"

export interface DiffResourceInput {
  readonly id: string
  readonly from_version: number
  readonly to_version: number
}

/** Compare two explicitly selected immutable Versions of one authorized Resource. */
export async function diffResourceVersions(
  database: Database,
  callerSessionID: string,
  input: DiffResourceInput,
  topology: SessionTopology,
  label = input.id,
): Promise<string> {
  const from = await readAuthorizedResourceVersion(
    database,
    callerSessionID,
    input.id,
    topology,
    input.from_version,
  )
  const to = await readAuthorizedResourceVersion(
    database,
    callerSessionID,
    input.id,
    topology,
    input.to_version,
  )
  return createPatch(label, from.version.body, to.version.body)
}

export function createDiffResourceTool(
  database: ResourceToolDatabase,
  topology: SessionTopology,
): ResourceToolDefinition {
  return Object.freeze({
    description: "Compare two immutable versions of one Resource as unified diff text.",
    args: Object.freeze({
      id: Object.freeze({ type: "string" as const, minLength: 1, description: RESOURCE_ID_DESCRIPTION }),
      from_version: Object.freeze({ type: "number" as const, integer: true, minimum: 1 }),
      to_version: Object.freeze({ type: "number" as const, integer: true, minimum: 1 }),
    }),
    async execute(args: Readonly<Record<string, unknown>>, context: ResourceToolExecutionContext) {
      throwIfAborted(context)
      const id = parsePublicResourceID(args["id"])
      return diffResourceVersions(
        resolveResourceToolDatabase(database, context),
        context.sessionID,
        {
          id,
          from_version: requireInteger(args, "from_version", 1),
          to_version: requireInteger(args, "to_version", 1),
        },
        topology,
        formatPublicResourceID(id),
      )
    },
  })
}
