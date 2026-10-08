import type { Database } from "bun:sqlite"

import {
  ResourceSessionNotFoundError,
  type SessionTopology,
} from "../auth/authorize.js"
import { deleteLexicalIndexRows } from "../search/lexical.js"
import { deleteSemanticIndexRows } from "../search/semantic.js"
import { withImmediateTransaction } from "./database.js"
import {
  deleteIndexUnitRecordsForResource,
  listIndexUnitRecords,
} from "./repository.js"

/**
 * Reclaim Resources belonging to roots confirmed absent by the Session inspector.
 *
 * The caller must run this before allowing any Resource Tool to use this database.
 * First gather every inspection result, then remove confirmed-absent roots in one
 * transaction. Unknown inspection outcomes leave their own Resources untouched.
 */
export async function reclaimMissingRootResources(
  database: Database,
  topology: SessionTopology,
): Promise<void> {
  const roots = database
    .query("SELECT DISTINCT root_session_id FROM resources ORDER BY root_session_id")
    .all() as readonly { readonly root_session_id: string }[]
  const missingRoots: string[] = []

  for (const { root_session_id: rootID } of roots) {
    try {
      const session = await topology.get(rootID)
      // An unexpected identity is not proof that the requested root is absent.
      if (session.id !== rootID) continue
    } catch (error) {
      if (error instanceof ResourceSessionNotFoundError && error.sessionID === rootID) {
        missingRoots.push(rootID)
      }
      // All other failures, including transport errors, preserve this root.
    }
  }

  if (missingRoots.length === 0) return

  withImmediateTransaction(database, () => {
    const resourceIDs = database.query(
      "SELECT id FROM resources WHERE root_session_id = ? ORDER BY id",
    )
    const deleteSections = database.query("DELETE FROM sections WHERE resource_id = ?")
    const deleteVersions = database.query("DELETE FROM resource_versions WHERE resource_id = ?")
    const deleteResource = database.query(
      "DELETE FROM resources WHERE id = ? AND root_session_id = ?",
    )

    for (const rootID of missingRoots) {
      const rows = resourceIDs.all(rootID) as readonly { readonly id: string }[]
      for (const { id } of rows) {
        const indexIDs = listIndexUnitRecords(database, id).map((unit) => unit.id)
        deleteLexicalIndexRows(database, indexIDs)
        deleteSemanticIndexRows(database, indexIDs)
        deleteIndexUnitRecordsForResource(database, id)
        deleteSections.run(id)
        deleteVersions.run(id)
        deleteResource.run(id, rootID)
      }
    }
  })
}
