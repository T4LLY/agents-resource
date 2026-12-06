import type { Database } from "bun:sqlite"

import type { Model2VecModel } from "../resource/semantic-id/model2vec.js"
import { POTION_CODE_EMBEDDING_DIMENSIONS } from "../storage/vector.js"
import type { IndexUnitKind } from "./fragment.js"
import type { SemanticIndexCandidate } from "./rank.js"

function positiveInteger(value: number, label: string): number {
  if (!Number.isInteger(value) || value < 1) {
    throw new RangeError(`${label} must be a positive integer`)
  }
  return value
}

function serializeFloat32(values: Float32Array): Uint8Array {
  const bytes = new Uint8Array(values.length * Float32Array.BYTES_PER_ELEMENT)
  const view = new DataView(bytes.buffer)
  for (let index = 0; index < values.length; index += 1) {
    view.setFloat32(index * Float32Array.BYTES_PER_ELEMENT, values[index]!, true)
  }
  return bytes
}

function deserializeFloat32(bytes: Uint8Array, dimensions: number): Float32Array {
  const expected = dimensions * Float32Array.BYTES_PER_ELEMENT
  if (bytes.byteLength !== expected) {
    throw new Error(
      `Cached embedding byte length ${bytes.byteLength} does not match ${dimensions} dimensions`,
    )
  }
  const values = new Float32Array(dimensions)
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  for (let index = 0; index < dimensions; index += 1) {
    values[index] = view.getFloat32(index * Float32Array.BYTES_PER_ELEMENT, true)
  }
  return values
}

function normalizedEmbedding(model: Model2VecModel, text: string): Float32Array {
  const encoded = model.encode(text)
  if (encoded.length !== model.dimensions) {
    throw new Error(
      `Embedding dimension mismatch: model declares ${model.dimensions}, encode returned ${encoded.length}`,
    )
  }
  // The vec0 index uses L2 distance, and like converts it to cosine similarity.
  // Normalize before Float32 conversion, including quantized or injected models.
  // Scale first to avoid overflow/underflow when squaring finite components.
  let scale = 0
  for (const value of encoded) {
    if (!Number.isFinite(value)) throw new Error("Embedding contains a non-finite value")
    scale = Math.max(scale, Math.abs(value))
  }
  const output = new Float32Array(encoded.length)
  if (scale === 0) return output
  let squared = 0
  for (const value of encoded) squared += (value / scale) ** 2
  const norm = Math.sqrt(squared)
  for (let index = 0; index < encoded.length; index += 1) {
    output[index] = (encoded[index]! / scale) / norm
  }
  return output
}

export function embeddingProfile(model: Model2VecModel): string {
  if (model.modelID.trim().length === 0) throw new Error("Embedding model id must not be empty")
  positiveInteger(model.dimensions, "embedding dimensions")
  if (model.dimensions !== POTION_CODE_EMBEDDING_DIMENSIONS) {
    throw new Error(
      `Resource semantic index requires ${POTION_CODE_EMBEDDING_DIMENSIONS} dimensions, received ${model.dimensions}`,
    )
  }
  if (typeof model.embeddingFingerprint !== "string" || model.embeddingFingerprint.trim().length === 0) {
    throw new Error("Embedding fingerprint must not be empty")
  }
  return JSON.stringify(["embedding-profile-v2/unit-l2-f32", model.modelID, model.dimensions, model.embeddingFingerprint])
}

/**
 * Resolve one deterministic content embedding. Cache persistence is independent
 * from searchable vec0 membership, so a cached row never grants visibility.
 */
export function getOrCreateCachedEmbedding(
  database: Database,
  model: Model2VecModel,
  identity: string,
  text: string,
): Float32Array {
  if (identity.trim().length === 0) throw new TypeError("Embedding identity must not be empty")
  const profile = embeddingProfile(model)
  const row = database
    .query(
      `SELECT dimensions, embedding
       FROM embedding_cache
       WHERE identity = ? AND profile = ?`,
    )
    .get(identity, profile) as
    | { readonly dimensions: number; readonly embedding: Uint8Array }
    | null

  if (row !== null) {
    if (row.dimensions !== model.dimensions) {
      throw new Error("Cached embedding dimensions do not match the active profile")
    }
    return deserializeFloat32(row.embedding, row.dimensions)
  }

  const generated = normalizedEmbedding(model, text)
  database
    .query(
      `INSERT OR IGNORE INTO embedding_cache(
        identity, profile, dimensions, embedding, created_at
      ) VALUES (?, ?, ?, ?, ?)`,
    )
    .run(
      identity,
      profile,
      model.dimensions,
      serializeFloat32(generated),
      new Date().toISOString(),
    )

  const persisted = database
    .query(
      `SELECT dimensions, embedding
       FROM embedding_cache
       WHERE identity = ? AND profile = ?`,
    )
    .get(identity, profile) as
    | { readonly dimensions: number; readonly embedding: Uint8Array }
    | null
  if (persisted === null) throw new Error("Failed to persist embedding cache row")
  if (persisted.dimensions !== model.dimensions) {
    throw new Error("Persisted embedding dimensions do not match the active profile")
  }
  return deserializeFloat32(persisted.embedding, persisted.dimensions)
}

export function insertSemanticIndexRow(
  database: Database,
  indexUnitID: number,
  spaceID: number,
  kind: IndexUnitKind,
  embedding: Float32Array,
  profile: string,
): void {
  positiveInteger(indexUnitID, "indexUnitID")
  positiveInteger(spaceID, "spaceID")
  database
    .query(
      `INSERT INTO search_vec(index_unit_id, space_id, unit_kind, embedding)
       VALUES (?, ?, ?, vec_f32(?))`,
    )
    .run(indexUnitID, spaceID, kind, embedding)
  database.query("UPDATE index_units SET embedding_profile = ? WHERE id = ?")
    .run(profile, indexUnitID)
}

/** Remove searchable vector membership while the owning index-unit rows still exist. */
export function deleteSemanticIndexRows(
  database: Database,
  indexUnitIDs: readonly number[],
): void {
  const remove = database.query("DELETE FROM search_vec WHERE index_unit_id = ?")
  for (const indexUnitID of indexUnitIDs) {
    remove.run(positiveInteger(indexUnitID, "indexUnitID"))
  }
}

export function encodeSemanticText(
  model: Model2VecModel,
  text: string,
): Float32Array {
  return normalizedEmbedding(model, text)
}

interface SemanticCandidateRow {
  readonly index_unit_id: number | bigint
  readonly resource_id: string
  readonly version: number
  readonly unit_kind: IndexUnitKind
  readonly section_index: number | null
  readonly tokens: number
  readonly distance: number
  readonly embedding_norm: number
}

function semanticCandidate(row: SemanticCandidateRow): SemanticIndexCandidate {
  const indexUnitID = Number(row.index_unit_id)
  positiveInteger(indexUnitID, "index unit id")
  positiveInteger(row.version, "version")
  if (!Number.isInteger(row.tokens) || row.tokens < 0) {
    throw new Error("Persisted candidate tokens are invalid")
  }
  if (!Number.isFinite(row.distance) || row.distance < 0) {
    throw new Error("sqlite-vec returned an invalid distance")
  }
  return Object.freeze({
    indexUnitID,
    resourceID: row.resource_id,
    version: row.version,
    unitKind: row.unit_kind,
    ...(row.section_index === null ? {} : { sectionIndex: row.section_index }),
    tokens: row.tokens,
    distance: row.distance,
  })
}

function eligibleSemanticIndexUnitIDs(
  database: Database,
  spaceID: number,
  kind?: IndexUnitKind,
  resourceID?: string,
): readonly number[] {
  const conditions = [
    "index_units.space_id = ?",
    "resources.current_version = index_units.version",
  ]
  const parameters: (number | string)[] = [spaceID]
  if (kind !== undefined) {
    conditions.push("index_units.unit_kind = ?")
    parameters.push(kind)
  }
  if (resourceID !== undefined) {
    conditions.push("index_units.resource_id = ?")
    parameters.push(resourceID)
  }
  const rows = database
    .query(
      `SELECT index_units.id
       FROM index_units
       JOIN resources ON resources.id = index_units.resource_id
       WHERE ${conditions.join(" AND ")}
       ORDER BY index_units.id`,
    )
    .all(...parameters) as readonly { readonly id: number | bigint }[]
  return rows.map(({ id }) => {
    const indexUnitID = Number(id)
    positiveInteger(indexUnitID, "index unit id")
    return indexUnitID
  })
}

/**
 * Retrieve every current semantic candidate from one already-authorized Space.
 * Restricting KNN to relationally eligible index-unit IDs avoids vec0's 4096
 * result limit while preventing stale rows from consuming candidate slots.
 */
export function findSemanticCandidates(
  database: Database,
  spaceID: number,
  embedding: Float32Array,
  kind?: IndexUnitKind,
  resourceID?: string,
): readonly SemanticIndexCandidate[] {
  positiveInteger(spaceID, "spaceID")
  if (embedding.length !== POTION_CODE_EMBEDDING_DIMENSIONS) {
    throw new RangeError(
      `Semantic query requires ${POTION_CODE_EMBEDDING_DIMENSIONS} dimensions`,
    )
  }
  // A zero query has no direction; it cannot contribute semantic ranks.
  if (embedding.every((value) => value === 0)) return Object.freeze([])

  const eligibleIDs = eligibleSemanticIndexUnitIDs(database, spaceID, kind, resourceID)
  const candidates: SemanticIndexCandidate[] = []
  for (let offset = 0; offset < eligibleIDs.length; offset += 4096) {
    const batch = eligibleIDs.slice(offset, offset + 4096)
    const kindCondition = kind === undefined ? "" : "AND search_vec.unit_kind = ?"
    const rows = database
      .query(
        `SELECT
          search_vec.index_unit_id,
          index_units.resource_id,
          index_units.version,
          index_units.unit_kind,
          index_units.section_index,
          COALESCE(sections.tokens, index_units.tokens) AS tokens,
          search_vec.distance,
          vec_distance_L2(search_vec.embedding, vec_f32(zeroblob(${POTION_CODE_EMBEDDING_DIMENSIONS * Float32Array.BYTES_PER_ELEMENT}))) AS embedding_norm
         FROM search_vec
         JOIN index_units ON index_units.id = search_vec.index_unit_id
         JOIN resources ON resources.id = index_units.resource_id
         LEFT JOIN sections
           ON sections.resource_id = index_units.resource_id
          AND sections.version = index_units.version
          AND sections.section_index = index_units.section_index
         WHERE search_vec.index_unit_id IN (
           SELECT value FROM json_each(?)
         )
           AND search_vec.embedding MATCH ?
           AND search_vec.space_id = ?
           ${kindCondition}
           AND k = ?
           AND resources.current_version = index_units.version
         ORDER BY search_vec.distance`,
      )
      .all(
        JSON.stringify(batch),
        embedding,
        spaceID,
        ...(kind === undefined ? [] : [kind]),
        batch.length,
      ) as
      readonly SemanticCandidateRow[]
    // Filter after KNN because every eligible ID in the batch has a slot.
    // This also excludes zero vectors persisted by older versions without
    // changing index membership, the embedding cache, or lexical retrieval.
    candidates.push(...rows.filter((row) => row.embedding_norm !== 0).map(semanticCandidate))
  }

  candidates.sort((left, right) => {
    const distance = left.distance - right.distance
    return distance !== 0 ? distance : left.indexUnitID - right.indexUnitID
  })
  return Object.freeze(candidates)
}
