import type { Database } from "bun:sqlite"
import { createPatch } from "diff"

import { readAuthorizedResourceVersion } from "../resource/version.js"

export interface DiffResourceInput {
  readonly id: string
  readonly from_version: number
  readonly to_version: number
}

/** Compare two explicitly selected immutable Versions of one authorized Resource. */
export function diffResourceVersions(
  database: Database,
  callerSessionID: string,
  input: DiffResourceInput,
): string {
  const from = readAuthorizedResourceVersion(
    database,
    callerSessionID,
    input.id,
    input.from_version,
  )
  const to = readAuthorizedResourceVersion(
    database,
    callerSessionID,
    input.id,
    input.to_version,
  )
  return createPatch(input.id, from.version.body, to.version.body)
}
