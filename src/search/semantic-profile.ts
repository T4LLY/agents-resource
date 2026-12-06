import type { Database } from "bun:sqlite"

import { readRows } from "../storage/statement.js"
import type { Model2VecModel } from "../resource/semantic-id/model2vec.js"
import { getResourceVersionRecord, listResourceSectionRecords } from "../storage/repository.js"
import { buildVersionIndexUnits, type IndexUnitKind, type MarkdownFragmenter } from "./fragment.js"
import { deleteSemanticIndexRows, embeddingProfile, getOrCreateCachedEmbedding, insertSemanticIndexRow } from "./semantic.js"

interface StaleUnit {
  readonly id: number
  readonly resource_id: string
  readonly version: number
  readonly unit_key: string
  readonly unit_kind: IndexUnitKind
  readonly content_hash: string
}

function staleUnits(database: Database, spaceID: number, profile: string, resourceID?: string): readonly StaleUnit[] {
  return readRows(database,
    `SELECT u.id, u.resource_id, u.version, u.unit_key, u.unit_kind, u.content_hash
      FROM index_units u JOIN resources r ON r.id = u.resource_id
      WHERE u.space_id = ? AND r.space_id = u.space_id AND r.current_version = u.version
        AND u.unit_kind IN ('resource', 'section', 'fragment')
        AND u.embedding_profile IS NOT ?
        ${resourceID === undefined ? "" : "AND u.resource_id = ?"}
      ORDER BY u.resource_id, u.id`,
    spaceID, profile, ...(resourceID === undefined ? [] : [resourceID]),
  ) as readonly StaleUnit[]
}

function refreshUnits(
  database: Database,
  spaceID: number,
  stale: readonly StaleUnit[],
  model: Model2VecModel,
  profile: string,
  fragmenter?: MarkdownFragmenter,
): void {
  let previousResource: string | undefined
  let definitions = new Map<string, ReturnType<typeof buildVersionIndexUnits>[number]>()
  for (const unit of stale) {
    if (previousResource !== unit.resource_id) {
      const version = getResourceVersionRecord(database, unit.resource_id, unit.version)
      if (version === undefined) throw new Error("Current Resource version not found during embedding refresh")
      const sections = listResourceSectionRecords(database, unit.resource_id, unit.version)
      definitions = new Map(buildVersionIndexUnits(version, sections, fragmenter).map((definition) => [definition.unitKey, definition]))
      previousResource = unit.resource_id
    }
    const definition = definitions.get(unit.unit_key)
    // Legacy fragments do not persist their text or byte ranges. Require the
    // original Fragmenter instead of silently changing searchable membership.
    if (definition === undefined || !definition.semantic || definition.contentHash !== unit.content_hash) {
      throw new Error("Cannot reconstruct persisted semantic index unit; use the original Fragmenter")
    }
    const embedding = getOrCreateCachedEmbedding(database, model, definition.contentHash, definition.text)
    deleteSemanticIndexRows(database, [unit.id])
    insertSemanticIndexRow(database, unit.id, spaceID, unit.unit_kind, embedding, profile)
  }
}

/** Use one SQLite snapshot for profile validation and retrieval. Only a stale
 * authorized scope needs an IMMEDIATE write transaction; current scopes read normally.
 */
export function withCurrentSemanticProfile<T>(
  database: Database,
  spaceID: number,
  model: Model2VecModel,
  fragmenter: MarkdownFragmenter | undefined,
  resourceID: string | undefined,
  retrieve: () => T,
): T {
  const profile = embeddingProfile(model)
  const result = database.transaction(() => {
    if (staleUnits(database, spaceID, profile, resourceID).length !== 0) return undefined
    return { value: retrieve() }
  })()
  if (result !== undefined) return result.value

  return database.transaction(() => {
    // Recheck after taking the write lock: another connection may have refreshed
    // or replaced the current Version since the first snapshot.
    refreshUnits(database, spaceID, staleUnits(database, spaceID, profile, resourceID), model, profile, fragmenter)
    return retrieve()
  }).immediate()
}
