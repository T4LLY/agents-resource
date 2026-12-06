import type { Database } from "bun:sqlite"

import { readRows } from "./statement.js"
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
  // Snapshot the Resource identities before asynchronous inspection. Allocation
  // IDs are never reused, so a later store cannot be mistaken for an old row.
  const rows = readRows(database,
    "SELECT root_session_id, id FROM resources ORDER BY root_session_id, id",
  ) as readonly { readonly root_session_id: string; readonly id: string }[]
  const roots = new Map<string, string[]>()
  for (const { root_session_id: rootID, id } of rows) {
    const ids = roots.get(rootID)
    if (ids === undefined) roots.set(rootID, [id])
    else ids.push(id)
  }
  const missingRoots: string[] = []

  for (const rootID of roots.keys()) {
    try {
      const session = await topology.get(rootID)
      if (session.id !== rootID) continue
    } catch (error) {
      if (error instanceof ResourceSessionNotFoundError && error.sessionID === rootID) {
        missingRoots.push(rootID)
      }
      // Unknown inspection outcomes preserve this root.
    }
  }

  if (missingRoots.length === 0) return

  withImmediateTransaction(database, () => {
    using resourceExists = database.prepare(
      "SELECT 1 FROM resources WHERE id = ? AND root_session_id = ?",
    )
    using deleteSections = database.prepare("DELETE FROM sections WHERE resource_id = ?")
    using deleteVersions = database.prepare("DELETE FROM resource_versions WHERE resource_id = ?")
    using deleteResource = database.prepare(
      "DELETE FROM resources WHERE id = ? AND root_session_id = ?",
    )

    for (const rootID of missingRoots) {
      for (const id of roots.get(rootID)!) {
        // Another setup may already have reclaimed this row. Never delete a
        // newly stored Resource merely because its root id matches an old one.
        if (resourceExists.get(id, rootID) === null) continue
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
