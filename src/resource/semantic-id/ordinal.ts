import type { Database } from "bun:sqlite"

import { readRow, runStatement } from "../../storage/statement.js"
import { withImmediateTransaction } from "../../storage/database.js"
import type { SemanticBase } from "./tags.js"

export interface ResourceIDAllocation {
  readonly resourceID: string
  readonly prefix: string
  readonly ordinal: number
  readonly tags: readonly string[]
}

export class ResourceIDAllocationConflict extends Error {
  constructor() {
    super("Resource id allocation changed before store committed")
    this.name = "ResourceIDAllocationConflict"
  }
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

function nextResourceIDAllocation(
  database: Database,
  base: SemanticBase,
): ResourceIDAllocation {
  const row = readRow(database,
    "SELECT COALESCE(MAX(ordinal), -1) AS ordinal FROM resource_id_allocations WHERE prefix = ?",
    base.prefix,
  ) as { readonly ordinal?: number | bigint } | null
  const previous = Number(row?.ordinal ?? -1)
  if (!Number.isSafeInteger(previous) || previous < -1) {
    throw new Error(`Invalid persisted Resource ordinal: ${String(row?.ordinal)}`)
  }
  const ordinal = previous + 1
  return Object.freeze({
    resourceID: formatResourceID(base.prefix, ordinal),
    prefix: base.prefix,
    ordinal,
    tags: Object.freeze([...base.tags]),
  })
}

/** Preview the next prefix-local id without reserving or persisting it. */
export function previewResourceIDAllocation(
  database: Database,
  base: SemanticBase,
): ResourceIDAllocation {
  assertSemanticBase(base)
  return nextResourceIDAllocation(database, base)
}

/**
 * Allocate a prefix-local id and run the caller's initial Resource write in the
 * same BEGIN IMMEDIATE transaction. If the caller throws, the ordinal rolls back.
 *
 * An optional expected id lets callers precompute expensive immutable work before
 * taking the write lock. If another writer consumes that id first, no allocation
 * is persisted and the caller may recompute against a fresh preview.
 */
export function withAllocatedResourceID<T>(
  database: Database,
  base: SemanticBase,
  operation: (allocation: ResourceIDAllocation) => T,
  expectedResourceID?: string,
): T {
  assertSemanticBase(base)
  return withImmediateTransaction(database, () => {
    const allocation = nextResourceIDAllocation(database, base)
    if (expectedResourceID !== undefined && allocation.resourceID !== expectedResourceID) {
      throw new ResourceIDAllocationConflict()
    }
    runStatement(database,
      `INSERT INTO resource_id_allocations(
        resource_id, prefix, ordinal, tag_1, tag_2, tag_3
      ) VALUES (?, ?, ?, ?, ?, ?)`,
      allocation.resourceID,
      allocation.prefix,
      allocation.ordinal,
      allocation.tags[0] ?? null,
      allocation.tags[1] ?? null,
      allocation.tags[2] ?? null,
    )
    return operation(allocation)
  })
}
