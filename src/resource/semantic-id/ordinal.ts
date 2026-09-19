import type { Database } from "bun:sqlite"

import { withImmediateTransaction } from "../../storage/database.js"
import type { SemanticBase } from "./tags.js"

export interface ResourceIDAllocation {
  readonly resourceID: string
  readonly prefix: string
  readonly ordinal: number
  readonly tags: readonly string[]
}

function assertSemanticBase(base: SemanticBase): void {
  if (base.prefix.trim().length === 0) throw new TypeError("Semantic prefix must not be empty")
  if (base.tags.length !== 0 && base.tags.length !== 3) {
    throw new TypeError("Semantic allocation must contain either zero fallback tags or exactly three tags")
  }
  if (base.tags.length === 3 && new Set(base.tags.map((tag) => tag.toLowerCase())).size !== 3) {
    throw new TypeError("Semantic allocation tags must be distinct")
  }
}

export function formatResourceID(prefix: string, ordinal: number): string {
  if (prefix.trim().length === 0) throw new TypeError("Semantic prefix must not be empty")
  if (!Number.isSafeInteger(ordinal) || ordinal < 0) throw new RangeError("Ordinal must be >= 0")
  return `${prefix}${String(ordinal).padStart(3, "0")}`
}

/**
 * Allocate a prefix-local id and run the caller's initial Resource write in the
 * same BEGIN IMMEDIATE transaction. If the caller throws, the ordinal rolls back.
 */
export function withAllocatedResourceID<T>(
  database: Database,
  base: SemanticBase,
  operation: (allocation: ResourceIDAllocation) => T,
): T {
  assertSemanticBase(base)
  return withImmediateTransaction(database, () => {
    const row = database
      .query("SELECT COALESCE(MAX(ordinal), -1) AS ordinal FROM resource_id_allocations WHERE prefix = ?")
      .get(base.prefix) as { readonly ordinal?: number | bigint } | null
    const previous = Number(row?.ordinal ?? -1)
    if (!Number.isSafeInteger(previous) || previous < -1) {
      throw new Error(`Invalid persisted Resource ordinal: ${String(row?.ordinal)}`)
    }
    const ordinal = previous + 1
    const resourceID = formatResourceID(base.prefix, ordinal)
    const allocation = Object.freeze({
      resourceID,
      prefix: base.prefix,
      ordinal,
      tags: Object.freeze([...base.tags]),
    })
    database
      .query(
        `INSERT INTO resource_id_allocations(
          resource_id, prefix, ordinal, tag_1, tag_2, tag_3
        ) VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(
        resourceID,
        base.prefix,
        ordinal,
        base.tags[0] ?? null,
        base.tags[1] ?? null,
        base.tags[2] ?? null,
      )
    return operation(allocation)
  })
}
